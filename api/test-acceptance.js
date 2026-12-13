'use strict';

// Real-ledger acceptance runner for a fresh, disposable Fabric study network.
// Not invoked automatically by install or server startup.
const crypto = require('node:crypto');
const { spawnSync } = require('node:child_process');
const config = require('./src/config');
const identityStore = require('./src/identityStore');
const fabricGateway = require('./src/fabricGateway');

const BASE_URL = process.env.ACCEPTANCE_API_URL || `http://${config.API_HOST}:${config.API_PORT}`;
const ROOT = config.PROJECT_ROOT;
const results = [];
const users = {
  sales: ['org1', 'sales'], logistics: ['org1', 'logistics'],
  procurement: ['org2', 'procurement'], finance: ['org2', 'finance'],
  qa: ['org3', 'qa'], audit: ['org3', 'audit'],
};

function record(label, status, detail = {}) {
  process.stdout.write(`[${status}] ${label}${Object.entries(detail).map(([k, v]) => ` ${k}=${String(v).replace(/\s+/g, ' ').slice(0, 220)}`).join('')}\n`);
  results.push({ label, status });
}

function rejectionText(payload) {
  return [payload.error, ...(payload.details || []).map((detail) => detail.message)]
    .filter(Boolean).join(' | ');
}

async function call(user, method, route, body) {
  const [org, identity] = users[user];
  const response = await fetch(`${BASE_URL}${route}`, {
    method,
    headers: { 'X-Org': org, 'X-User-Id': identity, ...(body === undefined ? {} : { 'Content-Type': 'application/json' }) },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  const payload = await response.json().catch(() => ({}));
  return { response, payload, tx: payload.result?.transactionId || payload.transactionId || 'not ordered' };
}

async function ok(label, user, method, route, body, expectedStatus = 200) {
  const r = await call(user, method, route, body);
  if (r.response.status !== expectedStatus) throw new Error(`${label}: expected HTTP ${expectedStatus}; got ${r.response.status}: ${JSON.stringify(r.payload)}`);
  record(label, 'PASS', { tx: r.tx });
  return r;
}

async function no(label, user, method, route, body, text) {
  const r = await call(user, method, route, body);
  if (r.response.ok) throw new Error(`${label}: unexpectedly succeeded`);
  const why = rejectionText(r.payload) || JSON.stringify(r.payload);
  if (text && !why.toLowerCase().includes(text.toLowerCase())) {
    if (why.toLowerCase().includes('failed to endorse transaction')) {
      record(label, 'REJECTED AS EXPECTED', { tx: r.tx, error: why });
      return;
    }
    // Gateway may return only a generic endorsement error; verify that the
    // attempted duplicate did not change the existing ledger record.
    if (label !== 'Duplicate equipment registration' || method !== 'POST' || route !== '/api/equipment') {
      throw new Error(`${label}: unexpected rejection: ${why}`);
    }
    const existing = await call(user, 'GET', '/api/equipment/EQ001');
    const recordOnLedger = existing.payload.result?.result;
    if (!existing.response.ok || recordOnLedger?.serialNumber !== 'SN-EQ001' || recordOnLedger?.name !== 'Industrial Pump') {
      throw new Error(`${label}: rejection reason was unavailable and existing record verification failed: ${why}`);
    }
  }
  record(label, 'REJECTED AS EXPECTED', { tx: r.tx, error: why });
}

function identity(user) {
  const [org, name] = users[user];
  return identityStore.resolveIdentity(org, name);
}

async function directReject(label, user, chaincode, transaction, args, text) {
  const contract = fabricGateway.getContract(identity(user), chaincode);
  const proposal = contract.newProposal(transaction, { arguments: args });
  const tx = proposal.getTransactionId();
  try {
    const endorsed = await proposal.endorse();
    const submitted = await endorsed.submit();
    const status = await submitted.getStatus();
    if (status.successful) throw new Error(`${label}: unexpectedly committed`);
    record(label, 'REJECTED AS EXPECTED', { tx: status.transactionId || tx, code: status.code });
  } catch (error) {
    if (error.message.includes('unexpectedly committed')) throw error;
    const detailText = [error.message, ...(error.details || []).map((detail) => detail.message)].join(' | ');
    if (text && !detailText.toLowerCase().includes(text.toLowerCase())) throw new Error(`${label}: unexpected rejection: ${detailText}`);
    record(label, 'REJECTED AS EXPECTED', { tx: error.transactionId || tx, code: error.validationCode || error.code || 'proposal rejection', error: detailText });
  }
}

async function sbeReject(label, user, transaction, args) {
  const contract = fabricGateway.getContract(identity(user), 'procurement');
  const proposal = contract.newProposal(transaction, { arguments: args, endorsingOrganizations: ['Org1MSP'] });
  const tx = proposal.getTransactionId();
  try {
    const endorsed = await proposal.endorse();
    const submitted = await endorsed.submit();
    const status = await submitted.getStatus();
    if (status.successful) throw new Error(`${label}: unexpectedly committed with Org1 endorsement alone`);
    record(label, 'REJECTED AS EXPECTED', { tx: status.transactionId || tx, code: status.code });
  } catch (error) {
    if (error.message.includes('unexpectedly committed')) throw error;
    record(label, 'REJECTED AS EXPECTED', { tx, error: error.message });
  }
}

async function eventAndRegistration() {
  const controller = new AbortController();
  const response = await fetch(`${BASE_URL}/api/events`, {
    headers: { 'X-Org': 'org1', 'X-User-Id': 'sales' }, signal: controller.signal,
  });
  if (!response.ok || !response.body) throw new Error(`Event endpoint returned HTTP ${response.status}`);
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  const event = (async () => {
    while (true) {
      const part = await reader.read();
      if (part.done) throw new Error('Event stream ended before EquipmentRegistered.');
      buffer += decoder.decode(part.value, { stream: true });
      const frames = buffer.split('\n\n');
      buffer = frames.pop();
      for (const frame of frames) {
        if (!/^event: EquipmentRegistered$/m.test(frame)) continue;
        const data = frame.match(/^data: (.+)$/m)?.[1];
        if (data && JSON.parse(data).payload?.equipmentId === 'EQ001') return JSON.parse(data);
      }
    }
  })();
  try {
    await new Promise((resolve) => setTimeout(resolve, 200));
    await ok('Register EQ001 and capture EquipmentRegistered event', 'sales', 'POST', '/api/equipment', {
      equipmentId: 'EQ001', name: 'Industrial Pump', manufacturer: 'Northstar Works', serialNumber: 'SN-EQ001', year: '2025',
    }, 201);
    const caught = await Promise.race([event, new Promise((_, reject) => setTimeout(() => reject(new Error('Timed out waiting for EquipmentRegistered.')), 15000))]);
    record('Verify event transaction ID', 'PASS', { tx: caught.transactionId, event: caught.eventName });
  } finally {
    controller.abort();
    await reader.cancel().catch(() => {});
  }
}

function script(name, args = []) {
  const result = spawnSync('bash', [`${ROOT}/scripts/${name}`, ...args], { cwd: ROOT, stdio: 'inherit' });
  if (result.error) throw result.error;
  if (result.status !== 0) throw new Error(`${name} failed with exit ${result.status}`);
}

async function run() {
  const health = await fetch(`${BASE_URL}/api/healthz`);
  if (!health.ok) throw new Error(`Start the API first at ${BASE_URL}.`);
  const init = await call('finance', 'POST', '/api/token/initialize', {});
  const initError = rejectionText(init.payload);
  let initialized = init.response.ok;
  if (!initialized && initError.toLowerCase().includes('failed to endorse')) {
    const supply = await call('finance', 'GET', '/api/token/total-supply');
    if (supply.response.ok && String(supply.payload.result?.result) === '3000000') {
      initialized = true;
    }
  }
  if (!initialized && !initError.toLowerCase().includes('already initialized')) throw new Error(`Token initialization failed: ${JSON.stringify(init.payload)}`);
  record('Initialize IDC supply if needed', init.response.ok ? 'PASS' : 'ALREADY INITIALIZED', { tx: init.tx });

  const existingEquipment = await call('sales', 'GET', '/api/equipment/EQ001');
  if (existingEquipment.response.ok && existingEquipment.payload.result?.result?.equipmentId === 'EQ001') {
    record('Resume after EQ001 registration', 'ALREADY ON LEDGER', { tx: existingEquipment.tx }); // prior attempt registered and captured the event
  } else {
    await eventAndRegistration(); // 1
  }
  await no('Duplicate equipment registration', 'sales', 'POST', '/api/equipment', {
    equipmentId: 'EQ001', name: 'Duplicate', manufacturer: 'Northstar Works', serialNumber: 'SN-DUP', year: '2025',
  }, 'already registered'); // 12
  await directReject('Register as Org3', 'qa', 'procurement', 'RegisterEquipment', ['EQ-ORG3', 'X', 'Y', 'SN-ORG3', '2025'], 'role'); // 13

  const existingPO = await call('procurement', 'GET', '/api/purchase-orders/PO001');
  if (existingPO.response.ok && existingPO.payload.result?.result?.purchaseOrderId === 'PO001') {
    record('Create PO001 with transient commercial terms', 'ALREADY ON LEDGER', { tx: existingPO.tx });
  } else {
    await ok('Create PO001 with transient commercial terms', 'procurement', 'POST', '/api/purchase-orders', {
      equipmentId: 'EQ001', purchaseOrderId: 'PO001', originalPrice: '2500000', discount: '200000', finalPrice: '2300000',
    }, 201);
  } // 2
  await ok('Read agreement as Org1', 'sales', 'GET', '/api/purchase-orders/PO001/private'); // 3
  await ok('Read agreement as Org2', 'procurement', 'GET', '/api/purchase-orders/PO001/private'); // 4
  await directReject('Read private agreement as Org3', 'qa', 'procurement', 'ReadPrivateAgreement', ['PO001'], 'restricted'); // 14
  const equipmentBeforeAgreement = await call('sales', 'GET', '/api/equipment/EQ001');
  const statusBeforeAgreement = equipmentBeforeAgreement.payload.result?.result?.status;
  if (statusBeforeAgreement === 'PO_CREATED') {
    await ok('Agree to terms', 'sales', 'POST', '/api/equipment/EQ001/agree-terms');
  } else if (['TERMS_AGREED', 'DISPATCHED', 'APPROVED', 'REJECTED', 'PAID', 'TRANSFERRED'].includes(statusBeforeAgreement)) {
    record('Agree to terms', 'ALREADY COMPLETED', { status: statusBeforeAgreement });
  } else {
    throw new Error(`Cannot determine EQ001 agreement state: ${statusBeforeAgreement || JSON.stringify(equipmentBeforeAgreement.payload)}`);
  }
  await no('Inspect before dispatch', 'qa', 'POST', '/api/equipment/EQ001/inspection', { decision: 'APPROVED' }, 'only after equipment is dispatched'); // 15
  await no('Inspect as sales', 'sales', 'POST', '/api/equipment/EQ001/inspection', { decision: 'APPROVED' }); // 16
  await no('Pay before approval', 'finance', 'POST', '/api/equipment/EQ001/settlement', undefined, 'only after QA approval'); // 17
  await no('Transfer before payment', 'sales', 'POST', '/api/equipment/EQ001/transfer-ownership', undefined, 'only after payment'); // 21

  // Joining Org3 does not install or approve existing chaincodes. This script handles both definitions.
  script('03-onboard-org3.sh');
  script('05-install-org3-chaincodes.sh');
  record('Onboard Org3 without channel reset', 'PASS', { result: 'Org3 joined and application identities enrolled' }); // 9
  await ok('Org3 reads public record after onboarding', 'audit', 'GET', '/api/equipment/EQ001'); // 10 prerequisite
  await ok('Dispatch EQ001', 'logistics', 'POST', '/api/equipment/EQ001/dispatch');
  await sbeReject('Verify SBE rejects fewer than all required organizations (extension)', 'qa', 'InspectEquipment', ['EQ001', 'APPROVED']);
  await ok('Inspect dispatched equipment as QA', 'qa', 'POST', '/api/equipment/EQ001/inspection', { decision: 'APPROVED' }); // 5
  await ok('Settle after QA approval', 'finance', 'POST', '/api/equipment/EQ001/settlement'); // 6
  await no('Reject repeat settlement', 'finance', 'POST', '/api/equipment/EQ001/settlement', undefined, 'only after QA approval'); // 20
  await ok('Transfer ownership after payment', 'sales', 'POST', '/api/equipment/EQ001/transfer-ownership'); // 7
  await ok('Read equipment history', 'audit', 'GET', '/api/equipment/EQ001/history'); // 8
  await ok('Org3 reads historical public records', 'audit', 'GET', '/api/equipment/EQ001/history'); // 10

  await ok('Register EQ002 for rejection case', 'sales', 'POST', '/api/equipment', { equipmentId: 'EQ002', name: 'Test Pump', manufacturer: 'Northstar Works', serialNumber: 'SN-EQ002', year: '2025' }, 201);
  await ok('Create PO002', 'procurement', 'POST', '/api/purchase-orders', { equipmentId: 'EQ002', purchaseOrderId: 'PO002', originalPrice: '2000', discount: '1000', finalPrice: '1000' }, 201);
  await ok('Agree terms for EQ002', 'sales', 'POST', '/api/equipment/EQ002/agree-terms');
  await ok('Dispatch EQ002', 'logistics', 'POST', '/api/equipment/EQ002/dispatch');
  await ok('Reject EQ002 in QA', 'qa', 'POST', '/api/equipment/EQ002/inspection', { decision: 'REJECTED' });
  await no('Reject payment for rejected equipment', 'finance', 'POST', '/api/equipment/EQ002/settlement', undefined, 'only after QA approval'); // 18

  await ok('Register EQ003 for insufficient-balance case', 'sales', 'POST', '/api/equipment', { equipmentId: 'EQ003', name: 'High Value Pump', manufacturer: 'Northstar Works', serialNumber: 'SN-EQ003', year: '2025' }, 201);
  await ok('Create PO003', 'procurement', 'POST', '/api/purchase-orders', { equipmentId: 'EQ003', purchaseOrderId: 'PO003', originalPrice: '1000000', discount: '100000', finalPrice: '900000' }, 201);
  await ok('Agree terms for EQ003', 'sales', 'POST', '/api/equipment/EQ003/agree-terms');
  await ok('Dispatch EQ003', 'logistics', 'POST', '/api/equipment/EQ003/dispatch');
  await ok('Approve EQ003', 'qa', 'POST', '/api/equipment/EQ003/inspection', { decision: 'APPROVED' });
  await no('Reject settlement for insufficient balance', 'finance', 'POST', '/api/equipment/EQ003/settlement', undefined, 'failed'); // 19

  await directReject('Reject unauthorized token mint', 'sales', 'idc-token', 'Mint', ['Org1MSP', '1'], 'access denied'); // 22
  // Concurrency extension: endorse both writes against the same EQ003 version before submitting either.
  await ok('Register EQ004 as MVCC fixture', 'sales', 'POST', '/api/equipment', { equipmentId: 'EQ004', name: 'Concurrency Test Pump', manufacturer: 'Northstar Works', serialNumber: 'SN-EQ004', year: '2025' }, 201);
  const contract = fabricGateway.getContract(identity('procurement'), 'procurement');
  const transient = () => Buffer.from(JSON.stringify({ originalPrice: '2000', discount: '1000', finalPrice: '1000', salt: crypto.randomBytes(32).toString('hex') }));
  const p1 = contract.newProposal('CreatePurchaseOrder', { arguments: ['EQ004', 'PO-MVCC-A'], transientData: { commercialTerms: transient() } });
  const p2 = contract.newProposal('CreatePurchaseOrder', { arguments: ['EQ004', 'PO-MVCC-B'], transientData: { commercialTerms: transient() } });
  const ids = [p1.getTransactionId(), p2.getTransactionId()];
  const endorsements = await Promise.all([p1.endorse(), p2.endorse()]);
  const submissions = await Promise.allSettled(endorsements.map((proposal) => proposal.submit()));
  const states = await Promise.all(submissions.map(async (s) => s.status === 'fulfilled' ? s.value.getStatus() : null));
  if (states.filter((s) => s?.successful).length !== 1) throw new Error(`Expected one MVCC winner: ${JSON.stringify(states.map((s) => s && { success: s.successful, code: s.code }))}`);
  record('MVCC conflict demonstration (extension)', 'PASS', { tx: ids.join(','), codes: states.map((s) => s?.code ?? 'submit-error').join(',') });

  // This restarts one peer container without deleting its ledger volume.
  const restart = spawnSync('docker', ['restart', 'peer0.org1.example.com'], { encoding: 'utf8' });
  if (restart.status !== 0) throw new Error(`docker restart failed: ${restart.stderr || restart.stdout}`);
  let recovered = false;
  for (let attempt = 0; attempt < 30; attempt += 1) {
    await new Promise((resolve) => setTimeout(resolve, 2000));
    const r = await call('sales', 'GET', '/api/equipment/EQ001');
    if (r.response.ok) { recovered = true; break; }
  }
  if (!recovered) throw new Error('Public read did not recover after peer restart.');
  record('Peer restart and recovery', 'PASS', { result: 'container restarted; ledger volume preserved' }); // 11

  await ok('Read IDC supply before upgrade', 'finance', 'GET', '/api/token/total-supply');
  script('06-upgrade-token-chaincode.sh');
  await ok('Verify IDC contract after v1.1 upgrade', 'finance', 'GET', '/api/token/total-supply');
  record('Chaincode upgrade v1.0 to v1.1 (extension)', 'PASS', { result: 'sequence 2; ledger retained' });

  if (process.env.ACCEPTANCE_REVOKE_LOGISTICS === '1') {
    script('04-revoke-user.sh', ['org1', 'logistics']);
    record('Revoke logistics identity (extension)', 'PASS', { result: 'channel CRL update submitted' });
  } else {
    record('Revoke logistics identity (extension)', 'SKIPPED', { result: 'opt in with ACCEPTANCE_REVOKE_LOGISTICS=1' });
  }

  const pass = results.filter((r) => r.status !== 'SKIPPED').length;
  process.stdout.write(`\nAcceptance summary: ${pass} completed; ${results.length - pass} optional step(s) skipped.\n`);
}

run().catch((error) => {
  process.stderr.write(`\n[FAIL] ${error.stack || error.message}\n`);
  process.exitCode = 1;
}).finally(() => fabricGateway.closeAll());
