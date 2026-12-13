'use strict';

const crypto = require('node:crypto');
const express = require('express');
const helmet = require('helmet');
const path = require('node:path');
const config = require('./config');
const identityStore = require('./identityStore');
const fabricGateway = require('./fabricGateway');
const eventListener = require('./eventListener');

const app = express();
app.disable('x-powered-by');
app.use(helmet({ crossOriginResourcePolicy: { policy: 'same-origin' } }));
app.use(express.json({ limit: '32kb', strict: true }));

function asyncRoute(handler) {
  return (req, res, next) => Promise.resolve(handler(req, res, next)).catch(next);
}

function decodeResult(bytes) {
  const value = Buffer.from(bytes || []).toString('utf8');
  if (value.length === 0) return null;
  const first = value[0];
  if (first === '{' || first === '[' || first === '"') {
    try { return JSON.parse(value); } catch { return value; }
  }
  // Keep token amounts as strings to avoid converting large integers to JS Number.
  return value;
}

function success(res, result, status = 200) {
  return res.status(status).json({ ok: true, result });
}

function requireRole(org, role) {
  return (req, res, next) => {
    if (req.fabricIdentity.orgName !== org || req.fabricIdentity.role !== role) {
      return res.status(403).json({ ok: false, error: `This endpoint requires ${org} role '${role}'.` });
    }
    return next();
  };
}

async function evaluate(identity, chaincode, transaction, args = []) {
  const contract = fabricGateway.getContract(identity, chaincode);
  const proposal = contract.newProposal(transaction, { arguments: args });
  const transactionId = proposal.getTransactionId();
  const result = await proposal.evaluate();
  return { result: decodeResult(result), transactionId, committed: false };
}

async function submitWithOptions(identity, chaincode, transaction, options) {
  const contract = fabricGateway.getContract(identity, chaincode);
  const proposal = contract.newProposal(transaction, options);
  let transactionId = proposal.getTransactionId();
  try {
    const endorsedTransaction = await proposal.endorse();
    transactionId = endorsedTransaction.getTransactionId();
    const submittedTransaction = await endorsedTransaction.submit();
    const status = await submittedTransaction.getStatus();
    if (!status.successful) {
      const error = new Error(`Transaction committed with validation code ${status.code}.`);
      error.transactionId = status.transactionId || transactionId;
      error.validationCode = status.code;
      throw error;
    }
    return {
      result: decodeResult(endorsedTransaction.getResult()),
      transactionId,
      blockNumber: status.blockNumber.toString(),
      validationCode: status.code,
      committed: true,
    };
  } catch (error) {
    if (!error.transactionId) error.transactionId = transactionId;
    throw error;
  }
}

async function submit(identity, chaincode, transaction, args = []) {
  return submitWithOptions(identity, chaincode, transaction, { arguments: args });
}

function requireObjectBody(req) {
  if (!req.body || typeof req.body !== 'object' || Array.isArray(req.body)) {
    const error = new Error('Request body must be a JSON object.');
    error.statusCode = 400;
    throw error;
  }
  return req.body;
}

function requiredString(value, label) {
  if (typeof value !== 'string' || value.trim().length === 0) {
    const error = new Error(`${label} must be a non-empty string.`);
    error.statusCode = 400;
    throw error;
  }
  return value.trim();
}

function validateTransientPrices(body) {
  const originalPrice = requiredString(body.originalPrice, 'originalPrice');
  const discount = requiredString(body.discount, 'discount');
  const finalPrice = requiredString(body.finalPrice, 'finalPrice');
  const integerPattern = /^(0|[1-9][0-9]{0,29})$/;
  if (![originalPrice, discount, finalPrice].every((value) => integerPattern.test(value))) {
    const error = new Error('Prices must be non-negative whole-number strings of at most 30 digits.');
    error.statusCode = 400;
    throw error;
  }
  const original = BigInt(originalPrice);
  const discountValue = BigInt(discount);
  const finalValue = BigInt(finalPrice);
  if (original === 0n || discountValue >= original || finalValue !== original - discountValue || finalValue === 0n) {
    const error = new Error('Prices must satisfy originalPrice - discount = finalPrice, with a positive finalPrice.');
    error.statusCode = 400;
    throw error;
  }
  return { originalPrice, discount, finalPrice, salt: crypto.randomBytes(32).toString('hex') };
}

app.get('/api/healthz', (req, res) => success(res, {
  service: 'industrial-procurement-api',
  channel: config.CHANNEL_NAME,
  eventsEnabled: config.EVENTS_ENABLED,
}));

// Lightweight learning console for the local Fabric coursework network.
app.use(express.static(path.join(__dirname, '..', 'public')));

app.use('/api', (req, res, next) => {
  if (req.path === '/healthz') return next();
  try {
    req.fabricIdentity = identityStore.resolveHeaders(req);
    return next();
  } catch (error) {
    return res.status(error.statusCode || 401).json({ ok: false, error: error.message });
  }
});

app.post('/api/equipment', requireRole('org1', 'sales'), asyncRoute(async (req, res) => {
  const body = requireObjectBody(req);
  const result = await submit(req.fabricIdentity, 'procurement', 'RegisterEquipment', [
    requiredString(body.equipmentId, 'equipmentId'),
    requiredString(body.name, 'name'),
    requiredString(body.manufacturer, 'manufacturer'),
    requiredString(body.serialNumber, 'serialNumber'),
    requiredString(body.year, 'year'),
  ]);
  return success(res, result, 201);
}));

app.get('/api/equipment/:equipmentId', asyncRoute(async (req, res) => {
  const result = await evaluate(req.fabricIdentity, 'procurement', 'ReadPublicEquipment', [req.params.equipmentId]);
  return success(res, result);
}));

app.get('/api/equipment/:equipmentId/history', asyncRoute(async (req, res) => {
  const result = await evaluate(req.fabricIdentity, 'procurement', 'GetEquipmentHistory', [req.params.equipmentId]);
  return success(res, result);
}));

app.post('/api/purchase-orders', requireRole('org2', 'procurement'), asyncRoute(async (req, res) => {
  const body = requireObjectBody(req);
  const equipmentId = requiredString(body.equipmentId, 'equipmentId');
  const purchaseOrderId = requiredString(body.purchaseOrderId, 'purchaseOrderId');
  const privateTerms = validateTransientPrices(body);
  const result = await submitWithOptions(req.fabricIdentity, 'procurement', 'CreatePurchaseOrder', {
    arguments: [equipmentId, purchaseOrderId],
    transientData: { commercialTerms: Buffer.from(JSON.stringify(privateTerms)) },
  });
  return success(res, result, 201);
}));

app.get('/api/purchase-orders/:purchaseOrderId', asyncRoute(async (req, res) => {
  const result = await evaluate(req.fabricIdentity, 'procurement', 'ReadPurchaseOrder', [req.params.purchaseOrderId]);
  return success(res, result);
}));

app.get('/api/purchase-orders/:purchaseOrderId/private', asyncRoute(async (req, res) => {
  if (!['org1', 'org2'].includes(req.fabricIdentity.orgName)) {
    return res.status(403).json({ ok: false, error: 'Private commercial terms are available only to Org1 and Org2.' });
  }
  const result = await evaluate(req.fabricIdentity, 'procurement', 'ReadPrivateAgreement', [req.params.purchaseOrderId]);
  return success(res, result);
}));

app.post('/api/equipment/:equipmentId/agree-terms', requireRole('org1', 'sales'), asyncRoute(async (req, res) => {
  const result = await submit(req.fabricIdentity, 'procurement', 'AgreeTerms', [req.params.equipmentId]);
  return success(res, result);
}));

app.post('/api/equipment/:equipmentId/dispatch', requireRole('org1', 'logistics'), asyncRoute(async (req, res) => {
  const result = await submit(req.fabricIdentity, 'procurement', 'DispatchEquipment', [req.params.equipmentId]);
  return success(res, result);
}));

app.post('/api/equipment/:equipmentId/inspection', requireRole('org3', 'qa'), asyncRoute(async (req, res) => {
  const body = requireObjectBody(req);
  const result = await submit(req.fabricIdentity, 'procurement', 'InspectEquipment', [
    req.params.equipmentId,
    requiredString(body.decision, 'decision'),
  ]);
  return success(res, result);
}));

app.post('/api/equipment/:equipmentId/settlement', requireRole('org2', 'finance'), asyncRoute(async (req, res) => {
  const result = await submit(req.fabricIdentity, 'procurement', 'SettlePayment', [req.params.equipmentId]);
  return success(res, result);
}));

app.post('/api/equipment/:equipmentId/transfer-ownership', requireRole('org1', 'sales'), asyncRoute(async (req, res) => {
  const result = await submit(req.fabricIdentity, 'procurement', 'TransferOwnership', [req.params.equipmentId]);
  return success(res, result);
}));

app.get('/api/token/balances/:mspId', asyncRoute(async (req, res) => {
  const result = await evaluate(req.fabricIdentity, 'idc-token', 'BalanceOf', [req.params.mspId]);
  return success(res, result);
}));

app.get('/api/token/total-supply', asyncRoute(async (req, res) => {
  const result = await evaluate(req.fabricIdentity, 'idc-token', 'TotalSupply');
  return success(res, result);
}));

app.post('/api/token/initialize', requireRole('org2', 'finance'), asyncRoute(async (req, res) => {
  return success(res, await submit(req.fabricIdentity, 'idc-token', 'Initialize'));
}));

app.post('/api/token/mint', requireRole('org2', 'finance'), asyncRoute(async (req, res) => {
  const body = requireObjectBody(req);
  return success(res, await submit(req.fabricIdentity, 'idc-token', 'Mint', [
    requiredString(body.recipientMspId, 'recipientMspId'),
    requiredString(body.amount, 'amount'),
  ]));
}));

app.post('/api/token/transfer', requireRole('org2', 'finance'), asyncRoute(async (req, res) => {
  const body = requireObjectBody(req);
  return success(res, await submit(req.fabricIdentity, 'idc-token', 'Transfer', [
    requiredString(body.recipientMspId, 'recipientMspId'),
    requiredString(body.amount, 'amount'),
  ]));
}));

app.post('/api/token/approve', requireRole('org2', 'finance'), asyncRoute(async (req, res) => {
  const body = requireObjectBody(req);
  return success(res, await submit(req.fabricIdentity, 'idc-token', 'Approve', [
    requiredString(body.spenderIdentity, 'spenderIdentity'),
    requiredString(body.amount, 'amount'),
  ]));
}));

app.get('/api/token/allowance', asyncRoute(async (req, res) => {
  const owner = requiredString(req.query.ownerMspId, 'ownerMspId');
  const spender = requiredString(req.query.spenderIdentity, 'spenderIdentity');
  return success(res, await evaluate(req.fabricIdentity, 'idc-token', 'Allowance', [owner, spender]));
}));

app.post('/api/token/transfer-from', requireRole('org2', 'finance'), asyncRoute(async (req, res) => {
  const body = requireObjectBody(req);
  return success(res, await submit(req.fabricIdentity, 'idc-token', 'TransferFrom', [
    requiredString(body.ownerMspId, 'ownerMspId'),
    requiredString(body.recipientMspId, 'recipientMspId'),
    requiredString(body.amount, 'amount'),
  ]));
}));

app.post('/api/token/burn', requireRole('org2', 'finance'), asyncRoute(async (req, res) => {
  const body = requireObjectBody(req);
  return success(res, await submit(req.fabricIdentity, 'idc-token', 'Burn', [requiredString(body.amount, 'amount')]));
}));

app.get('/api/events', (req, res) => {
  res.status(200);
  res.set({
    'Content-Type': 'text/event-stream',
    'Cache-Control': 'no-cache, no-transform',
    Connection: 'keep-alive',
    'X-Accel-Buffering': 'no',
  });
  res.flushHeaders();
  res.write(': connected to procurement events\n\n');
  const onEvent = (event) => res.write(`id: ${event.transactionId}\nevent: ${event.eventName}\ndata: ${JSON.stringify(event)}\n\n`);
  const heartbeat = setInterval(() => res.write(': keep-alive\n\n'), 20000);
  eventListener.eventBus.on('fabric-event', onEvent);
  req.on('close', () => {
    clearInterval(heartbeat);
    eventListener.eventBus.off('fabric-event', onEvent);
  });
});

app.use((req, res) => res.status(404).json({ ok: false, error: 'Route not found.' }));

app.use((error, req, res, next) => {
  if (res.headersSent) return next(error);
  const status = Number.isInteger(error.statusCode)
    ? error.statusCode
    : Number.isInteger(error.status) && error.status >= 400 && error.status < 600
      ? error.status
      : 502;
  const message = error.message || 'Fabric request failed.';
  if (status >= 500) process.stderr.write(`[api-error] ${error.name || 'Error'}: ${message}\n`);
  const response = { ok: false, error: message };
  if (Array.isArray(error.details) && error.details.length > 0) {
    response.details = error.details.map((detail) => ({
      mspId: detail.mspId,
      message: detail.message,
    }));
  }
  if (error.transactionId) response.transactionId = error.transactionId;
  if (Number.isInteger(error.validationCode)) response.validationCode = error.validationCode;
  return res.status(status).json(response);
});

const server = app.listen(config.API_PORT, config.API_HOST, () => {
  process.stdout.write(`Industrial Procurement API listening at http://${config.API_HOST}:${config.API_PORT}\n`);
  if (config.EVENTS_ENABLED) eventListener.start();
});

let shuttingDown = false;
async function shutdown() {
  if (shuttingDown) return;
  shuttingDown = true;
  await eventListener.stop();
  server.close(() => {
    fabricGateway.closeAll();
    process.exit(0);
  });
  setTimeout(() => process.exit(1), 10000).unref();
}

process.once('SIGINT', shutdown);
process.once('SIGTERM', shutdown);
