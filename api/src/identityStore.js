'use strict';

const fs = require('node:fs');
const path = require('node:path');
const config = require('./config');

function resolveIdentity(orgName, userId) {
  const org = config.ORGANIZATIONS[orgName];
  if (!org || typeof userId !== 'string' || !Object.hasOwn(org.users, userId)) {
    const error = new Error('Unknown organization or user identity.');
    error.statusCode = 401;
    throw error;
  }

  const walletPath = path.join(config.WALLET_DIR, `${orgName}-${userId}.id`);
  if (!fs.existsSync(walletPath)) {
    const error = new Error(`Wallet identity is missing for ${userId} at ${orgName}. Run scripts/07-import-wallet-identities.sh ${orgName} after enrollment.`);
    error.statusCode = 503;
    throw error;
  }
  let walletIdentity;
  try {
    walletIdentity = JSON.parse(fs.readFileSync(walletPath, 'utf8'));
  } catch {
    const error = new Error(`Wallet identity file is invalid for ${userId} at ${orgName}. Re-import the identity.`);
    error.statusCode = 503;
    throw error;
  }
  if (walletIdentity.label !== `${orgName}-${userId}` || walletIdentity.mspId !== org.mspId ||
      !walletIdentity.credentials?.certificate || !walletIdentity.credentials?.privateKey ||
      !walletIdentity.metadata || walletIdentity.metadata.orgName !== orgName || walletIdentity.metadata.userId !== userId) {
    const error = new Error(`Wallet identity is incomplete or mismatched for ${userId} at ${orgName}. Re-import the identity.`);
    error.statusCode = 503;
    throw error;
  }

  return Object.freeze({
    userId,
    orgName,
    mspId: org.mspId,
    domain: org.domain,
    endpoint: org.endpoint,
    tlsServerName: org.tlsServerName,
    port: org.port,
    role: walletIdentity.metadata.role,
    certificate: walletIdentity.credentials.certificate,
    privateKey: walletIdentity.credentials.privateKey,
    tlsRootCertPath: walletIdentity.metadata.tlsRootCertPath,
  });
}

function resolveHeaders(req) {
  const org = String(req.get('X-Org') || '').trim().toLowerCase();
  const userId = String(req.get('X-User-Id') || '').trim().toLowerCase();
  if (!org || !userId) {
    const error = new Error('Send both X-User-Id and X-Org headers.');
    error.statusCode = 401;
    throw error;
  }
  return resolveIdentity(org, userId);
}

module.exports = { resolveIdentity, resolveHeaders };
