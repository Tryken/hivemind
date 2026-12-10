// Settings window logic. Talks to the main process only through window.hivemind (preload).
const form = document.getElementById('form');
const fields = ['serverUrl', 'machineName'];
const stateText = {
  unconfigured: 'Nicht eingerichtet',
  connecting: 'Verbinde …',
  online: 'Verbunden',
  offline: 'Server nicht erreichbar',
  unauthorized: 'Token im Server noch nicht eingetragen',
};

function showState(state) {
  const el = document.getElementById('state');
  el.textContent = stateText[state] ?? state;
  el.dataset.state = state;
}

async function showToken() {
  document.getElementById('token').textContent = await window.hivemind.tokenMasked();
}

document.getElementById('copy').addEventListener('click', async () => {
  await window.hivemind.copyToken();
  document.getElementById('copy').textContent = 'Kopiert';
  setTimeout(() => (document.getElementById('copy').textContent = 'Kopieren'), 2000);
});

document.getElementById('regenerate').addEventListener('click', async () => {
  const ok = confirm('Das alte Token funktioniert danach nicht mehr. Du musst den Rechner in Hivemind neu hinzufügen.');
  if (!ok) return;
  await window.hivemind.regenerateToken();
  await showToken();
});

window.hivemind.onState(showState);

async function init() {
  const s = await window.hivemind.load();
  for (const f of fields) form.elements[f].value = s[f] ?? '';
  form.elements.autostart.checked = s.autostart;
  document.getElementById('version').textContent = 'Version ' + (await window.hivemind.version());
  showState(await window.hivemind.state());
  await showToken();
}

form.addEventListener('submit', async (e) => {
  e.preventDefault();
  const input = Object.fromEntries(fields.map((f) => [f, form.elements[f].value]));
  input.autostart = form.elements.autostart.checked;
  const result = await window.hivemind.save(input);
  for (const el of document.querySelectorAll('.error'))
    el.textContent = result.ok ? '' : (result.errors[el.dataset.for] ?? '');
  document.getElementById('saved').textContent = result.ok ? 'Gespeichert. Verbindung wird aufgebaut.' : '';
});

init();
