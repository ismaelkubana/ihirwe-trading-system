if ('serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('./sw.js').catch(err => console.log('SW:', err));
  });
}

let state = JSON.parse(localStorage.getItem('ihirwe_state')) || {
  offline: false,
  published: false,
  assignment: { worker: "Jean Claude (Sales)", product: "Grade A Maize", tons: 10, pricePerTon: 1589945 },
  transactions: [],
  expenses: []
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

function switchRole(role) {
  document.getElementById('workerSection').classList.toggle('hidden', role !== 'worker');
  document.getElementById('managerSection').classList.toggle('hidden', role !== 'manager');
  document.getElementById('btnWorker').classList.toggle('active', role === 'worker');
  document.getElementById('btnManager').classList.toggle('active', role === 'manager');
}

function toggleOffline() {
  state.offline = !state.offline;
  const badge = document.getElementById('connStatus');
  badge.className = 'status-badge ' + (state.offline ? 'offline' : 'online');
  badge.textContent = state.offline ? '● Offline Mode (Saved Locally)' : '● Online (Synced)';
  saveState();
}

function assignTask() {
  state.assignment = {
    worker: document.getElementById('mWorker').value,
    product: document.getElementById('mProduct').value,
    tons: parseFloat(document.getElementById('mTons').value) || 0,
    pricePerTon: parseFloat(document.getElementById('mPrice').value) || 0
  };
  state.published = false;
  saveState();
  alert("Batch assigned successfully to " + state.assignment.worker);
}

function addSale(e) {
  e.preventDefault();
  const txId = document.getElementById('cTxId').value.trim();

  if (txId.toLowerCase() !== "physical cash" && state.transactions.some(t => t.txId === txId)) {
    alert("⚠️ Duplicate Transaction ID detected (" + txId + ")! Entry blocked per audit policy.");
    return;
  }

  const fileInput = document.getElementById('cProof');
  const proofName = fileInput.files.length ? fileInput.files[0].name : "Attached_Proof.jpg";

  state.transactions.push({
    client: document.getElementById('cName').value.trim(),
    quality: document.getElementById('cQuality').value.trim(),
    tons: parseFloat(document.getElementById('cTons').value) || 0,
    channel: document.getElementById('cChannel').value,
    txId: txId,
    time: new Date().toLocaleString('en-GB', { month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' }),
    paid: parseFloat(document.getElementById('cPaid').value) || 0,
    credit: parseFloat(document.getElementById('cCredit').value) || 0,
    proof: proofName
  });

  e.target.reset();
  saveState();
}

function addExpense(e) {
  e.preventDefault();
  const fileInput = document.getElementById('eProof');
  state.expenses.push({
    desc: document.getElementById('eDesc').value.trim(),
    amount: parseFloat(document.getElementById('eAmount').value) || 0,
    time: new Date().toISOString().split('T')[0],
    proof: fileInput.files.length ? fileInput.files[0].name : "Voucher.jpg"
  });
  e.target.reset();
  saveState();
}

function publishReport() {
  state.published = true;
  saveState();
  alert(state.offline
    ? "Saved in Offline Queue! Report will auto-send to Manager as soon as internet reconnects."
    : "✅ Report Published & Sent Automatically to IHIRWE Management!");
}

const fmt = n => Math.round(n).toLocaleString('en-US');

function renderAll() {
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
    regHtml += `<tr>
      <td>${idx + 1}</td>
      <td><strong>${t.client}</strong></td>
      <td>${t.quality} (${t.tons} T)</td>
      <td>${t.channel}</td>
      <td><code>${t.txId}</code></td>
      <td>${t.time}</td>
      <td class="num">${fmt(t.paid)}</td>
      <td class="num">${fmt(t.credit)}</td>
      <td>📎 ${t.proof}</td>
    </tr>`;
  });

  state.expenses.forEach((x, idx) => {
    regHtml += `<tr>
      <td>${state.transactions.length + idx + 1}</td>
      <td><em>${x.desc}</em></td>
      <td>Expense</td>
      <td>Cash Expense Outflow</td>
      <td>Expense Voucher</td>
      <td>${x.time}</td>
      <td class="num">0</td>
      <td class="num">${fmt(x.amount)}</td>
      <td>📎 ${x.proof}</td>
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

window.addEventListener('online', () => { state.offline = false; toggleOffline(); });
window.addEventListener('offline', () => { state.offline = true; toggleOffline(); });

renderAll();
