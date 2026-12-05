/*
 * dc-lite.js
 * デザイン案のページを、ふつうのブラウザで動かすための小さな仕組み。
 * ページの中の <template id="dc-tpl"> に書かれた {{ }} の穴を、
 * Component の renderVals() が返す値でうめて表示する。
 * 写真の切りかえ、タブ、理解度チェックなどの状態が変わったときは、
 * 変わったところだけを書きかえる（開いた Q&A などはそのまま残る）。
 */
(function () {
  'use strict';
  var HOLE = /\{\{\s*([^}]+?)\s*\}\}/g;
  var ONE = /^\{\{\s*([^}]+?)\s*\}\}$/;

  function get(scope, path) {
    path = path.trim();
    if (path === 'true') return true;
    if (path === 'false') return false;
    var v = scope;
    var keys = path.split('.');
    for (var i = 0; i < keys.length; i++) {
      if (v == null) return undefined;
      v = v[keys[i]];
    }
    return v;
  }

  function fill(str, scope) {
    var m = str.match(ONE);
    if (m) return get(scope, m[1]);
    return str.replace(HOLE, function (_, p) {
      var v = get(scope, p);
      return v == null ? '' : String(v);
    });
  }

  // 割らない語（build.py が DC.keep に入れる）は、データから入る文でも1つのまま置く
  function addText(out, s) {
    var re = window.DC && window.DC.keep;
    if (!re || !s) { out.appendChild(document.createTextNode(s)); return; }
    var last = 0, m;
    re.lastIndex = 0;
    while ((m = re.exec(s))) {
      if (!m[0]) { re.lastIndex++; continue; }
      if (m.index > last) out.appendChild(document.createTextNode(s.slice(last, m.index)));
      var sp = document.createElement('span');
      sp.setAttribute('style', 'white-space: nowrap');
      sp.textContent = m[0];
      out.appendChild(sp);
      last = m.index + m[0].length;
    }
    if (last < s.length) out.appendChild(document.createTextNode(s.slice(last)));
  }

  // データから文が入る段落（build.py が data-jase-prose の印をつける）は、
  // 入った文の長さを数え、長いときだけ jase-prose の印をつける（数え方は build.py と同じ）
  function markProse(el) {
    var t = (el.textContent || '').replace(/\s+/g, ''), n = 0;
    for (var i = 0; i < t.length; i++) n += t.charCodeAt(i) < 128 ? 0.5 : 1;
    if (n >= ((window.DC && window.DC.proseMin) || 90)) el.classList.add('jase-prose');
  }

  // 横や格子に並べる箱（flex、grid）のすぐ中では、割らない語の印で文が部品に分かれないよう、
  // 文全体を1つの span に入れてから置く（印がつかなかったときは、そのまま置く）
  var FLEXBOX = /display:\s*(inline-)?(flex|grid)/;
  function appendText(out, text, scope) {
    if (text.indexOf('{{') >= 0 && out.getAttribute && FLEXBOX.test(out.getAttribute('style') || '')) {
      var w = document.createElement('span');
      appendTextIn(w, text, scope);
      if (w.querySelector('span')) { out.appendChild(w); return; }
      while (w.firstChild) out.appendChild(w.firstChild);
      return;
    }
    appendTextIn(out, text, scope);
  }

  function appendTextIn(out, text, scope) {
    if (text.indexOf('{{') < 0) { out.appendChild(document.createTextNode(text)); return; }
    var last = 0;
    text.replace(HOLE, function (m, p, idx) {
      if (idx > last) out.appendChild(document.createTextNode(text.slice(last, idx)));
      var v = get(scope, p);
      var s = v == null ? '' : String(v);
      if (/[<&]/.test(s)) {
        var t = document.createElement('template');
        t.innerHTML = s;
        out.appendChild(t.content);
      } else {
        addText(out, s);
      }
      last = idx + m.length;
      return m;
    });
    if (last < text.length) out.appendChild(document.createTextNode(text.slice(last)));
  }

  function build(node, scope, out) {
    if (node.nodeType === 3) { appendText(out, node.nodeValue, scope); return; }
    if (node.nodeType !== 1) return;
    var tag = node.localName;
    var kids = node.childNodes;
    var i;
    if (tag === 'sc-for') {
      var list = fill(node.getAttribute('list') || '', scope) || [];
      var as = node.getAttribute('as') || 'item';
      for (var k = 0; k < list.length; k++) {
        var s2 = Object.create(scope);
        s2[as] = list[k];
        for (i = 0; i < kids.length; i++) build(kids[i], s2, out);
      }
      return;
    }
    if (tag === 'sc-if') {
      if (fill(node.getAttribute('value') || '', scope)) {
        for (i = 0; i < kids.length; i++) build(kids[i], scope, out);
      }
      return;
    }
    var el = document.createElementNS(node.namespaceURI, node.localName);
    var attrs = node.attributes;
    for (i = 0; i < attrs.length; i++) {
      var name = attrs[i].name;
      var val = attrs[i].value;
      if (/^on[a-z]+$/i.test(name)) {
        var fn = fill(val, scope);
        if (typeof fn === 'function') {
          el._dcOn = el._dcOn || {};
          el._dcOn[name.slice(2).toLowerCase()] = fn;
        }
        continue;
      }
      if (val.indexOf('{{') >= 0) {
        var v = fill(val, scope);
        if (v === false || v == null) continue;
        el.setAttribute(name, v === true ? '' : String(v));
      } else {
        el.setAttributeNS(attrs[i].namespaceURI, name, val);
      }
    }
    for (i = 0; i < kids.length; i++) build(kids[i], scope, el);
    if (el.hasAttribute('data-jase-prose')) markProse(el);
    out.appendChild(el);
  }

  // 前の表示と新しい表示を比べて、変わったところだけを書きかえる
  function morph(a, b) {
    if (a.nodeType === 3 || a.nodeType === 8) {
      if (a.nodeValue !== b.nodeValue) a.nodeValue = b.nodeValue;
      return;
    }
    var i, at;
    var olds = Array.prototype.slice.call(a.attributes);
    for (i = 0; i < olds.length; i++) {
      at = olds[i];
      if (!b.hasAttribute(at.name) && !(a.localName === 'details' && at.name === 'open')) a.removeAttribute(at.name);
    }
    var news = b.attributes;
    for (i = 0; i < news.length; i++) {
      at = news[i];
      if (a.getAttribute(at.name) !== at.value) a.setAttribute(at.name, at.value);
    }
    a._dcOn = b._dcOn;
    morphChildren(a, b);
  }

  function morphChildren(a, b) {
    var bc = Array.prototype.slice.call(b.childNodes);
    for (var i = 0; i < bc.length; i++) {
      var x = a.childNodes[i], y = bc[i];
      if (!x) { a.appendChild(y); continue; }
      if (x.nodeType !== y.nodeType || x.nodeName !== y.nodeName) { a.replaceChild(y, x); continue; }
      morph(x, y);
    }
    while (a.childNodes.length > bc.length) a.removeChild(a.lastChild);
  }

  var inst = null, tpl = null, app = null, props = {}, first = true;

  function render() {
    var vals = inst && inst.renderVals ? inst.renderVals() || {} : {};
    var scope = Object.assign({}, props, vals);
    var holder = document.createElement('div');
    var kids = tpl.content.childNodes;
    for (var i = 0; i < kids.length; i++) build(kids[i], scope, holder);
    if (first) {
      while (holder.firstChild) app.appendChild(holder.firstChild);
      first = false;
    } else {
      morphChildren(app, holder);
    }
  }

  function DCLogic(p) { this.props = p || {}; this.state = {}; }
  DCLogic.prototype.setState = function (patch) {
    var p = typeof patch === 'function' ? patch(this.state) : patch;
    this.state = Object.assign({}, this.state, p);
    render();
  };
  window.DCLogic = DCLogic;

  document.addEventListener('click', function (e) {
    var el = e.target;
    while (el && el !== document) {
      if (el._dcOn && el._dcOn.click) { el._dcOn.click(e); return; }
      el = el.parentNode;
    }
  });

  window.DC = {
    mount: function (Comp, defaults) {
      tpl = document.getElementById('dc-tpl');
      app = document.getElementById('app');
      props = defaults || {};
      inst = new Comp(props);
      if (!inst.state) inst.state = {};
      render();
      if (inst.componentDidMount) inst.componentDidMount();
      if (location.hash) {
        var t = document.getElementById(decodeURIComponent(location.hash.slice(1)));
        if (t) t.scrollIntoView();
      }
    }
  };
})();
