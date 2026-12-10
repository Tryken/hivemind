// Settings window logic. Talks to the main process only through window.hivemind (preload).
const form = document.getElementById('form');
const fields = ['serverUrl', 'machineToken', 'machineName'];

async function init() {
  const s = await window.hivemind.load();
  for (const f of fields) form.elements[f].value = s[f] ?? '';
  form.elements.autostart.checked = s.autostart;
  document.getElementById('version').textContent = 'Version ' + (await window.hivemind.version());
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
