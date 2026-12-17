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

// Area navigation (HIVE-198). Ids match src/areas.ts.
const areaIds = ['status', 'agenten', 'werkzeuge', 'protokoll', 'einstellungen'];
function showArea() {
  const id = areaIds.includes(location.hash.slice(1)) ? location.hash.slice(1) : 'status';
  for (const a of document.querySelectorAll('[data-area]')) a.hidden = a.dataset.area !== id;
  for (const n of document.querySelectorAll('[data-nav]')) {
    if (n.dataset.nav === id) n.setAttribute('aria-current', 'page');
    else n.removeAttribute('aria-current');
  }
}
window.addEventListener('hashchange', showArea);
showArea();

// Theme: system preference first, toggle in Einstellungen.
function setTheme(theme) {
  document.documentElement.dataset.theme = theme;
  const btn = document.getElementById('theme-toggle');
  btn.textContent = theme === 'dark' ? 'Dunkel' : 'Hell';
  btn.setAttribute('aria-pressed', String(theme === 'dark'));
}
setTheme(window.matchMedia('(prefers-color-scheme: light)').matches ? 'light' : 'dark');
document
  .getElementById('theme-toggle')
  .addEventListener('click', () => setTheme(document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark'));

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

function showConnection(i) {
  document.getElementById('reason').textContent = i.reasonText ?? '';
  document.getElementById('last-connected').textContent = i.lastConnectedText;
  document.getElementById('reconnect').hidden = i.state === 'online' || i.state === 'unconfigured';
}
document.getElementById('reconnect').addEventListener('click', () => window.hivemind.reconnect());
window.hivemind.onConnection(showConnection);
window.hivemind.connectionInfo().then(showConnection);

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
document.getElementById('open-log').addEventListener('click', () => window.hivemind.openLog(false));
document.getElementById('open-log-dir').addEventListener('click', () => window.hivemind.openLog(true));

// Log view (HIVE-203): last lines only, optional errors-only filter.
const logErrors = document.getElementById('log-errors');
async function refreshLog() {
  const lines = await window.hivemind.viewLog(logErrors.checked);
  document.getElementById('log-view').textContent = lines.join('\n');
  document.getElementById('log-empty').hidden = lines.length > 0;
}
logErrors.addEventListener('change', refreshLog);
document.getElementById('log-refresh').addEventListener('click', refreshLog);
document.getElementById('log-copy').addEventListener('click', () => window.hivemind.copyLog(logErrors.checked));
refreshLog();

// Prerequisites section (HIVE-27). Built with textContent only, no innerHTML.
const prereqBox = document.getElementById('prereq');
const recheck = document.getElementById('recheck');

function el(tag, className, text) {
  const e = document.createElement(tag);
  if (className) e.className = className;
  if (text !== undefined) e.textContent = text;
  return e;
}

function prereqItem(r) {
  const item = el('div', 'prereq-item');
  item.dataset.status = r.status;
  const head = el('div', 'row');
  head.append(el('strong', 'prereq-name', r.detail ? r.label + ': ' + r.detail : r.label));
  const status = r.status === 'ok' ? (r.version ?? 'Gefunden') : r.status === 'missing' ? 'Fehlt' : 'Prüfung fehlgeschlagen';
  head.append(el('span', 'prereq-status', status));
  item.append(head);
  if (r.status !== 'ok' && r.hint) item.append(el('p', 'muted', r.hint));
  if (r.status === 'missing' && r.version) item.append(el('p', 'muted', 'Gefundene Version: ' + r.version));
  if (r.installCommand) {
    const row = el('div', 'row');
    row.append(el('code', '', r.installCommand));
    const copy = el('button', 'secondary', 'Kopieren');
    copy.type = 'button';
    copy.addEventListener('click', async () => {
      await window.hivemind.copyText(r.installCommand);
      copy.textContent = 'Kopiert';
      setTimeout(() => (copy.textContent = 'Kopieren'), 2000);
    });
    row.append(copy);
    item.append(row);
  }
  return item;
}

function showPrereqSkeleton() {
  prereqBox.replaceChildren(...[0, 1, 2, 3, 4].map(() => el('div', 'skeleton')));
}

async function loadPrereqs() {
  recheck.disabled = true;
  prereqBox.setAttribute('aria-busy', 'true');
  showPrereqSkeleton();
  let results = null;
  try {
    results = await window.hivemind.checkPrerequisites();
  } catch {
    results = null;
  }
  prereqBox.setAttribute('aria-busy', 'false');
  recheck.disabled = false;
  if (!results) {
    prereqBox.replaceChildren(el('p', 'error', 'Die Prüfung ist fehlgeschlagen. Klicke auf „Erneut prüfen“.'));
    return;
  }
  const nodes = results.map(prereqItem);
  if (!results.some((r) => r.id === 'repo-path')) {
    nodes.push(el('p', 'muted', 'Noch keine Projekte bekannt. Der Repo-Pfad wird geprüft, sobald ein Lauf auf diesem Rechner startet.'));
  }
  prereqBox.replaceChildren(...nodes);
}

recheck.addEventListener('click', loadPrereqs);

async function init() {
  void loadPrereqs();
  const s = await window.hivemind.load();
  for (const f of fields) form.elements[f].value = s[f] ?? '';
  form.elements.autostart.checked = s.autostart;
  form.elements.autoUpdate.checked = Boolean(s.autoUpdate);
  form.elements.logToServer.checked = Boolean(s.logToServer);
  form.elements.notifyQuestions.checked = s.notifyQuestions !== false;
  form.elements.notifyDisconnect.checked = s.notifyDisconnect !== false;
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
  input.logToServer = form.elements.logToServer.checked;
  input.notifyQuestions = form.elements.notifyQuestions.checked;
  input.notifyDisconnect = form.elements.notifyDisconnect.checked;
  const result = await window.hivemind.save(input);
  for (const el of document.querySelectorAll('.error'))
    el.textContent = result.ok ? '' : (result.errors[el.dataset.for] ?? '');
  document.getElementById('saved').textContent = result.ok ? 'Gespeichert. Verbindung wird aufgebaut.' : '';
});

// Running agents (HIVE-200): polled every 2 s while the area is visible; texts via textContent only.
async function refreshAgents() {
  if (document.querySelector('[data-area="agenten"]').hidden) return;
  const rows = await window.hivemind.agents().catch(() => []);
  const list = document.getElementById('agents-list');
  document.getElementById('agents-empty').hidden = rows.length > 0;
  list.replaceChildren(
    ...rows.map((r) => {
      const li = document.createElement('li');
      li.className = 'agent-row';
      const info = document.createElement('div');
      info.className = 'agent-info';
      const head = document.createElement('strong');
      head.textContent = `${r.ticket} · ${r.role}`;
      const step = document.createElement('span');
      step.className = 'muted';
      step.textContent = `${r.step} · ${r.duration}`;
      info.append(head, step);
      const open = document.createElement('button');
      open.type = 'button';
      open.className = 'secondary';
      open.textContent = 'Ticket öffnen';
      open.disabled = !r.url;
      open.addEventListener('click', () => window.hivemind.openTicket(r.ticket));
      const stop = document.createElement('button');
      stop.type = 'button';
      stop.className = 'secondary';
      stop.textContent = 'Stoppen';
      stop.addEventListener('click', async () => {
        stop.disabled = true;
        await window.hivemind.stopAgent(r.runId);
        refreshAgents();
      });
      li.append(info, open, stop);
      return li;
    }),
  );
}
setInterval(refreshAgents, 2000);
window.addEventListener('hashchange', refreshAgents);
refreshAgents();

init();
