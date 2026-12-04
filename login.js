document.addEventListener('DOMContentLoaded', () => {
  initLang();
  if (state.role === 'manager') {
    window.location.replace('./manager.html');
  } else if (state.role === 'worker') {
    window.location.replace('./worker.html');
  }
});

function handleLogin(e) {
  e.preventDefault();
  const role = document.getElementById('loginRole').value;
  const pin = document.getElementById('loginPin').value.trim();

  if (pin !== PORTAL_PINS[role]) {
    alert("Invalid PIN for the selected portal.");
    return;
  }

  state.role = role;
  localStorage.setItem('ihirwe_state', JSON.stringify(state));
  window.location.href = role === 'manager' ? './manager.html' : './worker.html';
}
