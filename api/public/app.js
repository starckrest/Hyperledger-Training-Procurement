'use strict';

const $ = (id) => document.getElementById(id);
let eventController;
let toastTimer;

const actors = {
  sales: { org: 'org1', user: 'sales' },
  procurement: { org: 'org2', user: 'procurement' },
  logistics: { org: 'org1', user: 'logistics' },
  qa: { org: 'org3', user: 'qa' },
  finance: { org: 'org2', user: 'finance' },
  audit: { org: 'org3', user: 'audit' },
};

function ids() {
  return {
    equipmentId: $('equipmentId').value.trim(),
    purchaseOrderId: $('purchaseOrderId').value.trim(),
  };
}

function addLog(title, detail, kind = 'success', tx = '') {
  const list = $('console');
  if (list.querySelector('.empty-state')) list.innerHTML = '';
  const row = document.createElement('div');
  row.className = `log-item ${kind}`;
  const heading = document.createElement('b');
  heading.textContent = title;
  const description = document.createElement('div');
  description.className = 'log-detail';
  description.textContent = detail || '';
  const meta = document.createElement('div');
  meta.className = 'log-meta';
  meta.textContent = tx ? `transaction ${tx}` : new Date().toLocaleTimeString();
  row.append(heading, description, meta);
  list.prepend(row);
}

function toast(message) {
  const item = $('toast');
  item.textContent = message;
  item.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => item.classList.remove('show'), 3200);
}

function identityHeaders(actor) {
  return { 'X-Org': actor.org, 'X-User-Id': actor.user };
}

async function api(actor, method, route, body) {
  const response = await fetch(route, {
    method,
    headers: { ...identityHeaders(actor), ...(body === undefined ? {} : { 'Content-Type': 'application/json' }) },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  const payload = await response.json().catch(() => ({}));
  if (!response.ok) {
    const extra = (payload.details || []).map((x) => x.message).filter(Boolean).join(' · ');
    const message = [payload.error || `HTTP ${response.status}`, extra].filter(Boolean).join(' — ');
    addLog(`${method} ${route} · rejected`, message, 'error', payload.transactionId);
    throw new Error(message);
  }
  const result = payload.result || {};
  if (method !== 'GET') addLog(`${method} ${route} · committed`, `${actor.org.toUpperCase()} / ${actor.user}`, 'success', result.transactionId || payload.transactionId);
  return result;
}

function unwrap(value) {
  if (typeof value === 'string') {
    try { return JSON.parse(value); } catch { return value; }
  }
  return value;
}

function currentEquipment(result) {
  return unwrap(result?.result);
}

const milestones = ['REGISTERED', 'PO_CREATED', 'TERMS_AGREED', 'DISPATCHED', 'APPROVED', 'PAID', 'TRANSFERRED'];

function renderProgress(status) {
  const nodes = [...document.querySelectorAll('.flow-step')];
  const done = status === 'REJECTED' ? 4 : Math.max(-1, milestones.indexOf(status));
  const completedCount = status === 'REJECTED' ? 4 : Math.max(0, done + 1);
  nodes.forEach((node, index) => {
    node.classList.toggle('done', index < completedCount);
    node.classList.toggle('active', index === completedCount && status !== 'TRANSFERRED' && status !== 'REJECTED');
    node.classList.toggle('branch', status === 'REJECTED' && node.dataset.status === 'APPROVED');
  });
  const names = { REGISTERED: 'Equipment registered', PO_CREATED: 'Purchase order created', TERMS_AGREED: 'Terms agreed', DISPATCHED: 'Equipment dispatched', APPROVED: 'QA approved', REJECTED: 'QA rejected · payment blocked', PAID: 'Payment settled', TRANSFERRED: 'Ownership transferred' };
  $('current-status').textContent = names[status] || 'No record loaded';
  $('progress-count').textContent = status === 'REJECTED' ? '4 / 7 steps · rejected' : `${status === 'TRANSFERRED' ? 7 : completedCount} / 7 steps`;
  $('progress-bar').style.width = `${status === 'REJECTED' ? 57 : Math.round(completedCount / 7 * 100)}%`;
}

function renderRecord(record) {
  if (!record || typeof record !== 'object') throw new Error('The ledger returned no equipment record. Check the ID and try again.');
  $('record-empty').classList.add('hidden');
  $('record-fields').classList.remove('hidden');
  $('r-equipment').textContent = `${record.equipmentId} · ${record.name}`;
  $('r-owner').textContent = record.owner || '—';
  $('r-status').textContent = record.status || '—';
  $('r-po').textContent = record.purchaseOrderId || 'Not created';
  $('r-inspection').textContent = record.inspectionDecision || 'Pending';
  $('r-maker').textContent = record.manufacturer || '—';
  const badge = $('status-badge');
  badge.textContent = record.status || 'UNKNOWN';
  badge.className = `status-badge ${record.status === 'REJECTED' ? 'branch' : ['PAID', 'TRANSFERRED', 'APPROVED'].includes(record.status) ? 'good' : ''}`;
  renderProgress(record.status);
  return record;
}

async function loadRecord() {
  const { equipmentId } = ids();
  if (!equipmentId) throw new Error('Enter an equipment ID first.');
  const result = await api(actors.audit, 'GET', `/api/equipment/${encodeURIComponent(equipmentId)}`);
  const record = renderRecord(currentEquipment(result));
  addLog('Read public equipment state', `${record.equipmentId} is ${record.status}; public channel data is visible to enrolled channel members.`, 'success', result.transactionId);
  return record;
}

async function loadBalances() {
  const [org1, org2] = await Promise.all([
    api(actors.audit, 'GET', '/api/token/balances/Org1MSP'),
    api(actors.audit, 'GET', '/api/token/balances/Org2MSP'),
  ]);
  $('balance-org1').textContent = String(unwrap(org1.result));
  $('balance-org2').textContent = String(unwrap(org2.result));
}

async function loadHistory() {
  const { equipmentId } = ids();
  if (!equipmentId) throw new Error('Enter an equipment ID first.');
  const result = await api(actors.audit, 'GET', `/api/equipment/${encodeURIComponent(equipmentId)}/history`);
  const history = unwrap(result.result) || [];
  const list = $('history');
  list.innerHTML = '';
  if (!Array.isArray(history) || history.length === 0) {
    list.innerHTML = '<div class="empty-state">No history entries returned.</div>';
    return;
  }
  history.slice().reverse().forEach((item) => {
    const row = document.createElement('div');
    row.className = 'history-item';
    const state = unwrap(item.value);
    row.textContent = `${item.timestamp?.seconds ? new Date(Number(item.timestamp.seconds) * 1000).toLocaleString() : 'Ledger update'} · ${state?.status || 'record updated'} · ${item.txId || ''}`;
    list.append(row);
  });
}

async function readPrivate(actor) {
  const { purchaseOrderId } = ids();
  if (!purchaseOrderId) throw new Error('Enter a purchase order ID first.');
  const result = await api(actor, 'GET', `/api/purchase-orders/${encodeURIComponent(purchaseOrderId)}/private`);
  $('private-output').textContent = JSON.stringify(unwrap(result.result), null, 2);
  addLog('Read private collection', `Access granted to ${actor.org.toUpperCase()}; other organizations are not collection members.`, 'success', result.transactionId);
}

async function act(label, operation) {
  try {
    await operation();
    toast(`${label} completed`);
    try { await loadRecord(); } catch { /* New workflow IDs may not exist until registration. */ }
    try { await loadBalances(); } catch { /* Token chaincode may not be initialized yet. */ }
  } catch (error) {
    toast(error.message);
  }
}

function bindActions() {
  $('register').onclick = () => act('Registration', async () => {
    const { equipmentId } = ids();
    const result = await api(actors.sales, 'POST', '/api/equipment', {
      equipmentId, name: 'Industrial Pump', manufacturer: 'Northstar Works', serialNumber: `SN-${equipmentId}`, year: '2025',
    });
    renderRecord(currentEquipment(await api(actors.audit, 'GET', `/api/equipment/${encodeURIComponent(equipmentId)}`)));
    return result;
  });
  $('create-po').onclick = () => act('Purchase order', async () => {
    const { equipmentId, purchaseOrderId } = ids();
    const result = await api(actors.procurement, 'POST', '/api/purchase-orders', {
      equipmentId, purchaseOrderId,
      originalPrice: $('originalPrice').value,
      discount: $('discount').value,
      finalPrice: $('finalPrice').value,
    });
    return result;
  });
  $('agree').onclick = () => act('Terms agreement', () => api(actors.sales, 'POST', `/api/equipment/${encodeURIComponent(ids().equipmentId)}/agree-terms`));
  $('dispatch').onclick = () => act('Dispatch', () => api(actors.logistics, 'POST', `/api/equipment/${encodeURIComponent(ids().equipmentId)}/dispatch`));
  $('inspect-approve').onclick = () => act('QA approval', () => api(actors.qa, 'POST', `/api/equipment/${encodeURIComponent(ids().equipmentId)}/inspection`, { decision: 'APPROVED' }));
  $('inspect-reject').onclick = () => act('QA rejection', () => api(actors.qa, 'POST', `/api/equipment/${encodeURIComponent(ids().equipmentId)}/inspection`, { decision: 'REJECTED' }));
  $('settle').onclick = () => act('Settlement', () => api(actors.finance, 'POST', `/api/equipment/${encodeURIComponent(ids().equipmentId)}/settlement`));
  $('transfer').onclick = () => act('Ownership transfer', () => api(actors.sales, 'POST', `/api/equipment/${encodeURIComponent(ids().equipmentId)}/transfer-ownership`));
  $('load-record').onclick = () => act('Ledger read', loadRecord);
  $('refresh').onclick = () => act('Refresh', async () => { await loadRecord(); await loadBalances(); });
  $('refresh-balances').onclick = () => act('Balances refreshed', loadBalances);
  $('load-history').onclick = () => act('History loaded', loadHistory);
  $('read-private-org1').onclick = () => act('Private terms read', () => readPrivate(actors.sales));
  $('read-private-org2').onclick = () => act('Private terms read', () => readPrivate(actors.procurement));
  $('clear-log').onclick = () => { $('console').innerHTML = '<div class="empty-state">API requests and transaction IDs will appear here.</div>'; };
  $('equipmentId').addEventListener('change', () => { $('record-fields').classList.add('hidden'); $('record-empty').classList.remove('hidden'); renderProgress(''); });
}

async function checkHealth() {
  try {
    const response = await fetch('/api/healthz');
    const data = await response.json();
    if (!response.ok) throw new Error('API is unavailable');
    $('health-label').textContent = 'API connected';
    $('channel-label').textContent = data.result.channel;
    $('health-dot').parentElement.classList.remove('offline');
  } catch {
    $('health-label').textContent = 'API unavailable';
    $('health-dot').parentElement.classList.add('offline');
  }
}

async function connectEvents() {
  eventController?.abort();
  eventController = new AbortController();
  try {
    const response = await fetch('/api/events', { headers: identityHeaders(actors.audit), signal: eventController.signal });
    if (!response.ok || !response.body) throw new Error('Event feed unavailable');
    const reader = response.body.getReader();
    const decoder = new TextDecoder();
    let buffer = '';
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      const frames = buffer.split('\n\n');
      buffer = frames.pop();
      for (const frame of frames) {
        const eventName = frame.match(/^event: (.+)$/m)?.[1];
        const dataLine = frame.match(/^data: (.+)$/m)?.[1];
        if (!eventName || !dataLine) continue;
        const event = JSON.parse(dataLine);
        const list = $('events');
        if (list.querySelector('.empty-state')) list.innerHTML = '';
        const row = document.createElement('div');
        row.className = 'event-item';
        const title = document.createElement('div');
        title.className = 'event-title';
        title.textContent = eventName;
        const meta = document.createElement('div');
        meta.className = 'event-meta';
        meta.textContent = `block ${event.blockNumber} · tx ${event.transactionId}`;
        row.append(title, meta);
        list.prepend(row);
        if (event.payload?.equipmentId === ids().equipmentId) {
          try { await loadRecord(); } catch { /* Event may arrive before read visibility catches up. */ }
        }
      }
    }
  } catch (error) {
    if (error.name !== 'AbortError') addLog('Event feed unavailable', error.message, 'error');
  }
}

bindActions();
checkHealth();
connectEvents();
setInterval(checkHealth, 15000);
loadBalances().catch(() => {});
