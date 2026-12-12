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

// Same texts as src/update.ts updateLabel (the window has no bundler).
function updateText(s) {
  switch (s.phase) {
    case 'checking':
      return 'Suche nach Updates …';
    case 'none':
      return 'Du hast die neueste Version.';
    case 'downloading':
      return 'Version ' + s.version + ' wird geladen … ' + Math.round(s.percent) + ' %';
    case 'ready':
      return 'Version ' + s.version + ' ist bereit.';
    case 'pending':
      return 'Update wird noch gebaut.';
    case 'error':
      return 'Update fehlgeschlagen: ' + s.message;
    case 'dev':
      return 'Updates gibt es nur in der installierten App.';
    default:
      return '';
  }
}

function showUpdate(s) {
  document.getElementById('update-text').textContent = updateText(s);
  document.getElementById('install').hidden = s.phase !== 'ready';
  document.getElementById('check').disabled = s.phase === 'checking' || s.phase === 'downloading';
}

document.getElementById('check').addEventListener('click', () => window.hivemind.checkUpdate());
document.getElementById('install').addEventListener('click', () => window.hivemind.installUpdate());
window.hivemind.onUpdate(showUpdate);

async function init() {
  const s = await window.hivemind.load();
  for (const f of fields) form.elements[f].value = s[f] ?? '';
  form.elements.autostart.checked = s.autostart;
  form.elements.autoUpdate.checked = Boolean(s.autoUpdate);
  const version = await window.hivemind.version();
  document.getElementById('version').textContent = '';
  document.getElementById('app-version').textContent = version;
  showUpdate(await window.hivemind.updateState());
  showState(await window.hivemind.state());
  await showToken();
}

form.addEventListener('submit', async (e) => {
  e.preventDefault();
  const input = Object.fromEntries(fields.map((f) => [f, form.elements[f].value]));
  input.autostart = form.elements.autostart.checked;
  input.autoUpdate = form.elements.autoUpdate.checked;
  const result = await window.hivemind.save(input);
  for (const el of document.querySelectorAll('.error'))
    el.textContent = result.ok ? '' : (result.errors[el.dataset.for] ?? '');
  document.getElementById('saved').textContent = result.ok ? 'Gespeichert. Verbindung wird aufgebaut.' : '';
});

init();
