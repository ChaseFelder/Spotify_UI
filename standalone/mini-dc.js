/*
 * mini-dc.js: a tiny runtime that runs a Design Component (.dc.html) page
 * outside the design canvas. It supports what the Spectra phone app uses:
 *   {{dotted.path}} holes in text and attributes, <sc-for list as>, <sc-if value>,
 *   onX="{{handler}}" events, and a DCLogic base class with setState / renderVals /
 *   componentDidMount / componentWillUnmount.
 * Rendering re-runs the template and patches the real DOM in place, matching
 * nodes by their place in the template so CSS animations play only on mount.
 */
(function () {
  'use strict';
  const HOLE = /\{\{\s*([A-Za-z_$][\w$]*(?:\.[\w$]+)*)\s*\}\}/g;
  const ONE_HOLE = /^\s*\{\{\s*([A-Za-z_$][\w$]*(?:\.[\w$]+)*)\s*\}\}\s*$/;
  const EVENT_ALIASES = { change: 'input' }; // onChange fires on every keystroke, like React

  class DCLogic {
    constructor(props) { this.props = props || {}; this.state = {}; this.__render = null; }
    setState(patch) {
      const next = typeof patch === 'function' ? patch(this.state, this.props) : patch;
      Object.assign(this.state, next); // merged right away so later reads see it
      if (this.__render) this.__render();
    }
    renderVals() { return {}; }
  }

  function lookup(scopes, path) {
    const parts = path.split('.');
    for (let i = scopes.length - 1; i >= 0; i--) {
      const s = scopes[i];
      if (s && Object.prototype.hasOwnProperty.call(s, parts[0])) {
        let v = s[parts[0]];
        for (let k = 1; k < parts.length; k++) v = v == null ? undefined : v[parts[k]];
        return v;
      }
    }
    return undefined;
  }
  const str = (v) => (v == null ? '' : String(v));
  const fill = (text, scopes) => text.replace(HOLE, (_, p) => str(lookup(scopes, p)));

  // Give every template node a stable id so a rendered node can be matched to its source.
  let nextId = 0;
  function tag(node) { node.__tid = ++nextId; node.childNodes.forEach(tag); }

  // Build a light virtual tree: { key, el: templateNode, attrs, events, kids } or { key, text }.
  function build(tnode, scopes, keyBase, out) {
    if (tnode.nodeType === 3) {
      const t = tnode.nodeValue;
      out.push({ key: keyBase + tnode.__tid, text: t.includes('{{') ? fill(t, scopes) : t });
      return;
    }
    if (tnode.nodeType !== 1) return;
    const name = tnode.localName;
    if (name === 'sc-for') {
      const m = ONE_HOLE.exec(tnode.getAttribute('list') || '');
      const list = m ? lookup(scopes, m[1]) : null;
      const as = tnode.getAttribute('as') || 'item';
      (Array.isArray(list) ? list : []).forEach((item, i) => {
        const scope = { [as]: item };
        tnode.childNodes.forEach((c) => build(c, scopes.concat([scope]), keyBase + tnode.__tid + '[' + i + ']', out));
      });
      return;
    }
    if (name === 'sc-if') {
      const m = ONE_HOLE.exec(tnode.getAttribute('value') || '');
      if (m && lookup(scopes, m[1])) tnode.childNodes.forEach((c) => build(c, scopes, keyBase + tnode.__tid + '?', out));
      return;
    }
    const attrs = {}, events = {};
    for (const a of Array.from(tnode.attributes)) {
      const n = a.name;
      if (n.startsWith('hint-')) continue;
      if (n.length > 2 && n.startsWith('on')) {
        const m = ONE_HOLE.exec(a.value);
        const fn = m ? lookup(scopes, m[1]) : null;
        const type = n.slice(2).toLowerCase();
        if (typeof fn === 'function') events[EVENT_ALIASES[type] || type] = fn;
        continue;
      }
      attrs[n] = a.value.includes('{{') ? fill(a.value, scopes) : a.value;
    }
    const kids = [];
    tnode.childNodes.forEach((c) => build(c, scopes, keyBase, kids));
    out.push({ key: keyBase + tnode.__tid, el: tnode, attrs, events, kids });
  }

  function create(v) {
    if (v.text !== undefined) { const t = document.createTextNode(v.text); t.__key = v.key; return t; }
    const el = document.createElementNS(v.el.namespaceURI, v.el.localName);
    el.__key = v.key;
    update(el, v);
    return el;
  }

  function update(el, v) {
    const old = el.__attrs || {};
    for (const n in old) if (!(n in v.attrs)) el.removeAttribute(n);
    for (const n in v.attrs) {
      if (old[n] !== v.attrs[n]) {
        if (n === 'value' && 'value' in el) { if (el.value !== v.attrs[n]) el.value = v.attrs[n]; }
        else el.setAttribute(n, v.attrs[n]);
      } else if (n === 'value' && 'value' in el && el.value !== v.attrs[n] && document.activeElement !== el) el.value = v.attrs[n];
    }
    el.__attrs = v.attrs;
    const h = el.__h || (el.__h = {});
    for (const type in h) if (!(type in v.events)) h[type] = null;
    for (const type in v.events) {
      if (!(type in h)) el.addEventListener(type, (e) => { const f = el.__h[type]; if (f) f(e); });
      h[type] = v.events[type];
    }
    patchKids(el, v.kids);
  }

  function patchKids(parent, vkids) {
    const existing = new Map();
    parent.childNodes.forEach((n) => { if (n.__key !== undefined) existing.set(n.__key, n); });
    let ref = parent.firstChild;
    const keep = new Set();
    for (const v of vkids) {
      let n = existing.get(v.key);
      const sameKind = n && (v.text !== undefined ? n.nodeType === 3 : n.nodeType === 1 && n.localName === v.el.localName);
      if (n && sameKind) {
        if (v.text !== undefined) { if (n.nodeValue !== v.text) n.nodeValue = v.text; }
        else update(n, v);
      } else {
        n = create(v);
      }
      keep.add(n);
      if (n !== ref) parent.insertBefore(n, ref); else ref = ref.nextSibling;
      ref = n.nextSibling;
    }
    Array.from(parent.childNodes).forEach((n) => { if (!keep.has(n)) parent.removeChild(n); });
  }

  function mount(Component, template, root, props) {
    tag(template);
    const comp = new Component(props || {});
    let queued = false;
    const render = () => {
      queued = false;
      const vals = comp.renderVals() || {};
      const out = [];
      template.childNodes.forEach((c) => build(c, [vals], '', out));
      patchKids(root, out);
    };
    comp.__render = () => { if (!queued) { queued = true; queueMicrotask(render); } };
    render();
    if (comp.componentDidMount) comp.componentDidMount();
    window.addEventListener('pagehide', () => comp.componentWillUnmount && comp.componentWillUnmount());
    return comp;
  }

  window.DCLogic = DCLogic;
  window.miniDC = { mount };
})();
