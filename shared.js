const SUPABASE_URL = "https://hrrerbthkywkzvlwsjta.supabase.co";
const SUPABASE_PUBLISHABLE_KEY = "sb_publishable_XXeSVVvRkKEscZnvYDFcJw_TAtJC0F6";
const sb = (window.supabase && SUPABASE_URL && SUPABASE_PUBLISHABLE_KEY)
  ? window.supabase.createClient(SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY)
  : null;

const PORTAL_PINS = {
  worker: "1111",
  manager: "2222"
};

const KG_PER_PACKAGE = 25;
const KG_PER_TON = 1000;

if ('serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('./sw.js').catch(err => console.log('SW:', err));
  });
}

function getDefaultState() {
  return {
    role: null,
    offline: !navigator.onLine,
    reportStatus: 'DRAFT', // 'DRAFT' | 'PUBLISHED' | 'VERIFIED'
    assignmentId: null,
    assignment: {
      worker: "Jean Claude (Sales)",
      product: "Grade A Maize / Cement Batch",
      tons: 10,
      pricePerTon: 1589945
    },
    transactions: [],
    expenses: [],
    publishedHistory: [],
    syncQueue: []
  };
}

let state = JSON.parse(localStorage.getItem('ihirwe_state')) || getDefaultState();
if (!state.assignment) state.assignment = getDefaultState().assignment;
if (!Array.isArray(state.transactions)) state.transactions = [];
if (!Array.isArray(state.expenses)) state.expenses = [];
if (!Array.isArray(state.publishedHistory)) state.publishedHistory = [];
if (!Array.isArray(state.syncQueue)) state.syncQueue = [];
if (typeof state.published === 'boolean' && !state.reportStatus) {
  state.reportStatus = state.published ? 'PUBLISHED' : 'DRAFT';
}

function convertQtyToTons(qty, unit) {
  const value = Number(qty) || 0;
  if (unit === 'kg') return value / KG_PER_TON;
  if (unit === 'package') return (value * KG_PER_PACKAGE) / KG_PER_TON;
  return value; // 'ton'
}

function formatQtyUnitLabel(qty, unit) {
  const value = Number(qty) || 0;
  if (unit === 'kg') return `${value.toLocaleString('en-US')} kg`;
  if (unit === 'package') return `${value.toLocaleString('en-US')} pkg (${(value * KG_PER_PACKAGE).toLocaleString('en-US')} kg)`;
  return `${value.toFixed(3).replace(/\.?0+$/, '')} T`;
}

function isReportLocked() {
  return state.reportStatus === 'PUBLISHED' || state.reportStatus === 'VERIFIED';
}

function requireRole(expectedRole) {
  if (state.role !== expectedRole) {
    window.location.replace('/');
    return false;
  }
  return true;
}

function logoutPortal() {
  state.role = null;
  localStorage.setItem('ihirwe_state', JSON.stringify(state));
  window.location.replace('/');
}

function saveState(afterRender) {
  localStorage.setItem('ihirwe_state', JSON.stringify(state));
  renderReport();
  if (typeof afterRender === 'function') afterRender();
}

function changeLang(lang) {
  localStorage.setItem('ihirwe_lang', lang);
  document.querySelectorAll('[data-i18n]').forEach(el => {
    const key = el.getAttribute('data-i18n');
    if (i18n[lang] && i18n[lang][key]) el.textContent = i18n[lang][key];
  });
}

function initLang() {
  const savedLang = localStorage.getItem('ihirwe_lang') || 'en';
  const select = document.getElementById('langSelect');
  if (select) select.value = savedLang;
  changeLang(savedLang);
}

function updateConnBadge() {
  const badge = document.getElementById('connStatus');
  if (!badge) return;
  badge.className = 'status-badge ' + (state.offline ? 'offline' : 'online');
  const pending = state.syncQueue.length ? ` (${state.syncQueue.length} queued)` : '';
  badge.textContent = state.offline ? `● Offline Mode${pending}` : `● Online (Auto-Sync)`;
}

function toggleOffline() {
  state.offline = !state.offline;
  updateConnBadge();
  if (!state.offline) {
    flushSyncQueue().then(() => loadLatestFromCloud());
  } else {
    saveState();
  }
}

function extractProofPath(proofUrl) {
  if (!proofUrl) return null;
  const marker = "/storage/v1/object/public/proofs/";
  const idx = proofUrl.indexOf(marker);
  if (idx === -1) return null;
  return decodeURIComponent(proofUrl.slice(idx + marker.length));
}

async function uploadProofFile(file) {
  if (!file || state.offline || !sb) return null;
  const cleanName = file.name.replace(/[^a-zA-Z0-9._-]/g, '_');
  const fileName = `${Date.now()}_${cleanName}`;
  const { error } = await sb.storage.from('proofs').upload(fileName, file);
  if (error) {
    console.error("Proof upload error:", error);
    return null;
  }
  const { data: pub } = sb.storage.from('proofs').getPublicUrl(fileName);
  return pub ? pub.publicUrl : null;
}

function pickReplacementFile(onPicked) {
  const input = document.createElement('input');
  input.type = 'file';
  input.accept = 'image/*,.pdf';
  input.onchange = () => {
    if (input.files && input.files[0]) onPicked(input.files[0]);
  };
  input.click();
}

async function replaceSaleProof(index) {
  if (isReportLocked()) {
    alert("Report is locked. Ask the manager to reopen draft status before replacing proof.");
    return;
  }
  const tx = state.transactions[index];
  if (!tx) return;

  pickReplacementFile(async (file) => {
    if (state.offline || !sb) {
      alert("Reconnect to the internet to upload a replacement proof file.");
      return;
    }
    const newUrl = await uploadProofFile(file);
    if (!newUrl) {
      alert("Upload failed. Please check your connection and try again.");
      return;
    }
    const oldPath = extractProofPath(tx.proofUrl);
    if (oldPath) await sb.storage.from('proofs').remove([oldPath]);
    if (tx.id) await sb.from('transactions').update({ proof_url: newUrl }).eq('id', tx.id);

    tx.proofUrl = newUrl;
    tx.proof = `<a href="${newUrl}" target="_blank" rel="noopener">View Proof</a>`;
    saveState();
  });
}

async function replaceExpenseProof(index) {
  if (isReportLocked()) {
    alert("Report is locked. Ask the manager to reopen draft status before replacing proof.");
    return;
  }
  const exp = state.expenses[index];
  if (!exp) return;

  pickReplacementFile(async (file) => {
    if (state.offline || !sb) {
      alert("Reconnect to the internet to upload a replacement receipt.");
      return;
    }
    const newUrl = await uploadProofFile(file);
    if (!newUrl) {
      alert("Upload failed. Please check your connection and try again.");
      return;
    }
    const oldPath = extractProofPath(exp.proofUrl);
    if (oldPath) await sb.storage.from('proofs').remove([oldPath]);
    if (exp.id) await sb.from('expenses').update({ proof_url: newUrl }).eq('id', exp.id);

    exp.proofUrl = newUrl;
    exp.proof = `<a href="${newUrl}" target="_blank" rel="noopener">View Receipt</a>`;
    saveState();
  });
}

async function deleteSaleProof(index) {
  if (isReportLocked()) {
    alert("Report is locked. Ask the manager to reopen draft status before removing proof.");
    return;
  }
  const tx = state.transactions[index];
  if (!tx) return;

  const filePath = extractProofPath(tx.proofUrl);
  if (filePath && !state.offline && sb) await sb.storage.from('proofs').remove([filePath]);
  if (tx.id && !state.offline && sb) await sb.from('transactions').update({ proof_url: null }).eq('id', tx.id);

  tx.proofUrl = null;
  tx.proof = "Removed";
  saveState();
}

async function deleteExpenseProof(index) {
  if (isReportLocked()) {
    alert("Report is locked. Ask the manager to reopen draft status before removing proof.");
    return;
  }
  const exp = state.expenses[index];
  if (!exp) return;

  const filePath = extractProofPath(exp.proofUrl);
  if (filePath && !state.offline && sb) await sb.storage.from('proofs').remove([filePath]);
  if (exp.id && !state.offline && sb) await sb.from('expenses').update({ proof_url: null }).eq('id', exp.id);

  exp.proofUrl = null;
  exp.proof = "Removed";
  saveState();
}

async function deleteSaleRow(index) {
  if (isReportLocked()) {
    alert("Report is locked. Ask the manager to reopen draft status first.");
    return;
  }
  const tx = state.transactions[index];
  if (!tx) return;
  if (!confirm(`Delete transaction for ${tx.client} (${tx.txId})?`)) return;

  const filePath = extractProofPath(tx.proofUrl);
  if (filePath && !state.offline && sb) await sb.storage.from('proofs').remove([filePath]);
  if (tx.id && !state.offline && sb) await sb.from('transactions').delete().eq('id', tx.id);

  state.transactions.splice(index, 1);
  saveState();
}

async function deleteExpenseRow(index) {
  if (isReportLocked()) {
    alert("Report is locked. Ask the manager to reopen draft status first.");
    return;
  }
  const exp = state.expenses[index];
  if (!exp) return;
  if (!confirm(`Delete expense "${exp.desc}" (${fmt(exp.amount)} RWF)?`)) return;

  const filePath = extractProofPath(exp.proofUrl);
  if (filePath && !state.offline && sb) await sb.storage.from('proofs').remove([filePath]);
  if (exp.id && !state.offline && sb) await sb.from('expenses').delete().eq('id', exp.id);

  state.expenses.splice(index, 1);
  saveState();
}

function buildReportSnapshot() {
  const assignedTons = Number(state.assignment.tons) || 0;
  const pricePerTon = Number(state.assignment.pricePerTon) || 0;
  const targetSales = assignedTons * pricePerTon;
  const tonsSold = state.transactions.reduce((s, t) => s + (Number(t.tons) || 0), 0);
  const remTons = Math.max(0, assignedTons - tonsSold);

  let cashTotal = 0, momoTotal = 0, bankTotal = 0, otherDigitalTotal = 0, creditTotal = 0;
  state.transactions.forEach(t => {
    const paid = Number(t.paid) || 0;
    if (t.channel === "Cash at Hand") cashTotal += paid;
    else if (t.channel === "MTN MoMo") momoTotal += paid;
    else if (t.channel === "I&M Bank") bankTotal += paid;
    else otherDigitalTotal += paid;
    creditTotal += Number(t.credit) || 0;
  });

  const digitalTotal = momoTotal + bankTotal + otherDigitalTotal;
  const expTotal = state.expenses.reduce((s, x) => s + (Number(x.amount) || 0), 0);
  const fundsCollected = cashTotal + digitalTotal;
  const totalAccounted = fundsCollected + creditTotal + expTotal;
  const variance = totalAccounted - targetSales;
  const pct = targetSales > 0 ? ((totalAccounted / targetSales) * 100).toFixed(1) : "0.0";

  return {
    id: state.assignmentId || `local-${Date.now()}`,
    date: new Date().toISOString().split('T')[0],
    worker: state.assignment.worker,
    product: state.assignment.product,
    status: state.reportStatus,
    assignedTons,
    pricePerTon,
    targetSales,
    tonsSold,
    remTons,
    cashTotal,
    momoTotal,
    bankTotal,
    otherDigitalTotal,
    digitalTotal,
    creditTotal,
    expTotal,
    fundsCollected,
    totalAccounted,
    variance,
    pct,
    txCount: state.transactions.length,
    expCount: state.expenses.length
  };
}

function recordPublishedSnapshot(snap) {
  const idx = state.publishedHistory.findIndex(item => String(item.id) === String(snap.id));
  if (idx >= 0) {
    state.publishedHistory[idx] = snap;
  } else {
    state.publishedHistory.unshift(snap);
  }
}

async function flushSyncQueue() {
  if (!sb || !state.syncQueue.length) return;

  if (!state.assignmentId) {
    const { data, error } = await sb
      .from('assignments')
      .insert([{
        worker_name: state.assignment.worker,
        product_name: state.assignment.product,
        tons_assigned: state.assignment.tons,
        price_per_ton: state.assignment.pricePerTon,
        status: state.reportStatus || 'DRAFT'
      }])
      .select()
      .single();
    if (!error && data) state.assignmentId = data.id;
  }

  const remaining = [];
  for (const item of state.syncQueue) {
    const payload = { ...item.payload, assignment_id: state.assignmentId };
    const { data, error } = await sb.from(item.table).insert([payload]).select().single();
    if (error) {
      remaining.push(item);
    } else if (data && typeof item.localIndex === 'number') {
      if (item.table === 'transactions' && state.transactions[item.localIndex]) {
        state.transactions[item.localIndex].id = data.id;
      }
      if (item.table === 'expenses' && state.expenses[item.localIndex]) {
        state.expenses[item.localIndex].id = data.id;
      }
    }
  }

  state.syncQueue = remaining;
  saveState();
}

async function loadPublishedHistoryFromCloud() {
  if (state.offline || !sb) return;
  const { data: batches, error } = await sb
    .from('assignments')
    .select('*')
    .in('status', ['PUBLISHED', 'VERIFIED'])
    .order('created_at', { ascending: false })
    .limit(30);

  if (error || !batches) return;

  state.publishedHistory = batches.map(b => ({
    id: b.id,
    date: b.created_at ? b.created_at.split('T')[0] : new Date().toISOString().split('T')[0],
    worker: b.worker_name,
    product: b.product_name,
    status: b.status,
    assignedTons: Number(b.tons_assigned) || 0,
    pricePerTon: Number(b.price_per_ton) || 0,
    targetSales: (Number(b.tons_assigned) || 0) * (Number(b.price_per_ton) || 0),
    tonsSold: 0,
    remTons: Number(b.tons_assigned) || 0,
    cashTotal: 0,
    momoTotal: 0,
    bankTotal: 0,
    otherDigitalTotal: 0,
    digitalTotal: 0,
    creditTotal: 0,
    expTotal: 0,
    fundsCollected: 0,
    totalAccounted: 0,
    variance: -((Number(b.tons_assigned) || 0) * (Number(b.price_per_ton) || 0)),
    pct: "0.0",
    txCount: 0,
    expCount: 0
  }));
}

async function loadLatestFromCloud(onLoaded) {
  if (state.offline || !sb) {
    if (typeof onLoaded === 'function') onLoaded();
    return;
  }

  await loadPublishedHistoryFromCloud();

  const { data: latest, error } = await sb
    .from('assignments')
    .select('*')
    .order('created_at', { ascending: false })
    .limit(1)
    .maybeSingle();

  if (error || !latest) {
    if (typeof onLoaded === 'function') onLoaded();
    return;
  }

  state.assignmentId = latest.id;
  state.assignment = {
    worker: latest.worker_name,
    product: latest.product_name,
    tons: Number(latest.tons_assigned),
    pricePerTon: Number(latest.price_per_ton)
  };
  state.reportStatus = latest.status || 'DRAFT';

  const { data: txs } = await sb
    .from('transactions')
    .select('*')
    .eq('assignment_id', latest.id)
    .order('created_at', { ascending: true });

  if (txs) {
    state.transactions = txs.map(t => ({
      id: t.id,
      client: t.client_name,
      quality: t.quality,
      tons: Number(t.tons_sold),
      channel: t.channel,
      txId: t.tx_id,
      time: new Date(t.created_at).toLocaleString('en-GB', { month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' }),
      paid: Number(t.paid_rwf),
      credit: Number(t.credit_rwf),
      proofUrl: t.proof_url,
      proof: t.proof_url ? `<a href="${t.proof_url}" target="_blank" rel="noopener">View Proof</a>` : "Removed"
    }));
  }

  const { data: exps } = await sb
    .from('expenses')
    .select('*')
    .eq('assignment_id', latest.id)
    .order('created_at', { ascending: true });

  if (exps) {
    state.expenses = exps.map(x => ({
      id: x.id,
      desc: x.description,
      amount: Number(x.amount_rwf),
      time: x.created_at ? x.created_at.split('T')[0] : new Date().toISOString().split('T')[0],
      proofUrl: x.proof_url,
      proof: x.proof_url ? `<a href="${x.proof_url}" target="_blank" rel="noopener">View Receipt</a>` : "Removed"
    }));
  }

  if (state.reportStatus === 'PUBLISHED' || state.reportStatus === 'VERIFIED') {
    recordPublishedSnapshot(buildReportSnapshot());
  }

  saveState(onLoaded);
}

const fmt = n => Math.round(n).toLocaleString('en-US');

function renderReport() {
  updateConnBadge();
  const repDate = document.getElementById('repDate');
  if (!repDate) return;

  const snap = buildReportSnapshot();
  repDate.textContent = snap.date;
  document.getElementById('repWorker').textContent = snap.worker;

  const statusEl = document.getElementById('repStatus');
  if (snap.status === 'VERIFIED') {
    statusEl.textContent = "VERIFIED BY MANAGER";
    statusEl.style.color = "var(--accent)";
  } else if (snap.status === 'PUBLISHED') {
    statusEl.textContent = "PUBLISHED & SENT TO MANAGER";
    statusEl.style.color = "var(--primary)";
  } else {
    statusEl.textContent = "DRAFT (IN PROGRESS)";
    statusEl.style.color = "var(--warning)";
  }

  // Introduction, Executive Summary narrative & Conclusion
  const introEl = document.getElementById('reportIntroText');
  if (introEl) {
    introEl.textContent =
      `This report documents the field sales, payment collections, stock movement, and daily operating expenses for batch "${snap.product}" assigned to ${snap.worker} on ${snap.date} under IHIRWE Trading Co. Ltd (TIN: 107287445). Expected batch revenue at ${fmt(snap.pricePerTon)} RWF/Ton across ${snap.assignedTons.toFixed(2)} Tons is ${fmt(snap.targetSales)} RWF.`;
  }

  const execNoteEl = document.getElementById('reportExecNarrative');
  if (execNoteEl) {
    execNoteEl.textContent =
      `Out of ${snap.assignedTons.toFixed(2)} Tons assigned, ${snap.tonsSold.toFixed(2)} Tons have been sold with ${snap.remTons.toFixed(2)} Tons remaining. Total funds collected equal ${fmt(snap.fundsCollected)} RWF (Cash: ${fmt(snap.cashTotal)} RWF, MTN MoMo: ${fmt(snap.momoTotal)} RWF, I&M Bank: ${fmt(snap.bankTotal)} RWF${snap.otherDigitalTotal ? `, Other Digital/Agent: ${fmt(snap.otherDigitalTotal)} RWF` : ''}), open credit equals ${fmt(snap.creditTotal)} RWF, and operating expenses equal ${fmt(snap.expTotal)} RWF (${snap.pct}% of target).`;
  }

  const conclEl = document.getElementById('reportConclusionText');
  const conclWorkerEl = document.getElementById('conclusionWorkerName');
  if (conclEl) {
    conclEl.textContent =
      `Total accounted value stands at ${fmt(snap.totalAccounted)} RWF with a variance of ${fmt(snap.variance)} RWF against the ${fmt(snap.targetSales)} RWF batch target across ${snap.txCount} sales entries and ${snap.expCount} expense entries. Current report status is ${snap.status}.`;
  }
  if (conclWorkerEl) {
    conclWorkerEl.textContent = snap.worker;
  }

  const share = v => snap.targetSales > 0 ? ((v / snap.targetSales) * 100).toFixed(1) + "%" : "0.0%";
  document.getElementById('execSummaryBody').innerHTML = `
    <tr><td>Cash Received at Hand</td><td class="num">${fmt(snap.cashTotal)}</td><td class="num">${share(snap.cashTotal)}</td><td>Physical cash handed over</td></tr>
    <tr><td>MTN MoMo Collections</td><td class="num">${fmt(snap.momoTotal)}</td><td class="num">${share(snap.momoTotal)}</td><td>Verified MTN MoMo payments</td></tr>
    <tr><td>I&M Bank Transfers</td><td class="num">${fmt(snap.bankTotal)}</td><td class="num">${share(snap.bankTotal)}</td><td>Direct I&M Bank payments</td></tr>
    ${snap.otherDigitalTotal ? `<tr><td>Agent / Other Digital Payments</td><td class="num">${fmt(snap.otherDigitalTotal)}</td><td class="num">${share(snap.otherDigitalTotal)}</td><td>Agent deposits / other channels</td></tr>` : ''}
    <tr class="total-row"><td>Subtotal: Actual Cash & Digital Funds Collected</td><td class="num">${fmt(snap.fundsCollected)}</td><td class="num">${share(snap.fundsCollected)}</td><td>Verified funds received</td></tr>
    <tr><td>Customer Credit Owed (Open Receivables)</td><td class="num">${fmt(snap.creditTotal)}</td><td class="num">${share(snap.creditTotal)}</td><td>Approved credit balances</td></tr>
    <tr><td>Operating Expenses Paid from Daily Sales</td><td class="num">${fmt(snap.expTotal)}</td><td class="num">${share(snap.expTotal)}</td><td>Daily cash operating expenditure</td></tr>
    <tr class="total-row"><td>TOTAL SALES VALUE ACCOUNTED FOR</td><td class="num">${fmt(snap.totalAccounted)}</td><td class="num">${snap.pct}%</td><td>Paid + Credit + Expenses</td></tr>
    <tr><td>Intended Daily Sales Target (${snap.assignedTons} Tons)</td><td class="num">${fmt(snap.targetSales)}</td><td class="num">100.0%</td><td>Baseline expected sales value</td></tr>
    <tr style="color:${snap.variance < 0 ? 'var(--danger)' : 'var(--accent)'}; font-weight:700;">
      <td>Remaining Unexplained Variance / Shortfall</td><td class="num">${fmt(snap.variance)}</td><td class="num">${share(snap.variance)}</td><td>Auto-reconciled difference</td>
    </tr>
  `;

  let regHtml = "";
  const canEditDraft = !isReportLocked();

  state.transactions.forEach((t, idx) => {
    const qtyLabel = t.unitLabel ? `${t.quality} (${t.unitLabel} / ${Number(t.tons).toFixed(3)} T)` : `${t.quality} (${t.tons} T)`;
    const actions = canEditDraft
      ? ` <button type="button" onclick="replaceSaleProof(${idx})" style="margin-left:4px;padding:2px 6px;font-size:0.72rem;cursor:pointer;">Replace</button>` +
        (t.proofUrl ? ` <button type="button" onclick="deleteSaleProof(${idx})" style="margin-left:4px;padding:2px 6px;font-size:0.72rem;cursor:pointer;">Remove</button>` : "") +
        ` <button type="button" onclick="deleteSaleRow(${idx})" style="margin-left:4px;padding:2px 6px;font-size:0.72rem;color:#b91c1c;cursor:pointer;">Delete</button>`
      : "";

    regHtml += `<tr>
      <td>${idx + 1}</td>
      <td><strong>${t.client}</strong></td>
      <td>${qtyLabel}</td>
      <td>${t.channel}</td>
      <td><code>${t.txId}</code></td>
      <td>${t.time}</td>
      <td class="num">${fmt(t.paid)}</td>
      <td class="num">${fmt(t.credit)}</td>
      <td>📎 ${t.proof}${actions}</td>
    </tr>`;
  });

  state.expenses.forEach((x, idx) => {
    const expActions = canEditDraft
      ? ` <button type="button" onclick="replaceExpenseProof(${idx})" style="margin-left:4px;padding:2px 6px;font-size:0.72rem;cursor:pointer;">Replace</button>` +
        (x.proofUrl ? ` <button type="button" onclick="deleteExpenseProof(${idx})" style="margin-left:4px;padding:2px 6px;font-size:0.72rem;cursor:pointer;">Remove</button>` : "") +
        ` <button type="button" onclick="deleteExpenseRow(${idx})" style="margin-left:4px;padding:2px 6px;font-size:0.72rem;color:#b91c1c;cursor:pointer;">Delete</button>`
      : "";

    regHtml += `<tr>
      <td>${state.transactions.length + idx + 1}</td>
      <td><em>${x.desc}</em></td>
      <td>Expense</td>
      <td>Cash Expense Outflow</td>
      <td>Expense Voucher</td>
      <td>${x.time}</td>
      <td class="num">0</td>
      <td class="num">${fmt(x.amount)}</td>
      <td>📎 ${x.proof}${expActions}</td>
    </tr>`;
  });

  regHtml += `<tr class="total-row">
    <td colspan="6">GRAND TOTAL ACCOUNTED FOR (PAID + CREDIT + EXPENSES)</td>
    <td class="num">${fmt(snap.fundsCollected)}</td>
    <td class="num">${fmt(snap.creditTotal + snap.expTotal)}</td>
    <td><strong>${fmt(snap.totalAccounted)} RWF</strong></td>
  </tr>`;
  document.getElementById('registerBody').innerHTML = regHtml;

  const clientMap = {};
  state.transactions.forEach(t => {
    if (!clientMap[t.client]) clientMap[t.client] = { txs: [], paid: 0, credit: 0 };
    clientMap[t.client].txs.push(`${t.txId} (${fmt(t.paid)})`);
    clientMap[t.client].paid += t.paid;
    clientMap[t.client].credit += t.credit;
  });

  let multiHtml = "";
  Object.entries(clientMap).forEach(([name, data]) => {
    if (data.txs.length > 1 || data.credit > 0) {
      multiHtml += `<tr>
        <td><strong>${name}</strong></td>
        <td>${data.txs.join(" + ")}</td>
        <td class="num">${fmt(data.paid)}</td>
        <td class="num">${fmt(data.credit)}</td>
        <td class="num"><strong>${fmt(data.paid + data.credit)}</strong></td>
      </tr>`;
    }
  });
  document.getElementById('multiClientBody').innerHTML = multiHtml || `<tr><td colspan="5" style="text-align:center;color:var(--muted);">Multi-payment & credit customers will auto-group here.</td></tr>`;
}

window.addEventListener('online', () => {
  state.offline = false;
  flushSyncQueue().then(() => loadLatestFromCloud());
});
window.addEventListener('offline', () => {
  state.offline = true;
  updateConnBadge();
});
