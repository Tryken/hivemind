/*
 * Minimal runtime for the old Claude Design canvas drafts (*.dc.html), so they render outside claude.ai
 * (CI screenshots, Penpot references). Needs window.React and window.ReactDOM before the page scripts run.
 * Supports: <x-dc> template, <helmet>, {{path}} values, <sc-for list as>, <sc-if value>, <dc-import name …>,
 * <x-import component-from-global-scope="Ns.Component" …> and the data-dc-script class with renderVals().
 */
(function () {
  'use strict';
  window.DCLogic = class DCLogic {
    constructor(props) {
      this.props = props || {};
    }
    renderVals() {
      return {};
    }
  };

  var cache = {};
  function load(name) {
    if (!cache[name]) {
      cache[name] = fetch(name + '.dc.html')
        .then(function (r) {
          return r.text();
        })
        .then(function (t) {
          return new DOMParser().parseFromString(t, 'text/html');
        });
    }
    return cache[name];
  }

  function valsOf(doc, props) {
    var s = doc.querySelector('script[data-dc-script]');
    if (!s) return Object.assign({}, props);
    var defs = {};
    try {
      var d = JSON.parse(s.getAttribute('data-props') || '{}');
      for (var k in d) if (k[0] !== '$' && d[k] && 'default' in d[k]) defs[k] = d[k].default;
    } catch (e) {
      /* no defaults */
    }
    var Cls = new Function('DCLogic', s.textContent + '\nreturn Component;')(window.DCLogic);
    var all = Object.assign({}, defs, props);
    return Object.assign({}, all, new Cls(all).renderVals());
  }

  function get(scope, path) {
    if (path === 'true') return true;
    if (path === 'false') return false;
    return path.split('.').reduce(function (o, k) {
      return o == null ? undefined : o[k];
    }, scope);
  }
  var WHOLE = /^\{\{\s*([^}]+?)\s*\}\}$/;
  function value(raw, scope) {
    var m = WHOLE.exec(raw);
    if (m) return get(scope, m[1]);
    return raw.replace(/\{\{\s*([^}]+?)\s*\}\}/g, function (_, p) {
      var v = get(scope, p);
      return v == null ? '' : String(v);
    });
  }
  function camel(s) {
    return s.replace(/-([a-z])/g, function (_, c) {
      return c.toUpperCase();
    });
  }
  function styleObj(css) {
    var o = {};
    css.split(';').forEach(function (d) {
      var i = d.indexOf(':');
      if (i < 0) return;
      var k = d.slice(0, i).trim();
      if (!k) return;
      o[k.startsWith('--') ? k : camel(k)] = d.slice(i + 1).trim();
    });
    return o;
  }
  var RENAME = { class: 'className', for: 'htmlFor', tabindex: 'tabIndex', readonly: 'readOnly', colspan: 'colSpan' };

  function children(node, scope, imports) {
    var out = [];
    node.childNodes.forEach(function (c, i) {
      var r = convert(c, scope, imports, i);
      if (Array.isArray(r)) out.push.apply(out, r);
      else if (r != null) out.push(r);
    });
    return out;
  }

  function convert(node, scope, imports, key) {
    var h = React.createElement;
    if (node.nodeType === 3) return value(node.textContent, scope);
    if (node.nodeType !== 1) return null;
    var tag = node.tagName.toLowerCase();
    if (tag === 'helmet' || tag === 'script') return null;
    if (tag === 'sc-for') {
      var list = value(node.getAttribute('list') || '', scope) || [];
      var as = node.getAttribute('as') || 'item';
      return list.map(function (it, i) {
        var s = Object.assign({}, scope);
        s[as] = it;
        return h(React.Fragment, { key: i }, children(node, s, imports));
      });
    }
    if (tag === 'sc-if') {
      return value(node.getAttribute('value') || '', scope) ? children(node, scope, imports) : null;
    }
    var props = { key: key };
    Array.prototype.forEach.call(node.attributes, function (a) {
      if (a.name === 'component-from-global-scope' || a.name.indexOf('hint-') === 0) return;
      var v = value(a.value, scope);
      if (tag === 'x-import' || tag === 'dc-import') props[camel(a.name)] = v === '' ? true : v;
      else if (a.name === 'style') props.style = styleObj(String(v));
      else props[RENAME[a.name] || a.name] = v;
    });
    if (tag === 'x-import') {
      var C = get(window, node.getAttribute('component-from-global-scope'));
      if (!C) return h('span', { key: key, style: { outline: '1px dashed red' } }, node.getAttribute('component-from-global-scope'));
      var kids = children(node, scope, imports);
      return h.apply(null, [C, props].concat(kids));
    }
    if (tag === 'dc-import') {
      var name = node.getAttribute('name');
      var tree = imports[name + '|' + node.outerHTML];
      return tree ? h(React.Fragment, { key: key }, tree) : null;
    }
    if (tag === 'input' || tag === 'textarea') {
      if ('value' in props) {
        props.defaultValue = props.value;
        delete props.value;
      }
      if ('checked' in props) {
        props.defaultChecked = props.checked !== false;
        delete props.checked;
      }
    }
    return h.apply(null, [tag, props].concat(children(node, scope, imports)));
  }

  // resolve every <dc-import> (recursively) before rendering, since fetch is async
  function prepare(doc, scope) {
    var imports = {};
    var root = doc.querySelector('x-dc');
    var jobs = Array.prototype.map.call(root.querySelectorAll('dc-import'), function (el) {
      var props = {};
      Array.prototype.forEach.call(el.attributes, function (a) {
        if (a.name !== 'name' && a.name.indexOf('hint-') !== 0) props[camel(a.name)] = value(a.value, scope);
      });
      return load(el.getAttribute('name')).then(function (sub) {
        var subVals = valsOf(sub, props);
        return prepare(sub, subVals).then(function (subTree) {
          imports[el.getAttribute('name') + '|' + el.outerHTML] = subTree;
          sub.querySelectorAll('helmet style').forEach(function (st) {
            document.head.appendChild(st.cloneNode(true));
          });
        });
      });
    });
    return Promise.all(jobs).then(function () {
      return children(root, scope, imports);
    });
  }

  document.addEventListener('DOMContentLoaded', function () {
    var root = document.querySelector('x-dc');
    if (!root || !window.React || !window.ReactDOM) return;
    document.querySelectorAll('x-dc helmet style').forEach(function (st) {
      document.head.appendChild(st.cloneNode(true));
    });
    var scope = valsOf(document, {});
    prepare(document, scope)
      .then(function (tree) {
        var mount = document.createElement('div');
        mount.id = 'dc-root';
        root.replaceWith(mount);
        ReactDOM.createRoot(mount).render(React.createElement(React.Fragment, null, tree));
        setTimeout(function () {
          document.documentElement.setAttribute('data-dc-ready', '1');
        }, 300);
      })
      .catch(function (e) {
        document.body.setAttribute('data-dc-error', String(e && e.stack || e));
        document.documentElement.setAttribute('data-dc-ready', '1');
      });
  });
})();
