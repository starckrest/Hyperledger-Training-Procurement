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

  const userFolder = org.users[userId];
  const mspDirectory = path.join(
    config.TEST_NETWORK,
    'organizations',
    'peerOrganizations',
    org.domain,
    'users',
    `${userFolder}@${org.domain}`,
    'msp',
  );
  const certificatePath = path.join(mspDirectory, 'signcerts', 'cert.pem');
  const keyDirectory = path.join(mspDirectory, 'keystore');
  if (!fs.existsSync(certificatePath) || !fs.existsSync(keyDirectory)) {
    const error = new Error(`CA enrollment is missing for ${userId} at ${orgName}. Run the Phase 1 enrollment script first.`);
    error.statusCode = 503;
    throw error;
  }

  const keyFile = fs.readdirSync(keyDirectory).find((name) => name.endsWith('_sk') || name.endsWith('.pem'));
  if (!keyFile) {
    const error = new Error(`No private key was found in the enrolled MSP for ${userId} at ${orgName}.`);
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
    role: userId === 'qa' ? 'qa' : userId === 'audit' ? 'audit' : userId,
    certificatePath,
    privateKeyPath: path.join(keyDirectory, keyFile),
    tlsRootCertPath: path.join(
      config.TEST_NETWORK,
      'organizations',
      'peerOrganizations',
      org.domain,
      'peers',
      `peer0.${org.domain}`,
      'tls',
      'ca.crt',
    ),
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
