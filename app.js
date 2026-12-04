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

let state = JSON.parse(localStorage.getItem('ihirwe_state')) || {
  loggedInRole: null,
  activePortal: 'worker',
  offline: !navigator.onLine,
  published: false,
  assignmentId: null,
  assignment: { worker: "Jean Claude (Sales)", product: "Grade A Maize", tons: 10, pricePerTon: 1589945 },
  transactions: [],
  expenses: [],
  syncQueue: []
};

function saveState() {
  localStorage.setItem('ihirwe_state', JSON.stringify(state));
  renderAll();
}

function changeLang(lang) {
  document.querySelectorAll('[data-i18n]').forEach(el => {
    const key = el.getAttribute('data-i18n');
    if (i18n[lang] && i18n[lang][key]) el.textContent = i18n[lang][key];
  });
}

function applyAuthAndPortalUI() {
  const isLoggedIn = Boolean(state.loggedInRole);
  document.getElementById('loginScreen').classList.toggle('hidden', isLoggedIn);
  document.getElementById('appShell').classList.toggle('hidden', !isLoggedIn);
  document.getElementById('portalControls').classList.toggle('hidden', !isLoggedIn);

  if (!isLoggedIn) return;

  const isManager = state.loggedInRole === 'manager';
  document.getElementById('btnManager').classList.toggle('hidden', !isManager);
  document.getElementById('btnWorker').classList.toggle('hidden', isManager);

  const portal = isManager ? (state.activePortal || 'manager') : 'worker';
  state.activePortal = portal;

  document.getElementById('workerSection').classList.toggle('hidden', portal !== 'worker');
  document.getElementById('managerSection').classList.toggle('hidden', portal !== 'manager');
  document.getElementById('btnWorker').classList.toggle('active', portal === 'worker');
  document.getElementById('btnManager').classList.toggle('active', portal === 'manager');
}

function handleLogin(e) {
  e.preventDefault();
  const role = document.getElementById('loginRole').value;
  const pin = document.getElementById('loginPin').value.trim();

  if (pin !== PORTAL_PINS[role]) {
    alert("Invalid PIN for the selected portal.");
    return;
  }

  state.loggedInRole = role;
  state.activePortal = role;
  document.getElementById('loginForm').reset();
  saveState();
  if (role === 'manager') loadLatestFromCloud();
}

function logoutUser() {
  state.loggedInRole = null;
  saveState();
}

function switchRole(role) {
  if (role === 'manager' && state.loggedInRole !== 'manager') {
    alert("Manager Portal requires Manager sign-in.");
    return;
  }
  state.activePortal = role;
  saveState();
  if (role === 'manager') loadLatestFromCloud();
}

function updateConnBadge() {
  const badge = document.getElementById('connStatus');
  if (!badge) return;
  badge.className = 'status-badge ' + (state.offline ? 'offline' : 'online');
  const pending = (state.syncQueue && state.syncQueue.length) ? ` (${state.syncQueue.length} queued)` : '';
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

async function assignTask() {
  const worker = document.getElementById('mWorker').value.trim();
  const product = document.getElementById('mProduct').value.trim();
  const tons = parseFloat(document.getElementById('mTons').value) || 0;
  const pricePerTon = parseFloat(document.getElementById('mPrice').value) || 0;

  state.assignment = { worker, product, tons, pricePerTon };
  state.transactions = [];
  state.expenses = [];
  state.published = false;
  state.assignmentId = null;

  if (!state.offline && sb) {
    const { data, error } = await sb
      .from('assignments')
      .insert([{
        worker_name: worker,
        product_name: product,
        tons_assigned: tons,
        price_per_ton: pricePerTon,
        status: 'DRAFT'
      }])
      .select()
      .single();

    if (!error && data) {
      state.assignmentId = data.id;
    } else if (error) {
      console.error("Assignment sync error:", error);
    }
  }

  saveState();
  alert("Batch assigned successfully to " + state.assignment.worker);
}

async function addSale(e) {
  e.preventDefault();
  const txId = document.getElementById('cTxId').value.trim();

  if (txId.toLowerCase() !== "physical cash" && state.transactions.some(t => t.txId === txId)) {
    alert("⚠️ Duplicate Transaction ID detected (" + txId + ")! Entry blocked per audit policy.");
    return;
  }

  const fileInput = document.getElementById('cProof');
  const file = fileInput.files[0];
  const proofUrl = await uploadProofFile(file);
  const proofDisplay = proofUrl
    ? `<a href="${proofUrl}" target="_blank" rel="noopener">View Proof</a>`
    : (file ? file.name : "Attached_Proof.jpg");

  const txRecord = {
    id: null,
    client: document.getElementById('cName').value.trim(),
    quality: document.getElementById('cQuality').value.trim(),
    tons: parseFloat(document.getElementById('cTons').value) || 0,
    channel: document.getElementById('cChannel').value,
    txId: txId,
    time: new Date().toLocaleString('en-GB', { month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' }),
    paid: parseFloat(document.getElementById('cPaid').value) || 0,
    credit: parseFloat(document.getElementById('cCredit').value) || 0,
    proof: proofDisplay,
    proofUrl: proofUrl
  };

  const dbPayload = {
    assignment_id: state.assignmentId,
    client_name: txRecord.client,
    quality: txRecord.quality,
    tons_sold: txRecord.tons,
    channel: txRecord.channel,
    tx_id: txRecord.txId,
    paid_rwf: txRecord.paid,
    credit_rwf: txRecord.credit,
    proof_url: proofUrl
  };

  const localIdx = state.transactions.push(txRecord) - 1;

  if (state.offline || !sb) {
    state.syncQueue.push({ table: 'transactions', localIndex: localIdx, payload: dbPayload });
  } else {
    const { data, error } = await sb.from('transactions').insert([dbPayload]).select().single();
    if (!error && data) {
      state.transactions[localIdx].id = data.id;
    } else if (error) {
      console.error("Transaction sync error:", error);
    }
  }

  e.target.reset();
  saveState();
}

async function addExpense(e) {
  e.preventDefault();
  const fileInput = document.getElementById('eProof');
  const file = fileInput.files[0];
  const proofUrl = await uploadProofFile(file);
  const proofDisplay = proofUrl
    ? `<a href="${proofUrl}" target="_blank" rel="noopener">View Receipt</a>`
    : (file ? file.name : "Voucher.jpg");

  const expRecord = {
    id: null,
    desc: document.getElementById('eDesc').value.trim(),
    amount: parseFloat(document.getElementById('eAmount').value) || 0,
    time: new Date().toISOString().split('T')[0],
    proof: proofDisplay,
    proofUrl: proofUrl
  };

  const dbPayload = {
    assignment_id: state.assignmentId,
    description: expRecord.desc,
    amount_rwf: expRecord.amount,
    proof_url: proofUrl
  };

  const localIdx = state.expenses.push(expRecord) - 1;

  if (state.offline || !sb) {
    state.syncQueue.push({ table: 'expenses', localIndex: localIdx, payload: dbPayload });
  } else {
    const { data, error } = await sb.from('expenses').insert([dbPayload]).select().single();
    if (!error && data) {
      state.expenses[localIdx].id = data.id;
    } else if (error) {
      console.error("Expense sync error:", error);
    }
  }

  e.target.reset();
  saveState();
}

async function deleteSaleProof(index) {
  if (state.published) {
    alert("Report is already published. Ask the manager to reopen draft status before removing proof.");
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
  if (state.published) {
    alert("Report is already published. Ask the manager to reopen draft status before removing proof.");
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

async function publishReport() {
  state.published = true;
  if (!state.offline && sb && state.assignmentId) {
    await sb.from('assignments').update({ status: 'PUBLISHED' }).eq('id', state.assignmentId);
  }
  saveState();
  alert(state.offline
    ? "Saved in Offline Queue! Report will auto-send to Manager as soon as internet reconnects."
    : "✅ Report Published & Sent Automatically to IHIRWE Management!");
}

async function flushSyncQueue() {
  if (!sb || !Array.isArray(state.syncQueue) || state.syncQueue.length === 0) return;

  if (!state.assignmentId) {
    const { data, error } = await sb
      .from('assignments')
      .insert([{
        worker_name: state.assignment.worker,
        product_name: state.assignment.product,
        tons_assigned: state.assignment.tons,
        price_per_ton: state.assignment.pricePerTon,
        status: state.published ? 'PUBLISHED' : 'DRAFT'
      }])
      .select()
      .single();
    if (!error && data) {
      state.assignmentId = data.id;
    }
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

async function loadLatestFromCloud() {
  if (state.offline || !sb) return;

  const { data: latest, error } = await sb
    .from('assignments')
    .select('*')
    .order('created_at', { ascending: false })
    .limit(1)
    .maybeSingle();

  if (error || !latest) return;

  state.assignmentId = latest.id;
  state.assignment = {
    worker: latest.worker_name,
    product: latest.product_name,
    tons: Number(latest.tons_assigned),
    pricePerTon: Number(latest.price_per_ton)
  };
  state.published = latest.status === 'PUBLISHED';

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

  saveState();
}

const fmt = n => Math.round(n).toLocaleString('en-US');

function renderAll() {
  applyAuthAndPortalUI();
  updateConnBadge();
  document.getElementById('repDate').textContent = new Date().toISOString().split('T')[0];
  document.getElementById('repWorker').textContent = state.assignment.worker;

  const statusEl = document.getElementById('repStatus');
  statusEl.textContent = state.published ? "PUBLISHED & SENT TO MANAGER" : "DRAFT (IN PROGRESS)";
  statusEl.style.color = state.published ? "var(--accent)" : "var(--warning)";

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
  state.transactions.forEach((t, idx) => {
    const removeBtn = (!state.published && t.proofUrl)
      ? ` <button type="button" onclick="deleteSaleProof(${idx})" style="margin-left:6px;padding:2px 6px;font-size:0.75rem;cursor:pointer;">Remove</button>`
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
      <td>📎 ${t.proof}${removeBtn}</td>
    </tr>`;
  });

  state.expenses.forEach((x, idx) => {
    const expRemoveBtn = (!state.published && x.proofUrl)
      ? ` <button type="button" onclick="deleteExpenseProof(${idx})" style="margin-left:6px;padding:2px 6px;font-size:0.75rem;cursor:pointer;">Remove</button>`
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
      <td>📎 ${x.proof}${expRemoveBtn}</td>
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

loadLatestFromCloud();
renderAll();
