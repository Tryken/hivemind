// Log window logic (HIVE-233). Texts only via textContent, no innerHTML.
const errorsOnly = document.getElementById('log-errors');
const search = document.getElementById('log-search');
const wrap = document.getElementById('log-wrap');
const list = document.getElementById('log-list');
const empty = document.getElementById('log-empty');
let entries = [];

function levelOf(first) {
  const m = / (ERROR|WARN|INFO|DEBUG) /.exec(first.slice(0, 40));
  return m ? m[1] : '';
}

function visible() {
  const q = search.value.trim().toLowerCase();
  return q ? entries.filter((e) => e.toLowerCase().includes(q)) : entries;
}

function render() {
  const shown = visible();
  empty.hidden = shown.length > 0;
  list.replaceChildren(
    ...shown.map((text) => {
      const [first, ...rest] = text.split('\n');
      const level = levelOf(first);
      if (!rest.length) {
        const div = document.createElement('div');
        div.className = 'log-entry';
        div.dataset.level = level;
        const line = document.createElement('div');
        line.className = 'log-line';
        line.textContent = first;
        div.append(line);
        return div;
      }
      // multi-line entry (stack trace): collapsed, opens on click
      const d = document.createElement('details');
      d.className = 'log-entry';
      d.dataset.level = level;
      const s = document.createElement('summary');
      s.textContent = first;
      const pre = document.createElement('pre');
      pre.textContent = rest.join('\n');
      d.append(s, pre);
      return d;
    }),
  );
}

async function refresh() {
  entries = await window.hivemind.viewLog(errorsOnly.checked);
  render();
}

errorsOnly.addEventListener('change', refresh);
search.addEventListener('input', render);
wrap.addEventListener('change', () => list.classList.toggle('wrap', wrap.checked));
document.getElementById('log-refresh').addEventListener('click', refresh);
document.getElementById('log-copy').addEventListener('click', () => window.hivemind.copyLogText(visible().join('\n')));
refresh();
