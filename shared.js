const SUPABASE_URL = "https://hrrerbthkywkzvlwsjta.supabase.co";
const SUPABASE_PUBLISHABLE_KEY = "sb_publishable_XXeSVVvRkKEscZnvYDFcJw_TAtJC0F6";
const sb = (window.supabase && SUPABASE_URL && SUPABASE_PUBLISHABLE_KEY)
  ? window.supabase.createClient(SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY)
  : null;

const PORTAL_PINS = {
  worker: "1111",
  manager: "2222"
};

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
    syncQueue: []
  };
}

let state = JSON.parse(localStorage.getItem('ihirwe_state')) || getDefaultState();
if (!state.assignment) state.assignment = getDefaultState().assignment;
if (!Array.isArray(state.transactions)) state.transactions = [];
if (!Array.isArray(state.expenses)) state.expenses = [];
if (!Array.isArray(state.syncQueue)) state.syncQueue = [];
if (typeof state.published === 'boolean' && !state.reportStatus) {
  state.reportStatus = state.published ? 'PUBLISHED' : 'DRAFT';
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
  badge.textContent = state.offline ? `● Offline Mode${pending}` : `● Online (Cloud Synced)`;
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
    if (oldPath) {
      await sb.storage.from('proofs').remove([oldPath]);
    }
    if (tx.id) {
      await sb.from('transactions').update({ proof_url: newUrl }).eq('id', tx.id);
    }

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
    if (oldPath) {
      await sb.storage.from('proofs').remove([oldPath]);
    }
    if (exp.id) {
      await sb.from('expenses').update({ proof_url: newUrl }).eq('id', exp.id);
    }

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
  if (filePath && !state.offline && sb) {
    await sb.storage.from('proofs').remove([filePath]);
  }
  if (tx.id && !state.offline && sb) {
    await sb.from('transactions').update({ proof_url: null }).eq('id', tx.id);
  }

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
  if (filePath && !state.offline && sb) {
    await sb.storage.from('proofs').remove([filePath]);
  }
  if (exp.id && !state.offline && sb) {
    await sb.from('expenses').update({ proof_url: null }).eq('id', exp.id);
  }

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
  if (filePath && !state.offline && sb) {
    await sb.storage.from('proofs').remove([filePath]);
  }
  if (tx.id && !state.offline && sb) {
    await sb.from('transactions').delete().eq('id', tx.id);
  }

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
  if (filePath && !state.offline && sb) {
    await sb.storage.from('proofs').remove([filePath]);
  }
  if (exp.id && !state.offline && sb) {
    await sb.from('expenses').delete().eq('id', exp.id);
  }

  state.expenses.splice(index, 1);
  saveState();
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

async function loadLatestFromCloud(onLoaded) {
  if (state.offline || !sb) {
    if (typeof onLoaded === 'function') onLoaded();
    return;
  }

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

  saveState(onLoaded);
}

const fmt = n => Math.round(n).toLocaleString('en-US');

function renderReport() {
  updateConnBadge();
  const repDate = document.getElementById('repDate');
  if (!repDate) return;

  repDate.textContent = new Date().toISOString().split('T')[0];
  document.getElementById('repWorker').textContent = state.assignment.worker;

  const statusEl = document.getElementById('repStatus');
  if (state.reportStatus === 'VERIFIED') {
    statusEl.textContent = "VERIFIED BY MANAGER";
    statusEl.style.color = "var(--accent)";
  } else if (state.reportStatus === 'PUBLISHED') {
    statusEl.textContent = "PUBLISHED & SENT TO MANAGER";
    statusEl.style.color = "var(--primary)";
  } else {
    statusEl.textContent = "DRAFT (IN PROGRESS)";
    statusEl.style.color = "var(--warning)";
  }

  const targetSales = state.assignment.tons * state.assignment.pricePerTon;
  const tonsSold = state.transactions.reduce((s, t) => s + t.tons, 0);
  const remTons = Math.max(0, state.assignment.tons - tonsSold);

  let cashTotal = 0, digitalTotal = 0, creditTotal = 0;
  state.transactions.forEach(t => {
    if (t.channel === "Cash at Hand") cashTotal += t.paid;
    else digitalTotal += t.paid;
    creditTotal += t.credit;
  });

  const expTotal = state.expenses.reduce((s, x) => s + x.amount, 0);
  const fundsCollected = cashTotal + digitalTotal;
  const totalAccounted = fundsCollected + creditTotal + expTotal;
  const variance = totalAccounted - targetSales;
  const pct = targetSales > 0 ? ((totalAccounted / targetSales) * 100).toFixed(1) : "0.0";

  document.getElementById('kpiAssigned').textContent = state.assignment.tons.toFixed(2) + " Tons";
  document.getElementById('kpiPriceInfo').textContent = "Target: " + fmt(targetSales) + " RWF";
  document.getElementById('kpiRemaining').textContent = remTons.toFixed(2) + " Tons";
  document.getElementById('kpiSoldInfo').textContent = tonsSold.toFixed(2) + " Tons Sold";
  document.getElementById('kpiCollected').textContent = fmt(fundsCollected) + " RWF";
  document.getElementById('kpiCreditInfo').textContent = "Credit Owed: " + fmt(creditTotal) + " RWF";
  document.getElementById('kpiRealization').textContent = pct + "%";
  document.getElementById('kpiVariance').textContent = "Variance: " + fmt(variance) + " RWF";

  const share = v => targetSales > 0 ? ((v / targetSales) * 100).toFixed(1) + "%" : "0.0%";
  document.getElementById('execSummaryBody').innerHTML = `
    <tr><td>Cash Received at Hand</td><td class="num">${fmt(cashTotal)}</td><td class="num">${share(cashTotal)}</td><td>Physical cash handed over</td></tr>
    <tr><td>Verified MoMo & I&M Bank Transfers</td><td class="num">${fmt(digitalTotal)}</td><td class="num">${share(digitalTotal)}</td><td>Duplicates automatically blocked</td></tr>
    <tr class="total-row"><td>Subtotal: Actual Cash & Digital Funds Collected</td><td class="num">${fmt(fundsCollected)}</td><td class="num">${share(fundsCollected)}</td><td>Verified funds received</td></tr>
    <tr><td>Customer Credit Owed (Open Receivables)</td><td class="num">${fmt(creditTotal)}</td><td class="num">${share(creditTotal)}</td><td>Approved credit balances</td></tr>
    <tr><td>Operating Expenses Paid from Daily Sales</td><td class="num">${fmt(expTotal)}</td><td class="num">${share(expTotal)}</td><td>Daily cash operating expenditure</td></tr>
    <tr class="total-row"><td>TOTAL SALES VALUE ACCOUNTED FOR</td><td class="num">${fmt(totalAccounted)}</td><td class="num">${pct}%</td><td>Paid + Credit + Expenses</td></tr>
    <tr><td>Intended Daily Sales Target (${state.assignment.tons} Tons)</td><td class="num">${fmt(targetSales)}</td><td class="num">100.0%</td><td>Baseline expected sales value</td></tr>
    <tr style="color:${variance < 0 ? 'var(--danger)' : 'var(--accent)'}; font-weight:700;">
      <td>Remaining Unexplained Variance / Shortfall</td><td class="num">${fmt(variance)}</td><td class="num">${share(variance)}</td><td>Auto-reconciled difference</td>
    </tr>
  `;

  let regHtml = "";
  const canEditDraft = !isReportLocked();

  state.transactions.forEach((t, idx) => {
    const actions = canEditDraft
      ? ` <button type="button" onclick="replaceSaleProof(${idx})" style="margin-left:4px;padding:2px 6px;font-size:0.72rem;cursor:pointer;">Replace</button>` +
        (t.proofUrl ? ` <button type="button" onclick="deleteSaleProof(${idx})" style="margin-left:4px;padding:2px 6px;font-size:0.72rem;cursor:pointer;">Remove</button>` : "") +
        ` <button type="button" onclick="deleteSaleRow(${idx})" style="margin-left:4px;padding:2px 6px;font-size:0.72rem;color:#b91c1c;cursor:pointer;">Delete</button>`
      : "";

    regHtml += `<tr>
      <td>${idx + 1}</td>
      <td><strong>${t.client}</strong></td>
      <td>${t.quality} (${t.tons} T)</td>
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
    <td class="num">${fmt(fundsCollected)}</td>
    <td class="num">${fmt(creditTotal + expTotal)}</td>
    <td><strong>${fmt(totalAccounted)} RWF</strong></td>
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
