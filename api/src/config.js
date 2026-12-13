'use strict';

const os = require('node:os');
const path = require('node:path');
const dotenv = require('dotenv');

const API_DIR = path.resolve(__dirname, '..');
const PROJECT_ROOT = path.resolve(API_DIR, '..');
dotenv.config({ path: path.join(PROJECT_ROOT, '.env') });
dotenv.config({ path: path.join(API_DIR, '.env'), override: true });

function expandPath(value) {
  return value
    .replace(/^~(?=\/)/, os.homedir())
    .replace(/\$\{HOME\}|\$HOME/g, os.homedir());
}

const rawSamplesDir = process.env.FABRIC_SAMPLES_DIR || path.join(os.homedir(), 'Desktop', 'HyperledgerTraining', 'fabric-samples');
const FABRIC_SAMPLES_DIR = path.resolve(expandPath(rawSamplesDir));
const TEST_NETWORK = path.join(FABRIC_SAMPLES_DIR, 'test-network');
const WALLET_DIR = path.resolve(expandPath(process.env.FABRIC_WALLET_DIR || path.join(PROJECT_ROOT, '.local', 'wallets')));

const ORGANIZATIONS = Object.freeze({
  org1: Object.freeze({
    mspId: 'Org1MSP',
    domain: 'org1.example.com',
    endpoint: process.env.FABRIC_GATEWAY_ORG1 || 'localhost:7051',
    tlsServerName: 'peer0.org1.example.com',
    port: 7051,
    users: Object.freeze({ sales: 'sales', logistics: 'logistics' }),
  }),
  org2: Object.freeze({
    mspId: 'Org2MSP',
    domain: 'org2.example.com',
    endpoint: process.env.FABRIC_GATEWAY_ORG2 || 'localhost:9051',
    tlsServerName: 'peer0.org2.example.com',
    port: 9051,
    users: Object.freeze({ procurement: 'procurement', finance: 'finance' }),
  }),
  org3: Object.freeze({
    mspId: 'Org3MSP',
    domain: 'org3.example.com',
    endpoint: process.env.FABRIC_GATEWAY_ORG3 || 'localhost:11051',
    tlsServerName: 'peer0.org3.example.com',
    port: 11051,
    users: Object.freeze({ qa: 'qa', audit: 'audit' }),
  }),
});

module.exports = Object.freeze({
  API_HOST: process.env.API_HOST || '127.0.0.1',
  API_PORT: Number(process.env.API_PORT || 3000),
  API_DIR,
  PROJECT_ROOT,
  FABRIC_SAMPLES_DIR,
  TEST_NETWORK,
  WALLET_DIR,
  CHANNEL_NAME: process.env.CHANNEL_NAME || 'procurementchannel',
  EVENTS_ENABLED: !['0', 'false', 'no'].includes(String(process.env.EVENTS_ENABLED || 'true').toLowerCase()),
  EVENT_START_BLOCK: process.env.EVENT_START_BLOCK || '0',
  ORGANIZATIONS,
});
