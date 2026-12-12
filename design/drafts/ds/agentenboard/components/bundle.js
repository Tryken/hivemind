/* @ds-bundle: {"format":4,"namespace":"AgentenBoard","components":[{"name":"Icon"},{"name":"Button"},{"name":"IconButton"},{"name":"Kbd"},{"name":"Input"},{"name":"Textarea"},{"name":"Select"},{"name":"Checkbox"},{"name":"RadioGroup"},{"name":"Switch"},{"name":"Badge"},{"name":"AgentStatus"},{"name":"StoryPoints"},{"name":"AgentAvatar"},{"name":"TicketCard"},{"name":"BoardColumn"},{"name":"Tabs"},{"name":"SidePanel"},{"name":"CommentItem"},{"name":"Attachment"},{"name":"TokenMeter"},{"name":"AgentRunLog"},{"name":"QuestionForm"},{"name":"ChatMessage"},{"name":"ChatComposer"},{"name":"Skeleton"},{"name":"Toast"},{"name":"NotificationItem"},{"name":"CommandPalette"},{"name":"EmptyState"},{"name":"ThemeToggle"}]} */
(function () {
  var R = window.React, h = R.createElement, useState = R.useState, useRef = R.useRef, useEffect = R.useEffect, useLayoutEffect = R.useLayoutEffect;
  function cx() { return Array.prototype.filter.call(arguments, Boolean).join(' '); }
  function omit(o, keys) { var r = {}; for (var k in o) if (keys.indexOf(k) < 0) r[k] = o[k]; return r; }
  function fmt(n) { return n >= 1000 ? (n / 1000).toFixed(n >= 100000 ? 0 : 1).replace('.', ',') + 'k' : String(n); }

  var P = {
    check: 'M20 6 9 17l-5-5',
    x: 'M18 6 6 18M6 6l12 12',
    plus: 'M12 5v14M5 12h14',
    search: 'M11 18a7 7 0 1 0 0-14 7 7 0 0 0 0 14zM20 20l-3.5-3.5',
    bell: 'M6 8a6 6 0 0 1 12 0c0 7 3 9 3 9H3s3-2 3-9M10.3 21a1.94 1.94 0 0 0 3.4 0',
    branch: 'M6 3v12M18 9a3 3 0 1 0 0-6 3 3 0 0 0 0 6zM6 21a3 3 0 1 0 0-6 3 3 0 0 0 0 6zM18 9a9 9 0 0 1-9 9',
    clip: 'M21 12.5 12.6 21a5 5 0 0 1-7.1-7.1l8.5-8.5a3.3 3.3 0 0 1 4.7 4.7l-8.5 8.5a1.7 1.7 0 0 1-2.4-2.4l7.8-7.8',
    message: 'M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z',
    help: 'M12 22a10 10 0 1 0 0-20 10 10 0 0 0 0 20zM9.1 9a3 3 0 0 1 5.8 1c0 2-3 3-3 3M12 17h.01',
    chevron: 'm6 9 6 6 6-6',
    pause: 'M8 5v14M16 5v14',
    play: 'M7 4l13 8-13 8z',
    file: 'M14 3H6a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V9zM14 3v6h6',
    image: 'M5 3h14a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2zM8.5 10a1.5 1.5 0 1 0 0-3 1.5 1.5 0 0 0 0 3zM21 15l-5-5L5 21',
    alert: 'M12 9v4M12 17h.01M10.3 3.9 1.8 18a2 2 0 0 0 1.7 3h17a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0z',
    send: 'M22 2 11 13M22 2l-7 20-4-9-9-4z',
    clock: 'M12 22a10 10 0 1 0 0-20 10 10 0 0 0 0 20zM12 6v6l4 2',
    board: 'M5 3h14a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2zM9 3v18M15 3v18',
    coins: 'M12 7c4.4 0 8-1.3 8-3s-3.6-3-8-3-8 1.3-8 3 3.6 3 8 3zM4 4v6c0 1.7 3.6 3 8 3s8-1.3 8-3V4M4 10v6c0 1.7 3.6 3 8 3s8-1.3 8-3v-6',
    folder: 'M3 6a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z',
    settings: 'M12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6zM19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-2.9 1.2V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-2.9-1.2l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0-1.2-2.9H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.2-2.9l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 2.9-1.2V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 2.9 1.2l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0 1.2 2.9h.1a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.6 1z',
    arrow: 'M5 12h14M13 6l6 6-6 6',
    sun: 'M12 16a4 4 0 1 0 0-8 4 4 0 0 0 0 8zM12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4',
    moon: 'M12 3a6 6 0 0 0 9 9 9 9 0 1 1-9-9z',
    monitor: 'M4 4h16a1 1 0 0 1 1 1v10a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V5a1 1 0 0 1 1-1zM8 20h8M12 16v4'
  };

  function Icon(p) {
    var s = p.size || 16;
    return h('svg', { className: cx('ab-icon', p.className), width: s, height: s, viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', strokeWidth: 1.75, strokeLinecap: 'round', strokeLinejoin: 'round', 'aria-hidden': true }, h('path', { d: P[p.name] || '' }));
  }

  function Button(p) {
    var rest = omit(p, ['variant', 'size', 'icon', 'loading', 'children', 'className']);
    return h('button', Object.assign({ type: 'button' }, rest, {
      className: cx('ab-btn', 'ab-btn-' + (p.variant || 'secondary'), 'ab-btn-' + (p.size || 'md'), p.loading && 'is-loading', p.className),
      disabled: p.disabled || p.loading
    }), p.loading ? h('span', { className: 'ab-spinner', 'aria-hidden': true }) : (p.icon ? h(Icon, { name: p.icon }) : null), p.children != null ? h('span', null, p.children) : null);
  }

  function IconButton(p) {
    return h('button', { type: p.type || 'button', 'aria-label': p.label, title: p.label, onClick: p.onClick, disabled: p.disabled, className: cx('ab-iconbtn', 'ab-iconbtn-' + (p.variant || 'ghost'), p.active && 'is-active') },
      h(Icon, { name: p.icon }), p.badge ? h('span', { className: 'ab-iconbtn-badge' }, p.badge) : null);
  }

  function Kbd(p) { return h('kbd', { className: 'ab-kbd' }, p.children); }

  function Field(p, control) {
    return h('label', { className: cx('ab-field', p.error && 'has-error') },
      p.label ? h('span', { className: 'ab-field-label' }, p.label) : null,
      control,
      p.error ? h('span', { className: 'ab-field-error' }, h(Icon, { name: 'alert', size: 14 }), p.error)
        : (p.hint ? h('span', { className: 'ab-field-hint' }, p.hint) : null));
  }
  function Input(p) {
    return Field(p, h('span', { className: cx('ab-input-wrap', p.icon && 'has-icon') }, p.icon ? h(Icon, { name: p.icon }) : null,
      h('input', Object.assign({ className: 'ab-input', 'aria-invalid': !!p.error }, omit(p, ['label', 'hint', 'error', 'icon'])))));
  }
  function Textarea(p) {
    return Field(p, h('textarea', Object.assign({ className: 'ab-input ab-textarea', 'aria-invalid': !!p.error }, omit(p, ['label', 'hint', 'error']))));
  }
  function Select(p) {
    return Field(p, h('span', { className: 'ab-select-wrap' },
      h('select', Object.assign({ className: 'ab-input ab-select' }, omit(p, ['label', 'hint', 'error', 'options'])),
        (p.options || []).map(function (o) { var v = o.value != null ? o.value : o; return h('option', { key: v, value: v }, o.label || o); })),
      h(Icon, { name: 'chevron' })));
  }

  function Checkbox(p) {
    return h('label', { className: cx('ab-check', p.disabled && 'is-disabled') },
      h('input', { type: 'checkbox', checked: p.checked, defaultChecked: p.defaultChecked, onChange: p.onChange, disabled: p.disabled }),
      h('span', { className: 'ab-check-box', 'aria-hidden': true }, h('svg', { viewBox: '0 0 24 24' }, h('path', { d: P.check }))),
      h('span', { className: 'ab-check-label' }, p.label, p.description ? h('span', { className: 'ab-check-desc' }, p.description) : null));
  }

  function RadioGroup(p) {
    return h('div', { role: 'radiogroup', className: 'ab-radio-group' }, (p.options || []).map(function (o) {
      var sel = p.value === o.value;
      return h('label', { key: o.value, className: cx('ab-radio', sel && 'is-selected') },
        h('input', { type: 'radio', name: p.name, value: o.value, checked: sel, onChange: function () { p.onChange && p.onChange(o.value); } }),
        h('span', { className: 'ab-radio-dot', 'aria-hidden': true }),
        h('span', { className: 'ab-check-label' },
          h('span', { className: 'ab-radio-title' }, o.label, o.recommended ? h(Badge, { tone: 'accent', size: 'sm' }, 'Empfohlen') : null),
          o.description ? h('span', { className: 'ab-check-desc' }, o.description) : null));
    }));
  }

  function Switch(p) {
    return h('label', { className: 'ab-switch' },
      h('input', { type: 'checkbox', role: 'switch', checked: p.checked, defaultChecked: p.defaultChecked, onChange: p.onChange }),
      h('span', { className: 'ab-switch-track', 'aria-hidden': true }, h('span', { className: 'ab-switch-thumb' })),
      p.label ? h('span', { className: 'ab-check-label' }, p.label) : null);
  }

  function Badge(p) {
    return h('span', { className: cx('ab-badge', 'ab-badge-' + (p.tone || 'neutral'), p.size === 'sm' && 'ab-badge-sm') },
      p.icon ? h(Icon, { name: p.icon, size: 12 }) : null, p.children);
  }

  var STATUS = { working: 'Arbeitet', waiting: 'Rückfrage', idle: 'In Warteschlange', paused: 'Pausiert', error: 'Fehler', done: 'Fertig' };
  function AgentStatus(p) {
    var s = p.state || 'idle';
    return h('span', { className: cx('ab-status', 'ab-status-' + s) }, h('span', { className: 'ab-status-dot', 'aria-hidden': true }), h('span', null, p.label || STATUS[s]));
  }

  function StoryPoints(p) { return h('span', { className: 'ab-points', title: p.value + ' Storypoints' }, p.value); }

  var ROLE = { orchestrator: ['O', 'Orchestrator'], consultant: ['C', 'Consultant'], developer: ['E', 'Entwickler'], human: ['SC', 'Du'] };
  function AgentAvatar(p) {
    var r = ROLE[p.role] || ROLE.human;
    return h('span', { className: cx('ab-avatar', 'ab-avatar-' + (p.role || 'human'), p.size && 'ab-avatar-' + p.size), title: p.name || r[1] }, p.initials || r[0]);
  }

  function TicketCard(p) {
    return h('article', { className: cx('ab-card', p.state === 'waiting' && 'is-waiting', p.dragging && 'is-dragging', p.selected && 'is-selected'), tabIndex: 0, onClick: p.onClick, onMouseEnter: p.onMouseEnter },
      h('div', { className: 'ab-card-top' }, h('span', { className: 'ab-card-id' }, p.id), p.points != null ? h(StoryPoints, { value: p.points }) : null),
      h('div', { className: 'ab-card-title' }, p.title),
      p.question ? h('div', { className: 'ab-card-question' }, h(Icon, { name: 'help', size: 14 }), h('span', null, p.question)) : null,
      h('div', { className: 'ab-card-foot' },
        h('div', { className: 'ab-card-meta' }, p.agent ? h(AgentAvatar, { role: p.agent, size: 'sm' }) : null, p.state ? h(AgentStatus, { state: p.state }) : null),
        h('div', { className: 'ab-card-counts' },
          p.comments ? h('span', null, h(Icon, { name: 'message', size: 13 }), p.comments) : null,
          p.attachments ? h('span', null, h(Icon, { name: 'clip', size: 13 }), p.attachments) : null)));
  }

  function BoardColumn(p) {
    return h('section', { className: cx('ab-col', p.over && 'is-over') },
      h('header', { className: 'ab-col-head' }, h('span', { className: 'ab-col-title' }, p.title), h('span', { className: 'ab-col-count' }, p.count),
        h('span', { className: 'ab-spacer' }), h(IconButton, { icon: 'plus', label: 'Ticket anlegen' })),
      h('div', { className: 'ab-col-body' }, p.children));
  }

  function Tabs(p) {
    var ref = useRef(null), st = useState({ left: 0, width: 0 }), ind = st[0], set = st[1];
    useLayoutEffect(function () {
      var el = ref.current && ref.current.querySelector('[aria-selected="true"]');
      if (el) set({ left: el.offsetLeft, width: el.offsetWidth });
    }, [p.value]);
    return h('div', { className: 'ab-tabs', role: 'tablist', ref: ref },
      p.items.map(function (it) {
        var v = it.value || it;
        return h('button', { key: v, type: 'button', role: 'tab', 'aria-selected': v === p.value, className: 'ab-tab', onClick: function () { p.onChange && p.onChange(v); } },
          it.label || it, it.count != null ? h('span', { className: 'ab-tab-count' }, it.count) : null);
      }),
      h('span', { className: 'ab-tabs-ind', style: { transform: 'translateX(' + ind.left + 'px)', width: ind.width } }));
  }

  function SidePanel(p) {
    return h('aside', { className: 'ab-panel', role: 'dialog', 'aria-label': p.title },
      h('header', { className: 'ab-panel-head' }, h('span', { className: 'ab-panel-id' }, p.id), h('span', { className: 'ab-spacer' }), p.actions,
        h(IconButton, { icon: 'x', label: 'Schließen', onClick: p.onClose })),
      h('div', { className: 'ab-panel-body' }, p.title ? h('h2', { className: 'ab-panel-title' }, p.title) : null, p.children));
  }

  function CommentItem(p) {
    return h('div', { className: 'ab-comment' }, h(AgentAvatar, { role: p.role, initials: p.initials, size: 'sm' }),
      h('div', { className: 'ab-comment-main' },
        h('div', { className: 'ab-comment-head' }, h('span', { className: 'ab-comment-author' }, p.author), h('span', { className: 'ab-comment-time' }, p.time)),
        h('div', { className: 'ab-md' }, p.children)));
  }

  function Attachment(p) {
    return h('a', { className: 'ab-attach', href: p.href || '#', onClick: p.onClick },
      h('span', { className: 'ab-attach-thumb' }, p.src ? h('img', { src: p.src, alt: '' }) : h(Icon, { name: p.kind === 'image' ? 'image' : 'file', size: 20 })),
      h('span', { className: 'ab-attach-meta' }, h('span', { className: 'ab-attach-name' }, p.name), h('span', { className: 'ab-attach-size' }, p.size)));
  }

  function TokenMeter(p) {
    var pct = p.limit ? Math.min(100, Math.round(p.used / p.limit * 100)) : 0;
    var tone = pct >= 95 ? 'is-error' : pct >= 80 ? 'is-wait' : '';
    return h('div', { className: 'ab-meter' },
      h('div', { className: 'ab-meter-head' }, h('span', { className: 'ab-meter-label' }, h(Icon, { name: 'coins', size: 14 }), p.label || 'Tokens'),
        h('span', { className: 'ab-meter-val' }, fmt(p.used), p.limit ? ' / ' + fmt(p.limit) : '')),
      p.limit ? h('div', { className: 'ab-meter-track', role: 'meter', 'aria-valuenow': pct, 'aria-valuemin': 0, 'aria-valuemax': 100 }, h('div', { className: cx('ab-meter-fill', tone), style: { width: pct + '%' } })) : null,
      p.note ? h('div', { className: 'ab-meter-note' }, p.note) : null);
  }

  function AgentRunLog(p) {
    return h('ol', { className: 'ab-log' }, (p.steps || []).map(function (s, i) {
      return h('li', { key: i, className: cx('ab-log-step', 'is-' + (s.state || 'pending')) },
        h('span', { className: 'ab-log-mark', 'aria-hidden': true }, s.state === 'done' ? h(Icon, { name: 'check', size: 12 }) : null),
        h('span', { className: 'ab-log-text' }, s.text), s.time ? h('span', { className: 'ab-log-time' }, s.time) : null);
    }));
  }

  function QuestionForm(p) {
    var st = useState({}), a = st[0], set = st[1], sent = useState(false);
    function upd(id, v) { var n = Object.assign({}, a); n[id] = v; set(n); }
    return h('form', { className: cx('ab-qform', sent[0] && 'is-sent'), onSubmit: function (e) { e.preventDefault(); sent[1](true); p.onSubmit && p.onSubmit(a); } },
      h('div', { className: 'ab-qform-head' }, h(AgentAvatar, { role: p.role || 'consultant', size: 'sm' }),
        h('div', null, h('div', { className: 'ab-qform-title' }, p.title || 'Rückfrage'), p.subtitle ? h('div', { className: 'ab-qform-sub' }, p.subtitle) : null)),
      p.questions.map(function (q, i) {
        var body;
        if (q.type === 'single') body = h(RadioGroup, { name: q.id, value: a[q.id], onChange: function (v) { upd(q.id, v); }, options: q.options.map(function (o) { return Object.assign({}, o, { recommended: o.value === q.recommended }); }) });
        else if (q.type === 'multi') body = h('div', { className: 'ab-qform-checks' }, q.options.map(function (o) {
          return h(Checkbox, { key: o.value, label: o.label, checked: (a[q.id] || []).indexOf(o.value) > -1, onChange: function (e) {
            var cur = (a[q.id] || []).filter(function (x) { return x !== o.value; }); if (e.target.checked) cur.push(o.value); upd(q.id, cur); } });
        }));
        else if (q.type === 'select') body = h(Select, { value: a[q.id] || '', onChange: function (e) { upd(q.id, e.target.value); }, options: [{ value: '', label: 'Bitte wählen' }].concat(q.options) });
        else body = h(Textarea, { rows: 3, placeholder: q.placeholder || 'Deine Antwort', value: a[q.id] || '', onChange: function (e) { upd(q.id, e.target.value); } });
        return h('fieldset', { key: q.id, className: 'ab-q' },
          h('legend', { className: 'ab-q-label' }, h('span', { className: 'ab-q-num' }, i + 1), q.label),
          body,
          q.type !== 'text' && q.allowOther !== false ? h(Input, { placeholder: 'Eigene Antwort (optional)', value: a[q.id + '_other'] || '', onChange: function (e) { upd(q.id + '_other', e.target.value); } }) : null);
      }),
      h('div', { className: 'ab-qform-foot' },
        h('span', { className: 'ab-qform-hint' }, sent[0] ? 'Gesendet. Das Ticket ist zurück beim Agenten.' : 'Nach dem Absenden arbeitet der Agent automatisch weiter.'),
        h(Button, { variant: 'primary', type: 'submit', icon: sent[0] ? 'check' : 'send', disabled: sent[0] }, sent[0] ? 'Gesendet' : 'Antworten')));
  }

  function ChatMessage(p) {
    var from = p.from || 'orchestrator';
    return h('div', { className: cx('ab-msg', 'ab-msg-' + from) },
      from !== 'user' ? h(AgentAvatar, { role: 'orchestrator', size: 'sm' }) : null,
      h('div', { className: 'ab-msg-bubble' },
        p.typing ? h('span', { className: 'ab-typing', 'aria-label': 'Orchestrator schreibt' }, h('i'), h('i'), h('i')) : h('div', { className: 'ab-md' }, p.children),
        p.refs ? h('div', { className: 'ab-msg-refs' }, p.refs.map(function (r) { return h('span', { key: r, className: 'ab-ref' }, h(Icon, { name: 'board', size: 12 }), r); })) : null,
        p.image ? h('div', { className: 'ab-msg-image' }, p.imageSrc ? h('img', { src: p.imageSrc, alt: p.image }) : h(Icon, { name: 'image', size: 22 }), h('span', null, p.image)) : null));
  }

  function ChatComposer(p) {
    return h('form', { className: 'ab-composer', onSubmit: function (e) { e.preventDefault(); p.onSend && p.onSend(); } },
      h('textarea', { className: 'ab-composer-input', rows: 2, placeholder: p.placeholder || 'Nachricht an den Orchestrator …', value: p.value, onChange: p.onChange }),
      h('div', { className: 'ab-composer-bar' },
        h('span', { className: 'ab-composer-hint' }, h(Kbd, null, 'Enter'), ' senden  ', h(Kbd, null, 'Shift+Enter'), ' neue Zeile'),
        h(IconButton, { icon: 'send', label: 'Senden', variant: 'primary', type: 'submit' })));
  }

  function Skeleton(p) {
    if (p.variant === 'card') return h('div', { className: 'ab-skel-card', 'aria-hidden': true },
      h('span', { className: 'ab-skel', style: { width: '28%' } }), h('span', { className: 'ab-skel', style: { width: '92%', height: 12 } }), h('span', { className: 'ab-skel', style: { width: '64%', height: 12 } }),
      h('span', { className: 'ab-skel-row' }, h('span', { className: 'ab-skel ab-skel-round' }), h('span', { className: 'ab-skel', style: { width: 72 } })));
    var n = p.lines || 3, out = [];
    for (var i = 0; i < n; i++) out.push(h('span', { key: i, className: 'ab-skel', style: { width: i === n - 1 ? '58%' : '100%' } }));
    return h('div', { className: 'ab-skel-text', 'aria-hidden': true }, out);
  }

  var TOAST_ICON = { neutral: 'check', done: 'check', wait: 'clock', error: 'alert', run: 'play' };
  function Toast(p) {
    var t = p.tone || 'neutral';
    return h('div', { className: cx('ab-toast', 'ab-toast-' + t), role: 'status' },
      h('span', { className: 'ab-toast-icon' }, h(Icon, { name: p.icon || TOAST_ICON[t] })),
      h('div', { className: 'ab-toast-main' }, h('div', { className: 'ab-toast-title' }, p.title), p.description ? h('div', { className: 'ab-toast-desc' }, p.description) : null),
      p.action ? h(Button, { size: 'sm', variant: 'ghost', onClick: p.onAction }, p.action) : null);
  }

  var NOTIF = { question: ['help', 'wait'], reply: ['message', 'run'], ready: ['check', 'done'], failed: ['alert', 'error'], limit: ['clock', 'wait'] };
  function NotificationItem(p) {
    var n = NOTIF[p.kind] || NOTIF.reply;
    return h('button', { type: 'button', className: cx('ab-notif', p.unread && 'is-unread'), onClick: p.onClick },
      h('span', { className: cx('ab-notif-icon', 'tone-' + n[1]) }, h(Icon, { name: n[0], size: 14 })),
      h('span', { className: 'ab-notif-main' }, h('span', { className: 'ab-notif-title' }, p.title), h('span', { className: 'ab-notif-meta' }, p.ticket, ' · ', p.time)),
      p.unread ? h('span', { className: 'ab-notif-dot', 'aria-label': 'Ungelesen' }) : null);
  }

  function CommandPalette(p) {
    var q = useState(''), act = useState(0), query = q[0].toLowerCase();
    var items = (p.items || []).filter(function (it) { return !query || it.label.toLowerCase().indexOf(query) > -1; });
    var groups = [];
    items.forEach(function (it, i) { var g = groups.filter(function (x) { return x.name === it.group; })[0]; if (!g) { g = { name: it.group, items: [] }; groups.push(g); } g.items.push(Object.assign({ i: i }, it)); });
    function key(e) {
      if (e.key === 'ArrowDown') { e.preventDefault(); act[1](Math.min(items.length - 1, act[0] + 1)); }
      if (e.key === 'ArrowUp') { e.preventDefault(); act[1](Math.max(0, act[0] - 1)); }
    }
    return h('div', { className: 'ab-cmdk', role: 'dialog', 'aria-label': 'Befehlspalette' },
      h('div', { className: 'ab-cmdk-search' }, h(Icon, { name: 'search' }),
        h('input', { value: q[0], onChange: function (e) { q[1](e.target.value); act[1](0); }, onKeyDown: key, placeholder: 'Suchen oder Befehl eingeben …', 'aria-label': 'Suche' }), h(Kbd, null, 'Esc')),
      h('div', { className: 'ab-cmdk-list', role: 'listbox' },
        items.length ? groups.map(function (g) {
          return h('div', { key: g.name, className: 'ab-cmdk-group' }, h('div', { className: 'ab-cmdk-group-title' }, g.name),
            g.items.map(function (it) {
              return h('div', { key: it.label, role: 'option', 'aria-selected': it.i === act[0], className: 'ab-cmdk-item', onMouseEnter: function () { act[1](it.i); } },
                h(Icon, { name: it.icon || 'arrow' }), h('span', { className: 'ab-cmdk-label' }, it.label), it.hint ? h('span', { className: 'ab-cmdk-hint' }, it.hint) : null);
            }));
        }) : h('div', { className: 'ab-cmdk-empty' }, 'Nichts gefunden für „' + q[0] + '“')),
      h('div', { className: 'ab-cmdk-foot' }, h(Kbd, null, '↑↓'), ' auswählen ', h(Kbd, null, 'Enter'), ' öffnen'));
  }

  function EmptyState(p) {
    return h('div', { className: 'ab-empty' }, h('span', { className: 'ab-empty-icon' }, h(Icon, { name: p.icon || 'board', size: 20 })),
      h('div', { className: 'ab-empty-title' }, p.title), p.description ? h('div', { className: 'ab-empty-desc' }, p.description) : null, p.action || null);
  }


  function applyTheme(mode) {
    var root = document.documentElement;
    var dark = mode === 'system' ? !(window.matchMedia && window.matchMedia('(prefers-color-scheme: light)').matches) : mode === 'dark';
    root.classList.add('ab-theme-switching');
    root.setAttribute('data-theme', dark ? 'dark' : 'light');
    setTimeout(function () { root.classList.remove('ab-theme-switching'); }, 320);
    try { localStorage.setItem('ab-theme', mode); } catch (e) {}
  }
  function ThemeToggle(p) {
    var init = p.value || (function () { try { return localStorage.getItem('ab-theme'); } catch (e) { return null; } })() || 'dark';
    var st = useState(init), mode = st[0];
    var opts = [{ v: 'dark', l: 'Dunkel', i: 'moon' }, { v: 'light', l: 'Hell', i: 'sun' }, { v: 'system', l: 'System', i: 'monitor' }];
    var idx = Math.max(0, opts.map(function (o) { return o.v; }).indexOf(mode));
    useEffect(function () { if (p.apply !== false) applyTheme(mode); }, [mode]);
    return h('div', { className: cx('ab-theme', p.compact && 'is-compact'), role: 'radiogroup', 'aria-label': 'Design' },
      h('span', { className: 'ab-theme-ind', style: { transform: 'translateX(' + idx * 100 + '%)' } }),
      opts.map(function (o) {
        return h('button', { key: o.v, type: 'button', role: 'radio', 'aria-checked': mode === o.v, title: o.l, className: 'ab-theme-opt',
          onClick: function () { st[1](o.v); p.onChange && p.onChange(o.v); } }, h(Icon, { name: o.i, size: 14 }), p.compact ? null : h('span', null, o.l));
      }));
  }

  window.AgentenBoard = Object.assign(window.AgentenBoard || {}, {
    Icon: Icon, Button: Button, IconButton: IconButton, Kbd: Kbd, Input: Input, Textarea: Textarea, Select: Select, Checkbox: Checkbox,
    RadioGroup: RadioGroup, Switch: Switch, Badge: Badge, AgentStatus: AgentStatus, StoryPoints: StoryPoints, AgentAvatar: AgentAvatar,
    TicketCard: TicketCard, BoardColumn: BoardColumn, Tabs: Tabs, SidePanel: SidePanel, CommentItem: CommentItem, Attachment: Attachment,
    TokenMeter: TokenMeter, AgentRunLog: AgentRunLog, QuestionForm: QuestionForm, ChatMessage: ChatMessage, ChatComposer: ChatComposer,
    Skeleton: Skeleton, Toast: Toast, NotificationItem: NotificationItem, CommandPalette: CommandPalette, EmptyState: EmptyState, ThemeToggle: ThemeToggle, applyTheme: applyTheme
  });
})();
