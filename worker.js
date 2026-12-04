let activeWorkerTab = 'stock';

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
  const tabs = ['stock', 'revenue', 'selling', 'expenses', 'report', 'history'];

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
  el.textContent = `${state.assignment.product} — ${fmt(state.assignment.pricePerTon)} RWF/T`;
  document.getElementById('btnPublish').classList.toggle('hidden', isReportLocked());
  updateSaleCalcPreview();
}

function renderAllWorkerTabs() {
  renderReport();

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
      <td>${snap.remTons <= 0 ? "Batch Depleted" : "Active Stock"}</td>
    </tr>
  `;

  // 2. Revenue Tab
  document.getElementById('revTargetVal').textContent = fmt(snap.targetSales) + " RWF";
  document.getElementById('revRateInfo').textContent = "Rate: " + fmt(snap.pricePerTon) + " RWF / Ton";
  document.getElementById('revCollectedVal').textContent = fmt(snap.fundsCollected) + " RWF";
  document.getElementById('revCashDigitalInfo').textContent =
    `Cash: ${fmt(snap.cashTotal)} | MoMo: ${fmt(snap.momoTotal)} | I&M Bank: ${fmt(snap.bankTotal)}`;
  document.getElementById('revCreditVal').textContent = fmt(snap.creditTotal) + " RWF";
  document.getElementById('revRealizationVal').textContent = snap.pct + "%";
  document.getElementById('revVarianceInfo').textContent = "Variance: " + fmt(snap.variance) + " RWF";

  document.getElementById('revenueBreakdownBody').innerHTML = `
    <tr><td>Cash Received at Hand</td><td class="num">${fmt(snap.cashTotal)}</td><td class="num">${share(snap.cashTotal)}</td><td>Physical cash collected</td></tr>
    <tr><td>MTN MoMo Received</td><td class="num">${fmt(snap.momoTotal)}</td><td class="num">${share(snap.momoTotal)}</td><td>MTN MoMo payments</td></tr>
    <tr><td>I&M Bank Received</td><td class="num">${fmt(snap.bankTotal)}</td><td class="num">${share(snap.bankTotal)}</td><td>I&M Bank payments</td></tr>
    ${snap.otherDigitalTotal ? `<tr><td>Agent / Other Digital</td><td class="num">${fmt(snap.otherDigitalTotal)}</td><td class="num">${share(snap.otherDigitalTotal)}</td><td>Agent / other payments</td></tr>` : ''}
    <tr><td>Open Customer Credit</td><td class="num">${fmt(snap.creditTotal)}</td><td class="num">${share(snap.creditTotal)}</td><td>Unpaid credit balance</td></tr>
    <tr><td>Daily Operating Expenses</td><td class="num">${fmt(snap.expTotal)}</td><td class="num">${share(snap.expTotal)}</td><td>Expenses deducted in reconciliation</td></tr>
    <tr class="total-row"><td>Total Accounted Value</td><td class="num">${fmt(snap.totalAccounted)}</td><td class="num">${snap.pct}%</td><td>Paid + Credit + Expenses</td></tr>
  `;

  // 3. Selling Tab Log
  const canEditDraft = !isReportLocked();
  let sellRows = "";
  state.transactions.forEach((t, idx) => {
    const qtyText = t.unitLabel ? `${t.unitLabel} (${Number(t.tons).toFixed(3)} T)` : `${t.tons} T`;
    const actions = canEditDraft
      ? ` <button type="button" onclick="replaceSaleProof(${idx})" style="margin-left:4px;padding:2px 6px;font-size:0.72rem;cursor:pointer;">Replace</button>` +
        (t.proofUrl ? ` <button type="button" onclick="deleteSaleProof(${idx})" style="margin-left:4px;padding:2px 6px;font-size:0.72rem;cursor:pointer;">Remove</button>` : "") +
        ` <button type="button" onclick="deleteSaleRow(${idx})" style="margin-left:4px;padding:2px 6px;font-size:0.72rem;color:#b91c1c;cursor:pointer;">Delete</button>`
      : "";

    sellRows += `<tr>
      <td>${idx + 1}</td>
      <td><strong>${t.client}</strong></td>
      <td>${t.quality} — ${qtyText}</td>
      <td>${t.channel}</td>
      <td><code>${t.txId}</code></td>
      <td class="num">${fmt(t.paid)}</td>
      <td class="num">${fmt(t.credit)}</td>
      <td>📎 ${t.proof}${actions}</td>
    </tr>`;
  });
  document.getElementById('sellingLogBody').innerHTML =
    sellRows || `<tr><td colspan="8" style="text-align:center;color:var(--muted);">No customer sales logged yet in this batch.</td></tr>`;

  // 4. Expenses Tab Log
  document.getElementById('expensesTotalLabel').textContent = fmt(snap.expTotal) + " RWF";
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
    expRows || `<tr><td colspan="5" style="text-align:center;color:var(--muted);">No daily operating expenses logged yet.</td></tr>`;

  // 6. Published History Tab
  const histBody = document.getElementById('publishedHistoryBody');
  if (histBody) {
    if (!state.publishedHistory.length) {
      histBody.innerHTML = `<tr><td colspan="7" style="text-align:center;color:var(--muted);">No published reports yet. Publish a report to archive it here.</td></tr>`;
    } else {
      histBody.innerHTML = state.publishedHistory.map(h => `
        <tr>
          <td>${h.date}</td>
          <td><strong>${h.product}</strong></td>
          <td>${h.worker}</td>
          <td class="num">${Number(h.tonsSold || 0).toFixed(2)} T</td>
          <td class="num">${fmt(h.fundsCollected || 0)} RWF</td>
          <td class="num">${fmt(h.expTotal || 0)} RWF</td>
          <td><strong>${h.status}</strong></td>
        </tr>
      `).join('');
    }
  }
}

function handleChannelChange() {
  const channel = document.getElementById('cChannel').value;
  const txInput = document.getElementById('cTxId');
  if (channel === "Cash at Hand" && !txInput.value.trim()) {
    txInput.value = "Physical Cash";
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
    `Converted Quantity: <strong>${tons.toFixed(3)} T (${kg.toLocaleString('en-US')} kg)</strong> | ` +
    `Expected Sale Value: <strong>${fmt(expected)} RWF</strong> | ` +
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
    alert("Report is already published/verified. Ask the manager to reopen draft status first.");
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
      `⚠️ Quantity (${tonsSoldNow.toFixed(3)} T / ${unitLabel}) exceeds remaining batch stock (${Math.max(0, remainingTons).toFixed(3)} T). Record anyway?`
    );
    if (!proceed) return;
  }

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
    tons: tonsSoldNow,
    unit: unit,
    unitLabel: unitLabel,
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
    alert("Report is already published/verified. Ask the manager to reopen draft status first.");
    return;
  }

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
  saveState(() => {
    renderWorkerBatchHeader();
    renderAllWorkerTabs();
  });
}

async function publishReport() {
  state.reportStatus = 'PUBLISHED';
  if (!state.offline && sb && state.assignmentId) {
    await sb.from('assignments').update({ status: 'PUBLISHED' }).eq('id', state.assignmentId);
  }
  recordPublishedSnapshot(buildReportSnapshot());
  saveState(() => {
    renderWorkerBatchHeader();
    renderAllWorkerTabs();
  });
  alert(state.offline
    ? "Saved in Offline Queue & Published History! Report will auto-send to Manager as soon as internet reconnects."
    : "✅ Report Published, Saved to History & Sent Automatically to IHIRWE Management!");
}
