let activeWorkerTab = 'stock';
let viewingHistoryIndex = null;

document.addEventListener('DOMContentLoaded', () => {
  if (!requireRole('worker')) return;
  initLang();
  switchWorkerTab('stock');
  renderWorkerBatchHeader();
  renderAllWorkerTabs();
  loadLatestFromCloud(() => {
    renderWorkerBatchHeader();
    renderAllWorkerTabs();
  });
});

function switchWorkerTab(tabName) {
  activeWorkerTab = tabName;
  const tabs = ['stock', 'selling', 'expenses', 'revenue', 'transactions', 'report', 'history'];

  tabs.forEach(t => {
    const cap = t.charAt(0).toUpperCase() + t.slice(1);
    const panel = document.getElementById(`tab${cap}`);
    const btn = document.getElementById(`tabBtn${cap}`);
    const isCurrent = t === tabName;

    if (panel) panel.classList.toggle('hidden', !isCurrent);
    if (btn) {
      btn.classList.toggle('active', isCurrent);
      btn.setAttribute('aria-selected', isCurrent ? 'true' : 'false');
    }
  });

  if (tabName === 'report') {
    viewingHistoryIndex = null;
    const viewer = document.getElementById('historyViewerCard');
    if (viewer) viewer.classList.add('hidden');
    const sheet = document.getElementById('officialReport');
    if (sheet && sheet.parentElement !== document.getElementById('tabReport')) {
      document.getElementById('tabReport').appendChild(sheet);
    }
  }

  if (!state.offline && sb) {
    loadLatestFromCloud(() => {
      renderWorkerBatchHeader();
      renderAllWorkerTabs();
    });
  } else {
    renderAllWorkerTabs();
  }
}

function renderWorkerBatchHeader() {
  const el = document.getElementById('workerBatchSummary');
  if (!el) return;
  const hasActiveWork = !isReportLocked() && (state.transactions.length > 0 || state.expenses.length > 0 || state.assignmentId);
  el.textContent = hasActiveWork
    ? `${state.assignment.product} — ${fmt(state.assignment.pricePerTon)} RWF/T`
    : "Waiting for Manager Assignment";
  const pubBtn = document.getElementById('btnPublish');
  if (pubBtn) pubBtn.classList.toggle('hidden', isReportLocked());
  updateSaleCalcPreview();
}

function renderAllWorkerTabs() {
  if (viewingHistoryIndex !== null && state.publishedHistory[viewingHistoryIndex]) {
    renderReport(buildReportSnapshot(state.publishedHistory[viewingHistoryIndex]));
  } else {
    renderReport();
  }

  const snap = buildReportSnapshot();
  const soldPct = snap.assignedTons > 0 ? ((snap.tonsSold / snap.assignedTons) * 100).toFixed(1) : "0.0";
  const share = v => snap.targetSales > 0 ? ((v / snap.targetSales) * 100).toFixed(1) + "%" : "0.0%";

  // 1. Stock Tab
  document.getElementById('stockAssignedVal').textContent = snap.assignedTons.toFixed(2) + " Tons";
  document.getElementById('stockProductInfo').textContent = "Product: " + snap.product;
  document.getElementById('stockRemainingVal').textContent = snap.remTons.toFixed(2) + " Tons";
  document.getElementById('stockSoldInfo').textContent = "Sold: " + snap.tonsSold.toFixed(2) + " Tons";
  document.getElementById('stockPctVal').textContent = soldPct + "%";
  document.getElementById('stockTxCountVal').textContent = String(snap.txCount);
  document.getElementById('stockExpCountVal').textContent = "Expenses: " + snap.expCount;

  document.getElementById('stockBreakdownBody').innerHTML = `
    <tr>
      <td><strong>${snap.product}</strong></td>
      <td class="num">${snap.assignedTons.toFixed(2)} T</td>
      <td class="num">${snap.tonsSold.toFixed(2)} T</td>
      <td class="num"><strong>${snap.remTons.toFixed(2)} T</strong></td>
      <td>${isReportLocked() ? "Awaiting Next Assignment" : (snap.remTons <= 0 ? "Batch Depleted" : "Active")}</td>
    </tr>
  `;

  // 3. Expenses Tab
  document.getElementById('expensesTotalLabel').textContent = fmt(snap.expTotal) + " RWF";
  const canEditDraft = !isReportLocked();
  let expRows = "";
  state.expenses.forEach((x, idx) => {
    const expActions = canEditDraft
      ? ` <button type="button" onclick="replaceExpenseProof(${idx})" style="margin-left:4px;padding:2px 6px;font-size:0.72rem;cursor:pointer;">Replace</button>` +
        (x.proofUrl ? ` <button type="button" onclick="deleteExpenseProof(${idx})" style="margin-left:4px;padding:2px 6px;font-size:0.72rem;cursor:pointer;">Remove</button>` : "") +
        ` <button type="button" onclick="deleteExpenseRow(${idx})" style="margin-left:4px;padding:2px 6px;font-size:0.72rem;color:#b91c1c;cursor:pointer;">Delete</button>`
      : "";

    expRows += `<tr>
      <td>${idx + 1}</td>
      <td><em>${x.desc}</em></td>
      <td>${x.time}</td>
      <td class="num">${fmt(x.amount)}</td>
      <td>📎 ${x.proof}${expActions}</td>
    </tr>`;
  });
  document.getElementById('expensesLogBody').innerHTML =
    expRows || `<tr><td colspan="5" style="text-align:center;color:var(--muted);">No expenses recorded.</td></tr>`;

  // 4. Revenue Tab (Only used payment methods + before & after minus expenses)
  document.getElementById('revBeforeExpVal').textContent = fmt(snap.revenueBeforeExpenses) + " RWF";
  document.getElementById('revPaidCreditInfo').textContent = `Paid: ${fmt(snap.totalPaid)} | Credit: ${fmt(snap.creditTotal)}`;
  document.getElementById('revExpensesVal').textContent = fmt(snap.expTotal) + " RWF";
  document.getElementById('revAfterExpVal').textContent = fmt(snap.revenueAfterExpenses) + " RWF";
  document.getElementById('revAfterPctInfo').textContent = `${snap.pctAfterExp}% of target`;

  const usedEntries = Object.entries(snap.usedMethods);
  let revRows = usedEntries
    .map(([method, amt]) => `<tr><td>${method}</td><td class="num">${fmt(amt)}</td><td class="num">${share(amt)}</td></tr>`)
    .join('');
  if (snap.creditTotal > 0) {
    revRows += `<tr><td>Credit</td><td class="num">${fmt(snap.creditTotal)}</td><td class="num">${share(snap.creditTotal)}</td></tr>`;
  }
  revRows += `
    <tr class="total-row"><td>Revenue Before Minus Expenses</td><td class="num">${fmt(snap.revenueBeforeExpenses)}</td><td class="num">${snap.pctBeforeExp}%</td></tr>
    <tr><td>Minus Expenses</td><td class="num">-${fmt(snap.expTotal)}</td><td class="num">${share(snap.expTotal)}</td></tr>
    <tr class="total-row"><td>Revenue After Minus Expenses</td><td class="num">${fmt(snap.revenueAfterExpenses)}</td><td class="num">${snap.pctAfterExp}%</td></tr>
  `;
  document.getElementById('revenueUsedMethodsBody').innerHTML = revRows;

  // 5. All Transactions Tab (Customer transactions only)
  let txRows = "";
  state.transactions.forEach((t, idx) => {
    const qtyText = t.unitLabel ? `${t.unitLabel}` : `${t.tons} T`;
    const actions = canEditDraft
      ? ` <button type="button" onclick="replaceSaleProof(${idx})" style="margin-left:4px;padding:2px 6px;font-size:0.72rem;cursor:pointer;">Replace</button>` +
        (t.proofUrl ? ` <button type="button" onclick="deleteSaleProof(${idx})" style="margin-left:4px;padding:2px 6px;font-size:0.72rem;cursor:pointer;">Remove</button>` : "") +
        ` <button type="button" onclick="deleteSaleRow(${idx})" style="margin-left:4px;padding:2px 6px;font-size:0.72rem;color:#b91c1c;cursor:pointer;">Delete</button>`
      : "";

    txRows += `<tr>
      <td>${idx + 1}</td>
      <td><strong>${t.client}</strong></td>
      <td>${t.quality} (${qtyText})</td>
      <td>${normalizeMethodLabel(t.channel)}</td>
      <td><code>${t.txId}</code></td>
      <td class="num">${fmt(t.paid)}</td>
      <td class="num">${fmt(t.credit)}</td>
      <td>📎 ${t.proof}${actions}</td>
    </tr>`;
  });
  document.getElementById('allTransactionsBody').innerHTML =
    txRows || `<tr><td colspan="8" style="text-align:center;color:var(--muted);">No customer transactions in current batch.</td></tr>`;

  // 7. Report History Tab
  const histBody = document.getElementById('publishedHistoryBody');
  if (histBody) {
    if (!state.publishedHistory.length) {
      histBody.innerHTML = `<tr><td colspan="8" style="text-align:center;color:var(--muted);">No published reports yet.</td></tr>`;
    } else {
      histBody.innerHTML = state.publishedHistory.map((h, idx) => `
        <tr>
          <td>${h.date}</td>
          <td><strong>${h.product}</strong></td>
          <td>${h.worker}</td>
          <td class="num">${fmt(h.revenueBeforeExpenses || 0)}</td>
          <td class="num">${fmt(h.expTotal || 0)}</td>
          <td class="num"><strong>${fmt(h.revenueAfterExpenses || 0)}</strong></td>
          <td>${h.status}</td>
          <td><button type="button" class="btn" style="padding:5px 10px;font-size:0.78rem;" onclick="viewHistoryReport(${idx})">View</button></td>
        </tr>
      `).join('');
    }
  }
}

function viewHistoryReport(index) {
  const item = state.publishedHistory[index];
  if (!item) return;
  viewingHistoryIndex = index;

  const viewerCard = document.getElementById('historyViewerCard');
  const viewerContainer = document.getElementById('historyViewerContainer');
  const sheet = document.getElementById('officialReport');

  if (viewerCard && viewerContainer && sheet) {
    viewerContainer.appendChild(sheet);
    viewerCard.classList.remove('hidden');
  }
  renderReport(buildReportSnapshot(item));
}

function closeHistoryReportView() {
  viewingHistoryIndex = null;
  const viewerCard = document.getElementById('historyViewerCard');
  const sheet = document.getElementById('officialReport');
  const tabReport = document.getElementById('tabReport');
  if (viewerCard) viewerCard.classList.add('hidden');
  if (sheet && tabReport) tabReport.appendChild(sheet);
  renderAllWorkerTabs();
}

function handleChannelChange() {
  const channel = document.getElementById('cChannel').value;
  const txInput = document.getElementById('cTxId');
  if (channel === "Cash" && !txInput.value.trim()) {
    txInput.value = "Cash";
  }
}

function updateSaleCalcPreview() {
  const hint = document.getElementById('saleCalcHint');
  const label = document.getElementById('qtyInputLabel');
  if (!hint) return;

  const unit = document.getElementById('cUnit').value;
  const rawQty = parseFloat(document.getElementById('cQty').value) || 0;
  const paid = parseFloat(document.getElementById('cPaid').value) || 0;

  if (label) {
    if (unit === 'kg') label.textContent = "Quantity Sold (kg) *";
    else if (unit === 'package') label.textContent = "Quantity Sold (Packages — 25kg each) *";
    else label.textContent = "Quantity Sold (Tons) *";
  }

  const tons = convertQtyToTons(rawQty, unit);
  const kg = Math.round(tons * KG_PER_TON);
  const expected = Math.round(tons * state.assignment.pricePerTon);
  const balance = Math.max(0, expected - paid);

  hint.innerHTML =
    `Converted: <strong>${tons.toFixed(3)} T (${kg.toLocaleString('en-US')} kg)</strong> | ` +
    `Expected Value: <strong>${fmt(expected)} RWF</strong> | ` +
    `Remaining Balance: <strong>${fmt(balance)} RWF</strong>`;
}

function fillRemainingAsCredit() {
  const unit = document.getElementById('cUnit').value;
  const rawQty = parseFloat(document.getElementById('cQty').value) || 0;
  const paid = parseFloat(document.getElementById('cPaid').value) || 0;
  const tons = convertQtyToTons(rawQty, unit);
  const expected = Math.round(tons * state.assignment.pricePerTon);
  const balance = Math.max(0, expected - paid);
  document.getElementById('cCredit').value = balance;
}

async function addSale(e) {
  e.preventDefault();
  if (isReportLocked()) {
    alert("Report already published. Waiting for a new assignment from the manager.");
    return;
  }

  const unit = document.getElementById('cUnit').value;
  const rawQty = parseFloat(document.getElementById('cQty').value) || 0;
  const tonsSoldNow = convertQtyToTons(rawQty, unit);
  const unitLabel = formatQtyUnitLabel(rawQty, unit);

  const alreadySold = state.transactions.reduce((s, t) => s + t.tons, 0);
  const remainingTons = state.assignment.tons - alreadySold;

  if (tonsSoldNow > remainingTons + 0.0001) {
    const proceed = confirm(
      `Quantity (${tonsSoldNow.toFixed(3)} T / ${unitLabel}) exceeds remaining stock (${Math.max(0, remainingTons).toFixed(3)} T). Record anyway?`
    );
    if (!proceed) return;
  }

  const txId = document.getElementById('cTxId').value.trim();
  if (txId.toLowerCase() !== "cash" && txId.toLowerCase() !== "physical cash" && state.transactions.some(t => t.txId === txId)) {
    alert("Duplicate Transaction ID detected (" + txId + ").");
    return;
  }

  const fileInput = document.getElementById('cProof');
  const file = fileInput.files[0];
  const proofUrl = await uploadProofFile(file);
  const proofDisplay = proofUrl
    ? `<a href="${proofUrl}" target="_blank" rel="noopener">View</a>`
    : (file ? file.name : "None");

  const method = normalizeMethodLabel(document.getElementById('cChannel').value);

  const txRecord = {
    id: null,
    client: document.getElementById('cName').value.trim(),
    quality: document.getElementById('cQuality').value.trim(),
    tons: tonsSoldNow,
    unit: unit,
    unitLabel: unitLabel,
    channel: method,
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
    quality: `${txRecord.quality} [${txRecord.unitLabel}]`,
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
  updateSaleCalcPreview();
  saveState(() => {
    renderWorkerBatchHeader();
    renderAllWorkerTabs();
  });
}

async function addExpense(e) {
  e.preventDefault();
  if (isReportLocked()) {
    alert("Report already published. Waiting for a new assignment from the manager.");
    return;
  }

  const fileInput = document.getElementById('eProof');
  const file = fileInput.files[0];
  const proofUrl = await uploadProofFile(file);
  const proofDisplay = proofUrl
    ? `<a href="${proofUrl}" target="_blank" rel="noopener">View</a>`
    : (file ? file.name : "None");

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
  saveState(() => {
    renderWorkerBatchHeader();
    renderAllWorkerTabs();
  });
}

async function publishReport() {
  const snap = buildReportSnapshot({
    id: state.assignmentId || `published-${Date.now()}`,
    date: new Date().toISOString().split('T')[0],
    worker: state.assignment.worker,
    product: state.assignment.product,
    status: 'PUBLISHED',
    assignedTons: Number(state.assignment.tons) || 0,
    pricePerTon: Number(state.assignment.pricePerTon) || 0,
    transactions: state.transactions,
    expenses: state.expenses
  });

  recordPublishedSnapshot(snap);

  if (!state.offline && sb && state.assignmentId) {
    await sb.from('assignments').update({ status: 'PUBLISHED' }).eq('id', state.assignmentId);
  }

  // Clear active dashboard work so the worker waits for the next assignment
  state.transactions = [];
  state.expenses = [];
  state.reportStatus = 'PUBLISHED';
  state.assignmentId = null;

  saveState(() => {
    renderWorkerBatchHeader();
    renderAllWorkerTabs();
    switchWorkerTab('history');
  });

  alert("Report published, saved to Report History, and cleared from active dashboard while waiting for the next assignment.");
}
