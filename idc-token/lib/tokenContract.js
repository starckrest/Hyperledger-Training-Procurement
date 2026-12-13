'use strict';

const { Contract } = require('fabric-contract-api');

const KEYS = Object.freeze({
  initialized: 'idc:initialized',
  totalSupply: 'idc:totalSupply',
  name: 'idc:name',
  symbol: 'idc:symbol',
  decimals: 'idc:decimals',
});

const INITIAL_SUPPLY = 3000000n;
const MAX_AMOUNT_DIGITS = 30;

class TokenContract extends Contract {
  constructor() {
    super('idc-token');
  }

  async Initialize(ctx) {
    this._assertTreasuryOperator(ctx);

    const initialized = await ctx.stub.getState(KEYS.initialized);
    if (initialized.length !== 0) {
      throw new Error('IndustrialCoin is already initialized.');
    }

    await this._putBalance(ctx, 'Org1MSP', 0n);
    await this._putBalance(ctx, 'Org2MSP', INITIAL_SUPPLY);
    await ctx.stub.putState(KEYS.totalSupply, Buffer.from(INITIAL_SUPPLY.toString()));
    await ctx.stub.putState(KEYS.name, Buffer.from('IndustrialCoin'));
    await ctx.stub.putState(KEYS.symbol, Buffer.from('IDC'));
    await ctx.stub.putState(KEYS.decimals, Buffer.from('0'));
    await ctx.stub.putState(KEYS.initialized, Buffer.from('true'));

    return JSON.stringify({
      name: 'IndustrialCoin',
      symbol: 'IDC',
      decimals: 0,
      totalSupply: INITIAL_SUPPLY.toString(),
      balances: { Org1MSP: '0', Org2MSP: INITIAL_SUPPLY.toString() },
      unit: '1 IDC = INR 1',
    });
  }

  async Mint(ctx, recipientMspId, amount) {
    this._assertTreasuryOperator(ctx);
    this._assertInitialized(await ctx.stub.getState(KEYS.initialized));
    const recipient = this._validateAccount(recipientMspId);
    const value = this._parsePositiveAmount(amount);

    const balance = await this._getBalance(ctx, recipient);
    const supply = await this._getTotalSupply(ctx);
    await this._putBalance(ctx, recipient, balance + value);
    await ctx.stub.putState(KEYS.totalSupply, Buffer.from((supply + value).toString()));
    return (balance + value).toString();
  }

  async BalanceOf(ctx, accountMspId) {
    this._assertInitialized(await ctx.stub.getState(KEYS.initialized));
    const account = this._validateAccount(accountMspId);
    return (await this._getBalance(ctx, account)).toString();
  }

  async Transfer(ctx, recipientMspId, amount) {
    this._assertTreasuryOperator(ctx);
    this._assertInitialized(await ctx.stub.getState(KEYS.initialized));
    const sender = this._callerMsp(ctx);
    const recipient = this._validateAccount(recipientMspId);
    const value = this._parsePositiveAmount(amount);
    await this._move(ctx, sender, recipient, value);
    return (await this._getBalance(ctx, sender)).toString();
  }

  async Approve(ctx, spenderIdentity, amount) {
    this._assertTreasuryOperator(ctx);
    this._assertInitialized(await ctx.stub.getState(KEYS.initialized));
    const owner = this._callerMsp(ctx);
    const spender = this._validateIdentity(spenderIdentity);
    const value = this._parseAmount(amount);
    await ctx.stub.putState(this._allowanceKey(owner, spender), Buffer.from(value.toString()));
    return value.toString();
  }

  async Allowance(ctx, ownerMspId, spenderIdentity) {
    this._assertInitialized(await ctx.stub.getState(KEYS.initialized));
    const owner = this._validateAccount(ownerMspId);
    const spender = this._validateIdentity(spenderIdentity);
    const bytes = await ctx.stub.getState(this._allowanceKey(owner, spender));
    return bytes.length === 0 ? '0' : this._parseStoredAmount(bytes, 'allowance').toString();
  }

  async TransferFrom(ctx, ownerMspId, recipientMspId, amount) {
    this._assertTreasuryOperator(ctx);
    this._assertInitialized(await ctx.stub.getState(KEYS.initialized));
    const owner = this._validateAccount(ownerMspId);
    const recipient = this._validateAccount(recipientMspId);
    const spender = this._callerIdentity(ctx);
    const value = this._parsePositiveAmount(amount);
    const allowanceKey = this._allowanceKey(owner, spender);
    const allowanceBytes = await ctx.stub.getState(allowanceKey);
    const allowance = allowanceBytes.length === 0
      ? 0n
      : this._parseStoredAmount(allowanceBytes, 'allowance');

    if (allowance < value) {
      throw new Error(`Insufficient allowance: approved ${allowance}, requested ${value}.`);
    }

    await this._move(ctx, owner, recipient, value);
    await ctx.stub.putState(allowanceKey, Buffer.from((allowance - value).toString()));
    return (allowance - value).toString();
  }

  async Burn(ctx, amount) {
    this._assertTreasuryOperator(ctx);
    this._assertInitialized(await ctx.stub.getState(KEYS.initialized));
    const account = this._callerMsp(ctx);
    const value = this._parsePositiveAmount(amount);
    const balance = await this._getBalance(ctx, account);
    if (balance < value) {
      throw new Error(`Insufficient balance: ${account} has ${balance}, requested burn ${value}.`);
    }

    const supply = await this._getTotalSupply(ctx);
    await this._putBalance(ctx, account, balance - value);
    await ctx.stub.putState(KEYS.totalSupply, Buffer.from((supply - value).toString()));
    return (balance - value).toString();
  }

  async TotalSupply(ctx) {
    this._assertInitialized(await ctx.stub.getState(KEYS.initialized));
    return (await this._getTotalSupply(ctx)).toString();
  }

  async _move(ctx, sender, recipient, amount) {
    if (sender === recipient) {
      throw new Error('Sender and recipient must be different accounts.');
    }
    const senderBalance = await this._getBalance(ctx, sender);
    if (senderBalance < amount) {
      throw new Error(`Insufficient balance: ${sender} has ${senderBalance}, requested ${amount}.`);
    }
    const recipientBalance = await this._getBalance(ctx, recipient);
    await this._putBalance(ctx, sender, senderBalance - amount);
    await this._putBalance(ctx, recipient, recipientBalance + amount);
  }

  async _getBalance(ctx, account) {
    const bytes = await ctx.stub.getState(this._balanceKey(account));
    return bytes.length === 0 ? 0n : this._parseStoredAmount(bytes, `balance for ${account}`);
  }

  async _putBalance(ctx, account, amount) {
    await ctx.stub.putState(this._balanceKey(account), Buffer.from(amount.toString()));
  }

  async _getTotalSupply(ctx) {
    const bytes = await ctx.stub.getState(KEYS.totalSupply);
    if (bytes.length === 0) {
      throw new Error('IndustrialCoin total supply is missing from the ledger.');
    }
    return this._parseStoredAmount(bytes, 'total supply');
  }

  _balanceKey(account) {
    return `idc:balance:${account}`;
  }

  _allowanceKey(owner, spender) {
    return `idc:allowance:${owner}:${Buffer.from(spender, 'utf8').toString('hex')}`;
  }

  _parsePositiveAmount(raw) {
    const amount = this._parseAmount(raw);
    if (amount === 0n) {
      throw new Error('Amount must be greater than zero.');
    }
    return amount;
  }

  _parseAmount(raw) {
    if (typeof raw !== 'string' || !/^(0|[1-9][0-9]*)$/.test(raw)) {
      throw new Error('Amount must be a non-negative whole-number string (no decimals or signs).');
    }
    if (raw.length > MAX_AMOUNT_DIGITS) {
      throw new Error(`Amount cannot exceed ${MAX_AMOUNT_DIGITS} digits.`);
    }
    return BigInt(raw);
  }

  _parseStoredAmount(bytes, label) {
    const value = bytes.toString('utf8');
    try {
      return this._parseAmount(value);
    } catch (error) {
      throw new Error(`Invalid ${label} stored on the ledger: ${error.message}`);
    }
  }

  _validateAccount(account) {
    if (typeof account !== 'string' || !/^[A-Za-z][A-Za-z0-9._-]{0,63}MSP$/.test(account)) {
      throw new Error('Account must be a valid MSP identifier, such as Org1MSP.');
    }
    return account;
  }

  _validateIdentity(identity) {
    if (typeof identity !== 'string' || identity.length < 1 || identity.length > 512 || /[\u0000-\u001f]/.test(identity)) {
      throw new Error('Spender must be a non-empty Fabric client identity string.');
    }
    return identity;
  }

  _callerMsp(ctx) {
    const mspId = ctx.clientIdentity.getMSPID();
    return this._validateAccount(mspId);
  }

  _callerIdentity(ctx) {
    return this._validateIdentity(ctx.clientIdentity.getID());
  }

  _assertTreasuryOperator(ctx) {
    const role = ctx.clientIdentity.getAttributeValue('role');
    const mspId = ctx.clientIdentity.getMSPID();
    const isOrg2Finance = mspId === 'Org2MSP' && role === 'finance';
    const isCentralOperator = role === 'central';
    if (!isOrg2Finance && !isCentralOperator) {
      throw new Error('Access denied: token ledger changes require the Org2 finance or central role.');
    }
  }

  _assertInitialized(bytes) {
    if (bytes.length === 0) {
      throw new Error('IndustrialCoin is not initialized. Invoke Initialize first.');
    }
  }
}

module.exports = TokenContract;
