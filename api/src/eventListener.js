'use strict';

const fs = require('node:fs/promises');
const path = require('node:path');
const { EventEmitter } = require('node:events');
const config = require('./config');
const identityStore = require('./identityStore');
const fabricGateway = require('./fabricGateway');

const eventBus = new EventEmitter();
eventBus.setMaxListeners(0);
const checkpointPath = path.join(config.PROJECT_ROOT, '.local', 'procurement-events.checkpoint.json');
let stopping = false;
let activeEvents;
let runPromise;

class LocalCheckpointer {
  constructor() {
    this.blockNumber = undefined;
    this.transactionId = undefined;
  }

  async load() {
    try {
      const saved = JSON.parse(await fs.readFile(checkpointPath, 'utf8'));
      this.blockNumber = BigInt(saved.blockNumber);
      this.transactionId = saved.transactionId;
    } catch (error) {
      if (error.code !== 'ENOENT' && !(error instanceof SyntaxError)) throw error;
    }
  }

  getBlockNumber() { return this.blockNumber; }
  getTransactionId() { return this.transactionId; }

  async checkpointChaincodeEvent(event) {
    this.blockNumber = event.blockNumber;
    this.transactionId = event.transactionId;
    await this.save();
  }

  async checkpointTransaction(blockNumber, transactionId) {
    this.blockNumber = blockNumber;
    this.transactionId = transactionId;
    await this.save();
  }

  async checkpointBlock(blockNumber) {
    this.blockNumber = blockNumber;
    this.transactionId = undefined;
    await this.save();
  }

  async save() {
    await fs.mkdir(path.dirname(checkpointPath), { recursive: true });
    const temporaryPath = `${checkpointPath}.tmp`;
    await fs.writeFile(temporaryPath, JSON.stringify({
      blockNumber: this.blockNumber.toString(),
      transactionId: this.transactionId,
    }), { mode: 0o600 });
    await fs.rename(temporaryPath, checkpointPath);
  }
}

const checkpointer = new LocalCheckpointer();

async function delay(milliseconds) {
  await new Promise((resolve) => setTimeout(resolve, milliseconds));
}

async function consumeEvents() {
  await checkpointer.load();
  const identity = identityStore.resolveIdentity('org1', 'sales');
  const network = fabricGateway.getNetwork(identity);
  while (!stopping) {
    try {
      activeEvents = await network.getChaincodeEvents('procurement', {
        startBlock: BigInt(config.EVENT_START_BLOCK),
        checkpoint: checkpointer,
      });
      for await (const event of activeEvents) {
        if (stopping) break;
        let payload;
        try {
          payload = JSON.parse(Buffer.from(event.payload).toString('utf8'));
        } catch {
          payload = { raw: Buffer.from(event.payload).toString('utf8') };
        }
        const publicEvent = {
          blockNumber: event.blockNumber.toString(),
          transactionId: event.transactionId,
          chaincodeName: event.chaincodeName,
          eventName: event.eventName,
          payload,
        };
        eventBus.emit('fabric-event', publicEvent);
        process.stdout.write(`[fabric-event] ${JSON.stringify(publicEvent)}\n`);
        await checkpointer.checkpointChaincodeEvent(event);
      }
    } catch (error) {
      if (!stopping) {
        process.stderr.write(`[fabric-event] listener disconnected; retrying: ${error.message}\n`);
        await delay(2000);
      }
    } finally {
      if (activeEvents) {
        activeEvents.close();
        activeEvents = undefined;
      }
    }
  }
}

function start() {
  if (runPromise || !config.EVENTS_ENABLED) return;
  stopping = false;
  runPromise = consumeEvents().catch((error) => {
    process.stderr.write(`[fabric-event] listener stopped: ${error.message}\n`);
  }).finally(() => { runPromise = undefined; });
}

async function stop() {
  stopping = true;
  if (activeEvents) activeEvents.close();
  if (runPromise) await runPromise;
}

module.exports = { eventBus, start, stop };
