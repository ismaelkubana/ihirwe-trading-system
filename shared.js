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

function normalizeMethodLabel(channel) {
  if (channel === "MTN MoMo" || channel === "MoMo" || channel === "MTN") return "MTN";
  if (channel === "I&M Bank") return "I&M Bank";
  if (channel === "Cash at Hand") return "Cash";
  if (channel === "I&M Agent Deposit") return "I&M Agent";
  if (channel === "Partial Paid + Credit") return "Partial + Credit";
  return channel || "Other";
}

function convertQtyToTons(qty, unit) {
  const value = Number(qty) || 0;
  if (unit === 'kg') return value / KG_PER_TON;
  if (unit === 'package') return (value * KG_PER_PACKAGE) / KG_PER_TON;
  return value;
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
    tx.proof = `<a href="${newUrl}" target="_blank" rel="noopener">View</a>`;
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
    exp.proof = `<a href="${newUrl}" target="_blank" rel="noopener">View</a>`;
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

function buildReportSnapshot(customSource) {
  const src = customSource || {
    id: state.assignmentId || `local-${Date.now()}`,
    date: new Date().toISOString().split('T')[0],
    worker: state.assignment.worker,
    product: state.assignment.product,
    status: state.reportStatus,
    assignedTons: Number(state.assignment.tons) || 0,
    pricePerTon: Number(state.assignment.pricePerTon) || 0,
    transactions: state.transactions,
    expenses: state.expenses
  };

  const assignedTons = Number(src.assignedTons) || 0;
  const pricePerTon = Number(src.pricePerTon) || 0;
  const targetSales = assignedTons * pricePerTon;
  const txs = Array.isArray(src.transactions) ? src.transactions : [];
  const exps = Array.isArray(src.expenses) ? src.expenses : [];

  const tonsSold = txs.reduce((s, t) => s + (Number(t.tons) || 0), 0);
  const remTons = Math.max(0, assignedTons - tonsSold);

  const usedMethods = {};
  let totalPaid = 0;
  let creditTotal = 0;

  txs.forEach(t => {
    const method = normalizeMethodLabel(t.channel);
    const paid = Number(t.paid) || 0;
    const credit = Number(t.credit) || 0;
    totalPaid += paid;
    creditTotal += credit;
    if (paid > 0) {
      usedMethods[method] = (usedMethods[method] || 0) + paid;
    }
  });

  const expTotal = exps.reduce((s, x) => s + (Number(x.amount) || 0), 0);
  const revenueBeforeExpenses = totalPaid + creditTotal;
  const revenueAfterExpenses = revenueBeforeExpenses - expTotal;
  const fundsAfterExpenses = totalPaid - expTotal;
  const pctBeforeExp = targetSales > 0 ? ((revenueBeforeExpenses / targetSales) * 100).toFixed(1) : "0.0";
  const pctAfterExp = targetSales > 0 ? ((revenueAfterExpenses / targetSales) * 100).toFixed(1) : "0.0";

  return {
    id: src.id,
    date: src.date || new Date().toISOString().split('T')[0],
    worker: src.worker,
    product: src.product,
    status: src.status || 'DRAFT',
    assignedTons,
    pricePerTon,
    targetSales,
    tonsSold,
    remTons,
    usedMethods,
    totalPaid,
    creditTotal,
    expTotal,
    revenueBeforeExpenses,
    revenueAfterExpenses,
    fundsAfterExpenses,
    pctBeforeExp,
    pctAfterExp,
    txCount: txs.length,
    expCount: exps.length,
    transactions: txs,
    expenses: exps
  };
}

function recordPublishedSnapshot(snap) {
  const cleanSnap = {
    ...snap,
    transactions: snap.transactions.map(t => ({ ...t })),
    expenses: snap.expenses.map(e => ({ ...e }))
  };
  const idx = state.publishedHistory.findIndex(item => String(item.id) === String(cleanSnap.id));
  if (idx >= 0) {
    state.publishedHistory[idx] = cleanSnap;
  } else {
    state.publishedHistory.unshift(cleanSnap);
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

  for (const b of batches) {
    const existing = state.publishedHistory.find(h => String(h.id) === String(b.id));
    if (existing && existing.transactions && existing.transactions.length) continue;

    const { data: txs } = await sb
      .from('transactions')
      .select('*')
      .eq('assignment_id', b.id)
      .order('created_at', { ascending: true });

    const { data: exps } = await sb
      .from('expenses')
      .select('*')
      .eq('assignment_id', b.id)
      .order('created_at', { ascending: true });

    const mappedTxs = (txs || []).map(t => ({
      id: t.id,
      client: t.client_name,
      quality: t.quality,
      tons: Number(t.tons_sold),
      channel: normalizeMethodLabel(t.channel),
      txId: t.tx_id,
      time: new Date(t.created_at).toLocaleString('en-GB', { month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' }),
      paid: Number(t.paid_rwf),
      credit: Number(t.credit_rwf),
      proofUrl: t.proof_url,
      proof: t.proof_url ? `<a href="${t.proof_url}" target="_blank" rel="noopener">View</a>` : "None"
    }));

    const mappedExps = (exps || []).map(x => ({
      id: x.id,
      desc: x.description,
      amount: Number(x.amount_rwf),
      time: x.created_at ? x.created_at.split('T')[0] : new Date().toISOString().split('T')[0],
      proofUrl: x.proof_url,
      proof: x.proof_url ? `<a href="${x.proof_url}" target="_blank" rel="noopener">View</a>` : "None"
    }));

    const snap = buildReportSnapshot({
      id: b.id,
      date: b.created_at ? b.created_at.split('T')[0] : new Date().toISOString().split('T')[0],
      worker: b.worker_name,
      product: b.product_name,
      status: b.status,
      assignedTons: Number(b.tons_assigned) || 0,
      pricePerTon: Number(b.price_per_ton) || 0,
      transactions: mappedTxs,
      expenses: mappedExps
    });
    recordPublishedSnapshot(snap);
  }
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

  // If the latest batch was already published and cleared locally, wait for a new assignment
  if ((latest.status === 'PUBLISHED' || latest.status === 'VERIFIED') && String(latest.id) === String(state.assignmentId) && state.transactions.length === 0 && state.expenses.length === 0) {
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
      channel: normalizeMethodLabel(t.channel),
      txId: t.tx_id,
      time: new Date(t.created_at).toLocaleString('en-GB', { month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' }),
      paid: Number(t.paid_rwf),
      credit: Number(t.credit_rwf),
      proofUrl: t.proof_url,
      proof: t.proof_url ? `<a href="${t.proof_url}" target="_blank" rel="noopener">View</a>` : "Removed"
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
      proof: x.proof_url ? `<a href="${x.proof_url}" target="_blank" rel="noopener">View</a>` : "Removed"
    }));
  }

  saveState(onLoaded);
}

const fmt = n => Math.round(n).toLocaleString('en-US');

function renderReport(overrideSnapshot) {
  updateConnBadge();
  const repDate = document.getElementById('repDate');
  if (!repDate) return;

  const snap = overrideSnapshot || buildReportSnapshot();
  const isArchivedView = Boolean(overrideSnapshot);

  repDate.textContent = snap.date;
  document.getElementById('repWorker').textContent = snap.worker;

  const statusEl = document.getElementById('repStatus');
  if (snap.status === 'VERIFIED') {
    statusEl.textContent = "VERIFIED";
    statusEl.style.color = "var(--accent)";
  } else if (snap.status === 'PUBLISHED') {
    statusEl.textContent = "PUBLISHED";
    statusEl.style.color = "var(--primary)";
  } else {
    statusEl.textContent = "DRAFT";
    statusEl.style.color = "var(--warning)";
  }

  const introEl = document.getElementById('reportIntroText');
  if (introEl) {
    introEl.textContent =
      `Report for batch "${snap.product}" handled by ${snap.worker} on ${snap.date} (IHIRWE Trading Co. Ltd, TIN: 107287445). Assigned stock: ${snap.assignedTons.toFixed(2)} Tons at ${fmt(snap.pricePerTon)} RWF/Ton.`;
  }

  const execNoteEl = document.getElementById('reportExecNarrative');
  if (execNoteEl) {
    execNoteEl.textContent =
      `Sold: ${snap.tonsSold.toFixed(2)} Tons (Remaining: ${snap.remTons.toFixed(2)} Tons). Revenue before minus expenses: ${fmt(snap.revenueBeforeExpenses)} RWF; expenses: ${fmt(snap.expTotal)} RWF; revenue after minus expenses: ${fmt(snap.revenueAfterExpenses)} RWF.`;
  }

  const conclEl = document.getElementById('reportConclusionText');
  const conclWorkerEl = document.getElementById('conclusionWorkerName');
  if (conclEl) {
    conclEl.textContent =
      `Summary across ${snap.txCount} customer sales and ${snap.expCount} expenses: Revenue before minus expenses is ${fmt(snap.revenueBeforeExpenses)} RWF and revenue after minus expenses is ${fmt(snap.revenueAfterExpenses)} RWF.`;
  }
  if (conclWorkerEl) {
    conclWorkerEl.textContent = snap.worker;
  }

  const share = v => snap.targetSales > 0 ? ((v / snap.targetSales) * 100).toFixed(1) + "%" : "0.0%";
  const methodRows = Object.entries(snap.usedMethods)
    .map(([method, amt]) => `<tr><td>${method}</td><td class="num">${fmt(amt)}</td><td class="num">${share(amt)}</td></tr>`)
    .join('');

  document.getElementById('execSummaryBody').innerHTML = `
    ${methodRows || `<tr><td>Payments Collected</td><td class="num">0</td><td class="num">0.0%</td></tr>`}
    <tr><td>Customer Credit</td><td class="num">${fmt(snap.creditTotal)}</td><td class="num">${share(snap.creditTotal)}</td></tr>
    <tr><td>Revenue Before Minus Expenses</td><td class="num">${fmt(snap.revenueBeforeExpenses)}</td><td class="num">${snap.pctBeforeExp}%</td></tr>
    <tr><td>Expenses</td><td class="num">${fmt(snap.expTotal)}</td><td class="num">${share(snap.expTotal)}</td></tr>
    <tr class="total-row"><td>Revenue After Minus Expenses</td><td class="num">${fmt(snap.revenueAfterExpenses)}</td><td class="num">${snap.pctAfterExp}%</td></tr>
  `;

  let regHtml = "";
  const canEditDraft = !isReportLocked() && !isArchivedView;

  snap.transactions.forEach((t, idx) => {
    const qtyLabel = t.unitLabel ? `${t.quality} (${t.unitLabel})` : `${t.quality} (${t.tons} T)`;
    const actions = canEditDraft
      ? ` <button type="button" onclick="replaceSaleProof(${idx})" style="margin-left:4px;padding:2px 6px;font-size:0.72rem;cursor:pointer;">Replace</button>` +
        (t.proofUrl ? ` <button type="button" onclick="deleteSaleProof(${idx})" style="margin-left:4px;padding:2px 6px;font-size:0.72rem;cursor:pointer;">Remove</button>` : "") +
        ` <button type="button" onclick="deleteSaleRow(${idx})" style="margin-left:4px;padding:2px 6px;font-size:0.72rem;color:#b91c1c;cursor:pointer;">Delete</button>`
      : "";

    regHtml += `<tr>
      <td>${idx + 1}</td>
      <td><strong>${t.client}</strong></td>
      <td>${qtyLabel}</td>
      <td>${normalizeMethodLabel(t.channel)}</td>
      <td><code>${t.txId}</code></td>
      <td class="num">${fmt(t.paid)}</td>
      <td class="num">${fmt(t.credit)}</td>
      <td>📎 ${t.proof}${actions}</td>
    </tr>`;
  });

  regHtml += `<tr class="total-row">
    <td colspan="5">TOTAL CUSTOMER TRANSACTIONS</td>
    <td class="num">${fmt(snap.totalPaid)}</td>
    <td class="num">${fmt(snap.creditTotal)}</td>
    <td></td>
  </tr>`;
  document.getElementById('registerBody').innerHTML = regHtml;

  const clientMap = {};
  snap.transactions.forEach(t => {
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
  document.getElementById('multiClientBody').innerHTML = multiHtml || `<tr><td colspan="5" style="text-align:center;color:var(--muted);">No multi-payment or credit customers.</td></tr>`;
}

window.addEventListener('online', () => {
  state.offline = false;
  flushSyncQueue().then(() => loadLatestFromCloud());
});
window.addEventListener('offline', () => {
  state.offline = true;
  updateConnBadge();
});
