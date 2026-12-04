document.addEventListener('DOMContentLoaded', () => {
  if (!requireRole('manager')) return;
  initLang();
  syncManagerInputs();
  renderManagerActions();
  renderReport();
  loadLatestFromCloud(() => {
    syncManagerInputs();
    renderManagerActions();
  });
});

function syncManagerInputs() {
  document.getElementById('mWorker').value = state.assignment.worker;
  document.getElementById('mProduct').value = state.assignment.product;
  document.getElementById('mTons').value = state.assignment.tons;
  document.getElementById('mPrice').value = state.assignment.pricePerTon;
}

function renderManagerActions() {
  const locked = isReportLocked();
  document.getElementById('btnReopenDraft').classList.toggle('hidden', !locked);
  document.getElementById('btnApproveReport').classList.toggle('hidden', state.reportStatus === 'VERIFIED');
}

async function assignTask() {
  const worker = document.getElementById('mWorker').value.trim();
  const product = document.getElementById('mProduct').value.trim();
  const tons = parseFloat(document.getElementById('mTons').value) || 0;
  const pricePerTon = parseFloat(document.getElementById('mPrice').value) || 0;

  state.assignment = { worker, product, tons, pricePerTon };
  state.transactions = [];
  state.expenses = [];
  state.reportStatus = 'DRAFT';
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

  saveState(renderManagerActions);
  alert("Batch assigned successfully to " + state.assignment.worker);
}

async function reopenDraft() {
  state.reportStatus = 'DRAFT';
  if (!state.offline && sb && state.assignmentId) {
    await sb.from('assignments').update({ status: 'DRAFT' }).eq('id', state.assignmentId);
  }
  saveState(renderManagerActions);
  alert("Draft reopened. Worker can now edit or remove proof attachments.");
}

async function approveReport() {
  state.reportStatus = 'VERIFIED';
  if (!state.offline && sb && state.assignmentId) {
    await sb.from('assignments').update({ status: 'VERIFIED' }).eq('id', state.assignmentId);
  }
  saveState(renderManagerActions);
  alert("Report marked as verified by Management.");
}
