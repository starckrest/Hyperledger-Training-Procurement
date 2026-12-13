'use strict';

const fs = require('node:fs');
const crypto = require('node:crypto');
const grpc = require('@grpc/grpc-js');
const { connect, signers } = require('@hyperledger/fabric-gateway');
const config = require('./config');

const sessions = new Map();

function timeout(milliseconds) {
  return () => ({ deadline: Date.now() + milliseconds });
}

function getSession(identity) {
  const cacheKey = `${identity.orgName}:${identity.userId}`;
  const cached = sessions.get(cacheKey);
  if (cached) return cached;

  for (const requiredPath of [identity.certificatePath, identity.privateKeyPath, identity.tlsRootCertPath]) {
    if (!fs.existsSync(requiredPath)) {
      const error = new Error(`Fabric connection material is missing: ${requiredPath}`);
      error.statusCode = 503;
      throw error;
    }
  }

  const certificate = fs.readFileSync(identity.certificatePath);
  const privateKey = crypto.createPrivateKey(fs.readFileSync(identity.privateKeyPath));
  const tlsRootCert = fs.readFileSync(identity.tlsRootCertPath);
  const client = new grpc.Client(
    identity.endpoint,
    grpc.credentials.createSsl(tlsRootCert),
    {
      'grpc.ssl_target_name_override': identity.tlsServerName,
      'grpc.default_authority': identity.tlsServerName,
    },
  );
  const gateway = connect({
    client,
    identity: { mspId: identity.mspId, credentials: certificate },
    signer: signers.newPrivateKeySigner(privateKey),
    evaluateOptions: timeout(10000),
    endorseOptions: timeout(30000),
    submitOptions: timeout(10000),
    commitStatusOptions: timeout(60000),
  });
  const session = Object.freeze({ client, gateway });
  sessions.set(cacheKey, session);
  return session;
}

function getNetwork(identity) {
  return getSession(identity).gateway.getNetwork(config.CHANNEL_NAME);
}

function getContract(identity, chaincodeName) {
  return getNetwork(identity).getContract(chaincodeName);
}

function closeAll() {
  for (const session of sessions.values()) {
    session.gateway.close();
    session.client.close();
  }
  sessions.clear();
}

module.exports = { getSession, getNetwork, getContract, closeAll };
