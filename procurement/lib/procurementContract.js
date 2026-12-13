'use strict';

const { Contract } = require('fabric-contract-api');
const { common, msp } = require('@hyperledger/fabric-protos');

const COLLECTION = 'commercialTerms';
const TOKEN_CHAINCODE = 'idc-token';
const ORG1 = 'Org1MSP';
const ORG2 = 'Org2MSP';
const ORG3 = 'Org3MSP';

const STATUS = Object.freeze({
  REGISTERED: 'REGISTERED',
  PO_CREATED: 'PO_CREATED',
  TERMS_AGREED: 'TERMS_AGREED',
  DISPATCHED: 'DISPATCHED',
  APPROVED: 'APPROVED',
  REJECTED: 'REJECTED',
  PAID: 'PAID',
  TRANSFERRED: 'TRANSFERRED',
});

const MAX_PRICE_DIGITS = 30;

class ProcurementContract extends Contract {
  constructor() {
    super('procurement');
  }

  async RegisterEquipment(ctx, equipmentId, name, manufacturer, serialNumber, year) {
    this._requireRole(ctx, ORG1, 'sales');
    const id = this._validateId(equipmentId, 'equipment ID');
    const key = this._equipmentKey(id);
    const existing = await ctx.stub.getState(key);
    if (existing.length !== 0) {
      throw new Error(`Equipment ${id} is already registered.`);
    }

    const cleanName = this._validateText(name, 'name', 120);
    const cleanManufacturer = this._validateText(manufacturer, 'manufacturer', 120);
    const cleanSerial = this._validateText(serialNumber, 'serial number', 80);
    const cleanYear = this._validateYear(year);
    const serialKey = this._serialKey(cleanSerial);
    if ((await ctx.stub.getState(serialKey)).length !== 0) {
      throw new Error(`Serial number ${cleanSerial} is already registered.`);
    }

    const equipment = {
      equipmentId: id,
      name: cleanName,
      manufacturer: cleanManufacturer,
      serialNumber: cleanSerial,
      year: cleanYear,
      owner: ORG1,
      status: STATUS.REGISTERED,
      purchaseOrderId: null,
      inspectionDecision: null,
      createdBy: ctx.clientIdentity.getMSPID(),
      createdAt: this._timestamp(ctx),
      updatedAt: this._timestamp(ctx),
    };
    await ctx.stub.putState(key, this._toBytes(equipment));
    await ctx.stub.putState(serialKey, Buffer.from(id));
    await this._setPolicy(ctx, key, [ORG1, ORG2]);
    this._emit(ctx, 'EquipmentRegistered', { equipmentId: id, name: cleanName, manufacturer: cleanManufacturer });
    return JSON.stringify(equipment);
  }

  async CreatePurchaseOrder(ctx, equipmentId, purchaseOrderId) {
    this._requireRole(ctx, ORG2, 'procurement');
    const equipment = await this._getEquipment(ctx, equipmentId);
    if (equipment.status !== STATUS.REGISTERED) {
      throw new Error(`Purchase order cannot be created while equipment is ${equipment.status}.`);
    }
    const poId = this._validateId(purchaseOrderId, 'purchase order ID');
    const poKey = this._purchaseOrderKey(poId);
    if ((await ctx.stub.getState(poKey)).length !== 0) {
      throw new Error(`Purchase order ${poId} already exists.`);
    }
    const terms = this._readTransientTerms(ctx);
    const privateKey = this._privateTermsKey(poId);
    if ((await ctx.stub.getPrivateData(COLLECTION, privateKey)).length !== 0) {
      throw new Error('Confidential terms already exist for this purchase order.');
    }

    const po = {
      purchaseOrderId: poId,
      equipmentId: equipment.equipmentId,
      status: STATUS.PO_CREATED,
      createdBy: ORG2,
      createdAt: this._timestamp(ctx),
      updatedAt: this._timestamp(ctx),
    };
    equipment.purchaseOrderId = poId;
    equipment.status = STATUS.PO_CREATED;
    equipment.updatedAt = this._timestamp(ctx);

    await ctx.stub.putPrivateData(COLLECTION, privateKey, this._toBytes(terms));
    await ctx.stub.putState(this._equipmentKey(equipment.equipmentId), this._toBytes(equipment));
    await ctx.stub.putState(poKey, this._toBytes(po));
    await this._setPolicy(ctx, poKey, [ORG1, ORG2]);
    await ctx.stub.setPrivateDataValidationParameter(COLLECTION, privateKey, this._peerEndorsementPolicy([ORG1, ORG2]));
    this._emit(ctx, 'PurchaseOrderCreated', { equipmentId: equipment.equipmentId, purchaseOrderId: poId });
    return JSON.stringify({ purchaseOrderId: poId, equipmentId: equipment.equipmentId, status: STATUS.PO_CREATED });
  }

  async AgreeTerms(ctx, equipmentId) {
    this._requireRole(ctx, ORG1, 'sales');
    const equipment = await this._getEquipment(ctx, equipmentId);
    this._requireStatus(equipment, STATUS.PO_CREATED, 'Commercial terms can only be agreed after a purchase order is created.');
    const po = await this._getPurchaseOrder(ctx, equipment.purchaseOrderId);
    const terms = await this._getCommittedTerms(ctx, po.purchaseOrderId);
    this._validateTerms(terms);
    const hash = await ctx.stub.getPrivateDataHash(COLLECTION, this._privateTermsKey(po.purchaseOrderId));
    if (!hash || hash.length === 0) {
      throw new Error('Confidential terms have no committed private-data hash.');
    }

    equipment.status = STATUS.TERMS_AGREED;
    equipment.updatedAt = this._timestamp(ctx);
    po.status = STATUS.TERMS_AGREED;
    po.updatedAt = this._timestamp(ctx);
    await ctx.stub.putState(this._equipmentKey(equipment.equipmentId), this._toBytes(equipment));
    await ctx.stub.putState(this._purchaseOrderKey(po.purchaseOrderId), this._toBytes(po));
    this._emit(ctx, 'TermsAgreed', { equipmentId: equipment.equipmentId, purchaseOrderId: po.purchaseOrderId });
    return JSON.stringify({ equipmentId: equipment.equipmentId, purchaseOrderId: po.purchaseOrderId, status: STATUS.TERMS_AGREED });
  }

  async DispatchEquipment(ctx, equipmentId) {
    this._requireRole(ctx, ORG1, 'logistics');
    const equipment = await this._getEquipment(ctx, equipmentId);
    this._requireStatus(equipment, STATUS.TERMS_AGREED, 'Equipment can only be dispatched after terms are agreed.');
    const po = await this._getPurchaseOrder(ctx, equipment.purchaseOrderId);

    equipment.status = STATUS.DISPATCHED;
    equipment.updatedAt = this._timestamp(ctx);
    po.status = STATUS.DISPATCHED;
    po.updatedAt = this._timestamp(ctx);
    await ctx.stub.putState(this._equipmentKey(equipment.equipmentId), this._toBytes(equipment));
    await ctx.stub.putState(this._purchaseOrderKey(po.purchaseOrderId), this._toBytes(po));
    await this._setPolicy(ctx, this._equipmentKey(equipment.equipmentId), [ORG1, ORG2, ORG3]);
    await this._setPolicy(ctx, this._purchaseOrderKey(po.purchaseOrderId), [ORG1, ORG2, ORG3]);
    this._emit(ctx, 'EquipmentDispatched', { equipmentId: equipment.equipmentId, purchaseOrderId: po.purchaseOrderId });
    return JSON.stringify({ equipmentId: equipment.equipmentId, status: STATUS.DISPATCHED });
  }

  async InspectEquipment(ctx, equipmentId, decision) {
    this._requireRole(ctx, ORG3, 'qa');
    const equipment = await this._getEquipment(ctx, equipmentId);
    this._requireStatus(equipment, STATUS.DISPATCHED, 'Inspection is allowed only after equipment is dispatched.');
    const result = String(decision || '').trim().toUpperCase();
    if (result !== 'APPROVED' && result !== 'REJECTED') {
      throw new Error('Inspection decision must be APPROVED or REJECTED.');
    }
    const po = await this._getPurchaseOrder(ctx, equipment.purchaseOrderId);
    equipment.status = result === 'APPROVED' ? STATUS.APPROVED : STATUS.REJECTED;
    equipment.inspectionDecision = result;
    equipment.inspectedBy = ctx.clientIdentity.getID();
    equipment.inspectedAt = this._timestamp(ctx);
    equipment.updatedAt = equipment.inspectedAt;
    po.status = equipment.status;
    po.updatedAt = equipment.updatedAt;
    await ctx.stub.putState(this._equipmentKey(equipment.equipmentId), this._toBytes(equipment));
    await ctx.stub.putState(this._purchaseOrderKey(po.purchaseOrderId), this._toBytes(po));

    // Inspection requires Org1, Org2, and Org3. After it commits, settlement needs Org1 and Org2.
    await this._setPolicy(ctx, this._equipmentKey(equipment.equipmentId), [ORG1, ORG2]);
    await this._setPolicy(ctx, this._purchaseOrderKey(po.purchaseOrderId), [ORG1, ORG2]);
    this._emit(ctx, 'InspectionCompleted', { equipmentId: equipment.equipmentId, purchaseOrderId: po.purchaseOrderId, decision: result });
    return JSON.stringify({ equipmentId: equipment.equipmentId, purchaseOrderId: po.purchaseOrderId, status: equipment.status });
  }

  async SettlePayment(ctx, equipmentId) {
    this._requireRole(ctx, ORG2, 'finance');
    const equipment = await this._getEquipment(ctx, equipmentId);
    this._requireStatus(equipment, STATUS.APPROVED, 'Payment is allowed only after QA approval.');
    const po = await this._getPurchaseOrder(ctx, equipment.purchaseOrderId);
    const terms = await this._getCommittedTerms(ctx, po.purchaseOrderId);
    this._validateTerms(terms);

    const response = await ctx.stub.invokeChaincode(
      TOKEN_CHAINCODE,
      [Buffer.from('Transfer'), Buffer.from(ORG1), Buffer.from(terms.finalPrice)],
      ctx.stub.getChannelID(),
    );
    if (!response || response.status !== 200) {
      throw new Error('IDC settlement failed; the token chaincode rejected the transfer.');
    }

    equipment.status = STATUS.PAID;
    equipment.paymentStatus = 'SETTLED';
    equipment.paidBy = ORG2;
    equipment.paidAt = this._timestamp(ctx);
    equipment.updatedAt = equipment.paidAt;
    po.status = STATUS.PAID;
    po.updatedAt = equipment.paidAt;
    await ctx.stub.putState(this._equipmentKey(equipment.equipmentId), this._toBytes(equipment));
    await ctx.stub.putState(this._purchaseOrderKey(po.purchaseOrderId), this._toBytes(po));
    this._emit(ctx, 'PaymentSettled', { equipmentId: equipment.equipmentId, purchaseOrderId: po.purchaseOrderId, status: STATUS.PAID });
    return JSON.stringify({ equipmentId: equipment.equipmentId, purchaseOrderId: po.purchaseOrderId, status: STATUS.PAID });
  }

  async TransferOwnership(ctx, equipmentId) {
    this._requireRole(ctx, ORG1, 'sales');
    const equipment = await this._getEquipment(ctx, equipmentId);
    this._requireStatus(equipment, STATUS.PAID, 'Ownership can only be transferred after payment is settled.');
    if (equipment.owner !== ORG1) {
      throw new Error('Equipment is not currently owned by Org1.');
    }
    const po = await this._getPurchaseOrder(ctx, equipment.purchaseOrderId);
    equipment.owner = ORG2;
    equipment.status = STATUS.TRANSFERRED;
    equipment.transferredBy = ctx.clientIdentity.getID();
    equipment.transferredAt = this._timestamp(ctx);
    equipment.updatedAt = equipment.transferredAt;
    po.status = STATUS.TRANSFERRED;
    po.updatedAt = equipment.transferredAt;
    await ctx.stub.putState(this._equipmentKey(equipment.equipmentId), this._toBytes(equipment));
    await ctx.stub.putState(this._purchaseOrderKey(po.purchaseOrderId), this._toBytes(po));
    this._emit(ctx, 'OwnershipTransferred', { equipmentId: equipment.equipmentId, purchaseOrderId: po.purchaseOrderId, owner: ORG2 });
    return JSON.stringify({ equipmentId: equipment.equipmentId, owner: ORG2, status: STATUS.TRANSFERRED });
  }

  async ReadPublicEquipment(ctx, equipmentId) {
    return JSON.stringify(await this._getEquipment(ctx, equipmentId));
  }

  async ReadPurchaseOrder(ctx, purchaseOrderId) {
    return JSON.stringify(await this._getPurchaseOrder(ctx, purchaseOrderId));
  }

  async ReadPrivateAgreement(ctx, purchaseOrderId) {
    this._requireOneOfMsps(ctx, [ORG1, ORG2]);
    const po = await this._getPurchaseOrder(ctx, purchaseOrderId);
    return JSON.stringify(await this._getCommittedTerms(ctx, po.purchaseOrderId));
  }

  async GetEquipmentHistory(ctx, equipmentId) {
    const id = this._validateId(equipmentId, 'equipment ID');
    const iterator = await ctx.stub.getHistoryForKey(this._equipmentKey(id));
    const history = [];
    try {
      while (true) {
        const result = await iterator.next();
        if (result.done) break;
        const item = result.value;
        history.push({
          transactionId: item.txId,
          timestamp: item.timestamp ? this._historyTimestamp(item.timestamp) : null,
          isDelete: Boolean(item.isDelete),
          value: item.isDelete ? null : this._decodeJson(item.value, 'equipment history entry'),
        });
      }
    } finally {
      await iterator.close();
    }
    return JSON.stringify(history);
  }

  async _getEquipment(ctx, equipmentId) {
    const id = this._validateId(equipmentId, 'equipment ID');
    const bytes = await ctx.stub.getState(this._equipmentKey(id));
    if (bytes.length === 0) {
      throw new Error(`Equipment ${id} does not exist.`);
    }
    return this._decodeJson(bytes, 'equipment record');
  }

  async _getPurchaseOrder(ctx, purchaseOrderId) {
    const id = this._validateId(purchaseOrderId, 'purchase order ID');
    const bytes = await ctx.stub.getState(this._purchaseOrderKey(id));
    if (bytes.length === 0) {
      throw new Error(`Purchase order ${id} does not exist.`);
    }
    return this._decodeJson(bytes, 'purchase order record');
  }

  async _getCommittedTerms(ctx, purchaseOrderId) {
    const bytes = await ctx.stub.getPrivateData(COLLECTION, this._privateTermsKey(purchaseOrderId));
    if (bytes.length === 0) {
      throw new Error('Confidential commercial terms are unavailable to this organization.');
    }
    const terms = this._decodeJson(bytes, 'confidential commercial terms');
    this._validateTerms(terms);
    const hash = await ctx.stub.getPrivateDataHash(COLLECTION, this._privateTermsKey(purchaseOrderId));
    if (!hash || hash.length === 0) {
      throw new Error('Confidential terms have no committed private-data hash.');
    }
    return terms;
  }

  _readTransientTerms(ctx) {
    const transient = ctx.stub.getTransient();
    const bytes = transient.get('commercialTerms');
    if (!bytes || bytes.length === 0) {
      throw new Error('Missing commercialTerms in the transient data map.');
    }
    const terms = this._decodeJson(bytes, 'transient commercial terms');
    this._validateTerms(terms);
    return {
      originalPrice: terms.originalPrice,
      discount: terms.discount,
      finalPrice: terms.finalPrice,
      salt: terms.salt,
    };
  }

  _validateTerms(terms) {
    if (!terms || typeof terms !== 'object' || Array.isArray(terms)) {
      throw new Error('Commercial terms must be a JSON object.');
    }
    const original = this._parsePrice(terms.originalPrice, 'original price');
    const discount = this._parsePrice(terms.discount, 'discount');
    const finalPrice = this._parsePrice(terms.finalPrice, 'final price');
    if (original === 0n || discount >= original || finalPrice !== original - discount || finalPrice === 0n) {
      throw new Error('Commercial terms do not satisfy the price and discount rules.');
    }
    if (typeof terms.salt !== 'string' || !/^[a-fA-F0-9]{64}$/.test(terms.salt)) {
      throw new Error('Commercial terms require a 32-byte random salt encoded as 64 hexadecimal characters.');
    }
  }

  _parsePrice(value, label) {
    if (typeof value !== 'string' || !/^(0|[1-9][0-9]*)$/.test(value) || value.length > MAX_PRICE_DIGITS) {
      throw new Error(`${label} must be a non-negative whole-number string.`);
    }
    return BigInt(value);
  }

  async _setPolicy(ctx, key, mspIds) {
    await ctx.stub.setStateValidationParameter(key, this._peerEndorsementPolicy(mspIds));
  }

  _peerEndorsementPolicy(mspIds) {
    const envelope = new common.SignaturePolicyEnvelope();
    const identities = [];
    const required = new common.SignaturePolicy.NOutOf();
    required.setN(mspIds.length);

    mspIds.forEach((mspId, index) => {
      const role = new msp.MSPRole();
      role.setMspIdentifier(mspId);
      role.setRole(msp.MSPRole.MSPRoleType.PEER);
      const principal = new msp.MSPPrincipal();
      principal.setPrincipalClassification(msp.MSPPrincipal.Classification.ROLE);
      principal.setPrincipal(role.serializeBinary());
      identities.push(principal);

      const signedBy = new common.SignaturePolicy();
      signedBy.setSignedBy(index);
      required.addRules(signedBy);
    });

    const rule = new common.SignaturePolicy();
    rule.setNOutOf(required);
    envelope.setVersion(0);
    envelope.setRule(rule);
    identities.forEach((principal) => envelope.addIdentities(principal));
    return Buffer.from(envelope.serializeBinary());
  }

  _requireRole(ctx, expectedMsp, expectedRole) {
    const actualMsp = ctx.clientIdentity.getMSPID();
    const actualRole = ctx.clientIdentity.getAttributeValue('role');
    if (actualMsp !== expectedMsp || actualRole !== expectedRole) {
      throw new Error(`Access denied: this transaction requires role '${expectedRole}' from ${expectedMsp}.`);
    }
  }

  _requireOneOfMsps(ctx, allowedMsps) {
    if (!allowedMsps.includes(ctx.clientIdentity.getMSPID())) {
      throw new Error('Access denied: confidential commercial terms are restricted to Org1 and Org2.');
    }
  }

  _requireStatus(equipment, expectedStatus, message) {
    if (equipment.status !== expectedStatus) {
      throw new Error(`${message} Current status: ${equipment.status}.`);
    }
  }

  _validateId(value, label) {
    if (typeof value !== 'string' || !/^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/.test(value)) {
      throw new Error(`${label} must be 1-64 letters, numbers, dots, underscores, or hyphens.`);
    }
    return value;
  }

  _validateText(value, label, maxLength) {
    if (typeof value !== 'string' || value.trim().length === 0 || value.trim().length > maxLength || /[\u0000-\u001f]/.test(value)) {
      throw new Error(`${label} must be a non-empty string of at most ${maxLength} characters.`);
    }
    return value.trim();
  }

  _validateYear(value) {
    if (typeof value !== 'string' || !/^\d{4}$/.test(value)) {
      throw new Error('Year must be a four-digit string.');
    }
    const year = Number(value);
    if (year < 1900 || year > 2100) {
      throw new Error('Year must be between 1900 and 2100.');
    }
    return year;
  }

  _timestamp(ctx) {
    const timestamp = ctx.stub.getTxTimestamp();
    const seconds = Number(timestamp.seconds.toString());
    return new Date(seconds * 1000 + Math.floor(timestamp.nanos / 1000000)).toISOString();
  }

  _historyTimestamp(timestamp) {
    const seconds = Number(timestamp.seconds.toString());
    return new Date(seconds * 1000 + Math.floor(timestamp.nanos / 1000000)).toISOString();
  }

  _decodeJson(bytes, label) {
    try {
      return JSON.parse(bytes.toString('utf8'));
    } catch (error) {
      throw new Error(`Unable to read ${label} from the ledger.`);
    }
  }

  _toBytes(value) {
    return Buffer.from(JSON.stringify(value));
  }

  _emit(ctx, eventName, publicPayload) {
    ctx.stub.setEvent(eventName, this._toBytes(publicPayload));
  }

  _equipmentKey(equipmentId) {
    return `equipment:${equipmentId}`;
  }

  _serialKey(serialNumber) {
    return `equipmentSerial:${serialNumber}`;
  }

  _purchaseOrderKey(purchaseOrderId) {
    return `purchaseOrder:${purchaseOrderId}`;
  }

  _privateTermsKey(purchaseOrderId) {
    return `terms:${purchaseOrderId}`;
  }
}

module.exports = ProcurementContract;
