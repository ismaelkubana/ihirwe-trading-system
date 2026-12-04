document.addEventListener('DOMContentLoaded', () => {
  if (!requireRole('worker')) return;
  initLang();
  renderWorkerBatchHeader();
  renderReport();
  loadLatestFromCloud(renderWorkerBatchHeader);
});

function renderWorkerBatchHeader() {
  const el = document.getElementById('workerBatchSummary');
  if (!el) return;
  el.textContent = `${state.assignment.product} — ${fmt(state.assignment.pricePerTon)} RWF/T`;
  document.getElementById('btnPublish').classList.toggle('hidden', isReportLocked());
  updateSaleCalcPreview();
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
  if (!hint) return;
  const tons = parseFloat(document.getElementById('cTons').value) || 0;
  const paid = parseFloat(document.getElementById('cPaid').value) || 0;
  const expected = Math.round(tons * state.assignment.pricePerTon);
  const balance = Math.max(0, expected - paid);
  hint.innerHTML = `Expected Sale Value: <strong>${fmt(expected)} RWF</strong> | Remaining Balance: <strong>${fmt(balance)} RWF</strong>`;
}

function fillRemainingAsCredit() {
  const tons = parseFloat(document.getElementById('cTons').value) || 0;
  const paid = parseFloat(document.getElementById('cPaid').value) || 0;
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

  const tonsSoldNow = parseFloat(document.getElementById('cTons').value) || 0;
  const alreadySold = state.transactions.reduce((s, t) => s + t.tons, 0);
  const remainingTons = state.assignment.tons - alreadySold;

  if (tonsSoldNow > remainingTons + 0.0001) {
    const proceed = confirm(
      `⚠️ Quantity (${tonsSoldNow.toFixed(3)} T) exceeds remaining batch stock (${Math.max(0, remainingTons).toFixed(3)} T). Record anyway?`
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
  updateSaleCalcPreview();
  saveState(renderWorkerBatchHeader);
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
  saveState(renderWorkerBatchHeader);
}

async function publishReport() {
  state.reportStatus = 'PUBLISHED';
  if (!state.offline && sb && state.assignmentId) {
    await sb.from('assignments').update({ status: 'PUBLISHED' }).eq('id', state.assignmentId);
  }
  saveState(renderWorkerBatchHeader);
  alert(state.offline
    ? "Saved in Offline Queue! Report will auto-send to Manager as soon as internet reconnects."
    : "✅ Report Published & Sent Automatically to IHIRWE Management!");
}
