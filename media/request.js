(function () {
  var vscode = acquireVsCodeApi();
  var $ = function (id) { return document.getElementById(id); };

  var TEST_TYPES = { status: 'Status code', time: 'Response time (ms)', header: 'Header', body: 'Body', json: 'JSON path' };
  var OPS = { equals: 'equals', contains: 'contains', lt: 'less than', gt: 'greater than', exists: 'exists' };

  var req = null;
  var loading = false;
  var lastRes = null;

  // ------------------------------------------------------------ tabs
  var resTab = 'response'; // which response tab is open; Pretty / Copy only apply to "Response"

  function selectTab(group, tab) {
    if (group === 'res') { resTab = tab; updateResActions(); }
    document.querySelectorAll('nav.tabs[data-group="' + group + '"] button').forEach(function (b) {
      b.classList.toggle('active', b.dataset.tab === tab);
    });
    document.querySelectorAll('.tabpanel[data-group="' + group + '"]').forEach(function (p) {
      p.classList.toggle('active', p.dataset.tab === tab);
    });
    if (group === 'res' && tab === 'response') { sizePreview(); }
  }
  document.querySelectorAll('nav.tabs[data-group]').forEach(function (nav) {
    nav.addEventListener('click', function (e) {
      var b = e.target.closest('button[data-tab]');
      if (b) { selectTab(nav.dataset.group, b.dataset.tab); }
    });
  });

  // ------------------------------------------------------------ resizable split
  (function () {
    var gutter = $('gutter'), main = $('main'), reqPane = $('req-pane');
    var dragging = false;
    gutter.addEventListener('mousedown', function (e) { dragging = true; gutter.classList.add('drag'); e.preventDefault(); });
    window.addEventListener('mouseup', function () { dragging = false; gutter.classList.remove('drag'); });
    window.addEventListener('mousemove', function (e) {
      if (!dragging) { return; }
      var rect = main.getBoundingClientRect();
      var vertical = getComputedStyle(main).flexDirection === 'column';
      var pct = vertical ? ((e.clientY - rect.top) / rect.height) * 100 : ((e.clientX - rect.left) / rect.width) * 100;
      pct = Math.min(80, Math.max(20, pct));
      reqPane.style.flex = '0 0 ' + pct + '%';
    });
  })();

  // ------------------------------------------------------------ helpers
  function toast(text) {
    var t = $('toast');
    t.textContent = text;
    t.classList.add('show');
    setTimeout(function () { t.classList.remove('show'); }, 1500);
  }

  function colorMethod() {
    var m = $('method');
    m.className = 'method-select ' + m.value;
  }

  function normalize(r) {
    r.params = r.params || [];
    r.headers = r.headers || [];
    r.tests = r.tests || [];
    r.body = r.body || { mode: 'none', raw: '', form: [] };
    r.body.form = r.body.form || [];
    r.body.binaryPath = r.body.binaryPath || '';
    r.auth = r.auth || { type: 'none' };
    ['username', 'password', 'token', 'keyName', 'keyValue'].forEach(function (k) { r.auth[k] = r.auth[k] || ''; });
    r.auth.keyIn = r.auth.keyIn || 'header';
    return r;
  }

  function collect() {
    return Object.assign({}, req, {
      url: $('url').value,
      params: cleanRows(req.params),
      headers: cleanRows(req.headers),
      body: Object.assign({}, req.body, { form: cleanRows(req.body.form) })
    });
  }

  function bytes(n) {
    if (n < 1024) { return n + ' B'; }
    if (n < 1048576) { return (n / 1024).toFixed(1) + ' KB'; }
    return (n / 1048576).toFixed(2) + ' MB';
  }

  // ------------------------------------------------------------ URL <-> query params
  function rebuildUrl() {
    var url = $('url').value;
    var idx = url.indexOf('?');
    var base = idx < 0 ? url : url.slice(0, idx);
    var qs = req.params
      .filter(function (p) { return p.enabled && p.key; })
      .map(function (p) { return p.key + '=' + p.value; })
      .join('&');
    $('url').value = base + (qs ? '?' + qs : '');
    req.url = $('url').value;
  }

  function syncFromUrl() {
    var url = $('url').value;
    var idx = url.indexOf('?');
    var disabled = req.params.filter(function (p) { return !p.enabled && p.key; });
    var enabled = idx < 0 ? [] : url.slice(idx + 1).split('&').filter(Boolean).map(function (s) {
      var i = s.indexOf('=');
      return i < 0 ? { key: s, value: '', enabled: true } : { key: s.slice(0, i), value: s.slice(i + 1), enabled: true };
    });
    req.params = enabled.concat(disabled);
    kvTable($('params'), req.params, rebuildUrl, { key: 'Parameter', value: 'Value' });
  }

  // ------------------------------------------------------------ auth
  function field(label, value, onInput, type) {
    var wrap = document.createElement('label');
    wrap.textContent = label;
    var inp = document.createElement('input');
    inp.type = type || 'text';
    inp.spellcheck = false;
    inp.value = value;
    inp.addEventListener('input', function () { onInput(inp.value); });
    wrap.appendChild(inp);
    return wrap;
  }

  function renderAuth() {
    var a = req.auth;
    $('auth-type').value = a.type;
    var box = $('auth-fields');
    box.innerHTML = '';
    if (a.type === 'basic') {
      box.appendChild(field('Username', a.username, function (v) { a.username = v; }));
      box.appendChild(field('Password', a.password, function (v) { a.password = v; }, 'password'));
    } else if (a.type === 'bearer') {
      box.appendChild(field('Token', a.token, function (v) { a.token = v; }));
    } else if (a.type === 'apikey') {
      box.appendChild(field('Key', a.keyName, function (v) { a.keyName = v; }));
      box.appendChild(field('Value', a.keyValue, function (v) { a.keyValue = v; }));
      var wrap = document.createElement('label');
      wrap.textContent = 'Add to';
      var sel = document.createElement('select');
      sel.innerHTML = '<option value="header">Header</option><option value="query">Query Params</option>';
      sel.value = a.keyIn;
      sel.addEventListener('change', function () { a.keyIn = sel.value; });
      wrap.appendChild(sel);
      box.appendChild(wrap);
    }
  }
  $('auth-type').addEventListener('change', function () { req.auth.type = $('auth-type').value; renderAuth(); });

  // ------------------------------------------------------------ header autocomplete
  var HEADER_VALUES = {
    'Accept': ['application/json', '*/*', 'text/html', 'application/xml', 'text/plain', 'image/*'],
    'Accept-Charset': ['utf-8'],
    'Accept-Encoding': ['gzip, deflate, br', 'gzip', 'identity'],
    'Accept-Language': ['en-US,en;q=0.9', 'en-US', 'en-GB'],
    'Authorization': ['Bearer ', 'Basic '],
    'Cache-Control': ['no-cache', 'no-store', 'max-age=0', 'max-age=3600'],
    'Connection': ['keep-alive', 'close'],
    'Content-Type': ['application/json', 'application/xml', 'text/plain', 'text/html', 'application/x-www-form-urlencoded',
      'multipart/form-data', 'application/octet-stream', 'application/graphql', 'application/pdf'],
    'Cookie': [],
    'DNT': ['1'],
    'If-Modified-Since': [],
    'If-None-Match': [],
    'Origin': [],
    'Pragma': ['no-cache'],
    'Range': ['bytes=0-'],
    'Referer': [],
    'User-Agent': ['MinnalClient/0.1', 'Mozilla/5.0'],
    'X-API-Key': [],
    'X-Correlation-ID': [],
    'X-Forwarded-For': [],
    'X-Requested-With': ['XMLHttpRequest']
  };
  var HEADER_BY_LOWER = {}; // lower-cased header name -> its suggested values
  Object.keys(HEADER_VALUES).forEach(function (name) { HEADER_BY_LOWER[name.toLowerCase()] = HEADER_VALUES[name]; });

  // suggestions are drawn by attachSuggest() in common.js, directly under the input
  var headerTableOptions = {
    key: 'Header',
    value: 'Value',
    keyItems: Object.keys(HEADER_VALUES),
    valueItems: function (key) { return HEADER_BY_LOWER[String(key).trim().toLowerCase()]; }
  };

  // ------------------------------------------------------------ body
  var CT_AUTO = {
    json: 'application/json',
    xml: 'application/xml',
    text: 'text/plain',
    urlencoded: 'application/x-www-form-urlencoded',
    form: 'multipart/form-data (the boundary is added for you)',
    binary: 'guessed from the file extension, otherwise application/octet-stream'
  };

  /** Tells the user which Content-Type will be sent for the chosen body type. */
  function renderCtHint() {
    var el = $('ct-hint');
    var mode = req.body.mode;
    var auto = CT_AUTO[mode];
    if (!auto) { el.textContent = ''; return; }
    var custom = req.headers.filter(function (h) { return h.enabled && h.value && h.key.trim().toLowerCase() === 'content-type'; })[0];
    if (custom && mode === 'form') {
      el.innerHTML = 'Content-Type is always <code>multipart/form-data</code> for Form, so your Content-Type header is ignored.';
    } else if (custom) {
      el.innerHTML = 'Using your Content-Type header: <code>' + esc(custom.value) + '</code>';
    } else {
      el.innerHTML = 'Content-Type is set automatically: <code>' + esc(auto) + '</code>';
    }
  }

  var binSize;
  function renderBinary() {
    var p = req.body.binaryPath || '';
    $('bin-name').value = baseName(p);
    $('bin-name').title = p;
    $('bin-clear').style.display = p ? '' : 'none';
    $('bin-info').textContent = p
      ? (binSize !== undefined ? bytes(binSize) + ' — sent as the entire request body.' : 'Sent as the entire request body.')
      : 'The chosen file is sent as the entire request body.';
  }

  function renderBody() {
    var mode = req.body.mode;
    document.querySelectorAll('input[name="bmode"]').forEach(function (r) { r.checked = r.value === mode; });
    $('body-none').style.display = mode === 'none' ? '' : 'none';
    $('body-rawbox').style.display = mode === 'json' || mode === 'xml' || mode === 'text' ? '' : 'none';
    $('fmt-json').style.display = mode === 'json' || mode === 'xml' ? '' : 'none';
    $('body-binary').style.display = mode === 'binary' ? '' : 'none';
    $('body-form').style.display = mode === 'form' || mode === 'urlencoded' ? '' : 'none';
    $('body-raw').value = req.body.raw;
    refreshEditor();
    $('fmt-msg').textContent = '';
    $('form-files-box').style.display = mode === 'form' ? '' : 'none';
    if (mode === 'form' || mode === 'urlencoded') {
      renderFormTables();
    }
    if (mode === 'binary') { renderBinary(); }
    renderCtHint();
  }

  /** Re-indents XML; returns null if it is not well-formed. */
  function formatXml(xml) {
    var doc = new DOMParser().parseFromString(xml, 'application/xml');
    if (doc.getElementsByTagName('parsererror').length) { return null; }
    var lines = xml.replace(/>\s+</g, '><').trim().replace(/(>)(<)(\/*)/g, '$1\n$2$3').split('\n');
    var pad = 0;
    return lines.map(function (node) {
      var indent = 0;
      if (/.+<\/\w[^>]*>$/.test(node)) { indent = 0; }
      else if (/^<\/\w/.test(node)) { pad = Math.max(0, pad - 1); }
      else if (/^<\w[^>]*[^\/]>.*$/.test(node)) { indent = 1; }
      var line = '  '.repeat(pad) + node;
      pad += indent;
      return line;
    }).join('\n');
  }

  // Form body = text fields on top, files below. Both live in req.body.form (files have type "file").
  function renderFormTables() {
    var texts = req.body.form.filter(function (r) { return r.type !== 'file'; });
    var files = req.body.form.filter(function (r) { return r.type === 'file'; });
    function sync() { req.body.form = texts.concat(files); }
    kvTable($('form-text'), texts, sync, { key: 'Field', value: 'Value' });
    kvTable($('form-files'), files, sync, { key: 'File field', value: '', files: true, fileOnly: true, pickFile: pickFile });
    sync();
  }

  // file picker: the extension host opens the native dialog and sends the path back
  var picks = {};
  var pickSeq = 0;
  function pickFile(cb) {
    var id = ++pickSeq;
    picks[id] = cb;
    vscode.postMessage({ type: 'pickFile', id: id });
  }
  $('body-modes').addEventListener('change', function (e) {
    if (e.target.name === 'bmode') { req.body.mode = e.target.value; renderBody(); }
  });
  // JSON bodies are coloured live: the textarea is transparent and a coloured copy sits behind it
  function syncEditorScroll() {
    var layers = [$('body-hl'), $('body-find')];
    for (var i = 0; i < layers.length; i++) {
      layers[i].scrollTop = $('body-raw').scrollTop;
      layers[i].scrollLeft = $('body-raw').scrollLeft;
    }
  }

  // Ctrl+F inside the body editor: matches are painted on a copy of the text behind the textarea
  var findIdx = 0;
  var findHits = [];
  function findOpen() { return !$('find-bar').hidden; }
  function renderFind() {
    var layer = $('body-find');
    var q = findOpen() ? $('find-input').value.toLowerCase() : '';
    var text = $('body-raw').value;
    findHits = [];
    if (q) {
      var lower = text.toLowerCase();
      for (var at = lower.indexOf(q); at !== -1 && findHits.length < 5000; at = lower.indexOf(q, at + q.length)) {
        findHits.push(at);
      }
    }
    if (findIdx >= findHits.length) { findIdx = 0; }
    var html = '';
    var last = 0;
    for (var i = 0; i < findHits.length; i++) {
      html += esc(text.slice(last, findHits[i])) +
        '<span class="fm' + (i === findIdx ? ' cur' : '') + '">' + esc(text.substr(findHits[i], q.length)) + '</span>';
      last = findHits[i] + q.length;
    }
    layer.innerHTML = q ? html + esc(text.slice(last)) + (text.slice(-1) === '\n' ? ' ' : '') : '';
    $('find-count').textContent = !q ? '' : findHits.length ? (findIdx + 1) + '/' + findHits.length : 'No results';
    syncEditorScroll();
  }
  function findGo(step) {
    if (!findHits.length) { return; }
    findIdx = (findIdx + step + findHits.length) % findHits.length;
    renderFind();
    // scroll the editor so the current match is in view
    var ta = $('body-raw');
    var text = ta.value;
    var line = text.slice(0, findHits[findIdx]).split('\n').length - 1;
    var lh = parseFloat(getComputedStyle(ta).lineHeight) || 22;
    if (line * lh < ta.scrollTop || (line + 1) * lh > ta.scrollTop + ta.clientHeight) {
      ta.scrollTop = Math.max(0, line * lh - ta.clientHeight / 2);
    }
    var col = findHits[findIdx] - (text.lastIndexOf('\n', findHits[findIdx] - 1) + 1);
    var cw = lh / 1.5 * 0.6;
    if (col * cw < ta.scrollLeft || col * cw > ta.scrollLeft + ta.clientWidth - 40) {
      ta.scrollLeft = Math.max(0, col * cw - ta.clientWidth / 2);
    }
    syncEditorScroll();
  }
  function findShow() {
    var ta = $('body-raw');
    var sel = ta.selectionStart !== ta.selectionEnd ? ta.value.slice(ta.selectionStart, ta.selectionEnd) : '';
    $('find-bar').hidden = false;
    if (sel && sel.indexOf('\n') === -1) { $('find-input').value = sel; }
    $('find-input').focus();
    $('find-input').select();
    findIdx = 0;
    renderFind();
  }
  function findHide() {
    $('find-bar').hidden = true;
    renderFind();
    $('body-raw').focus();
  }
  $('find-input').addEventListener('input', function () { findIdx = 0; renderFind(); findGo(0); });
  $('find-input').addEventListener('keydown', function (e) {
    if (e.key === 'Enter') { e.preventDefault(); findGo(e.shiftKey ? -1 : 1); }
    else if (e.key === 'Escape') { e.preventDefault(); findHide(); }
  });
  $('find-next').addEventListener('click', function () { findGo(1); });
  $('find-prev').addEventListener('click', function () { findGo(-1); });
  $('find-close').addEventListener('click', findHide);

  function refreshEditor() {
    var json = req.body.mode === 'json';
    $('body-editor').classList.toggle('plain', !json);
    renderFind();
    if (!json) { return; }
    var text = $('body-raw').value;
    // a trailing newline needs one more character, or the coloured copy is one line shorter
    $('body-hl').innerHTML = (text.length < 300000 ? highlightJson(text) : esc(text)) + (text.slice(-1) === '\n' ? ' ' : '');
    syncEditorScroll();
  }
  $('body-raw').addEventListener('scroll', syncEditorScroll);
  $('body-raw').addEventListener('input', function () { req.body.raw = $('body-raw').value; refreshEditor(); });
  $('fmt-json').addEventListener('click', function () {
    var xml = req.body.mode === 'xml';
    var out = null;
    if (xml) {
      out = formatXml($('body-raw').value);
    } else {
      try { out = JSON.stringify(JSON.parse($('body-raw').value), null, 2); } catch (e) { out = null; }
    }
    if (out === null) {
      $('fmt-msg').textContent = xml ? 'Invalid XML' : 'Invalid JSON';
      return;
    }
    req.body.raw = out;
    $('body-raw').value = out;
    refreshEditor();
    $('fmt-msg').textContent = '';
  });

  // binary body: pick one file whose bytes are the whole request body
  function chooseBinary() {
    pickFile(function (p, size) {
      req.body.binaryPath = p;
      binSize = size;
      renderBinary();
    });
  }
  $('bin-choose').addEventListener('click', chooseBinary);
  $('bin-name').addEventListener('click', chooseBinary);
  $('bin-clear').addEventListener('click', function () {
    req.body.binaryPath = '';
    binSize = undefined;
    renderBinary();
  });

  // ------------------------------------------------------------ tests
  function optionList(map, selected) {
    return Object.keys(map).map(function (k) {
      return '<option value="' + k + '"' + (k === selected ? ' selected' : '') + '>' + esc(map[k]) + '</option>';
    }).join('');
  }

  function renderTests() {
    var box = $('tests');
    box.innerHTML = '';
    req.tests.forEach(function (t, i) {
      var row = document.createElement('div');
      row.className = 'testrow';
      row.innerHTML =
        '<select class="t-type">' + optionList(TEST_TYPES, t.type) + '</select>' +
        '<input type="text" class="t-target" placeholder="' + (t.type === 'json' ? 'data.items[0].id' : 'Header name') + '" value="' + escAttr(t.target) + '">' +
        '<select class="t-op">' + optionList(OPS, t.op) + '</select>' +
        '<input type="text" class="t-exp" placeholder="Expected" value="' + escAttr(t.expected) + '">' +
        '<button class="icon" title="Remove">\u00d7</button>';
      var target = row.querySelector('.t-target');
      var exp = row.querySelector('.t-exp');
      target.style.display = t.type === 'header' || t.type === 'json' ? '' : 'none';
      exp.style.display = t.op === 'exists' ? 'none' : '';
      row.querySelector('.t-type').addEventListener('change', function (e) { t.type = e.target.value; renderTests(); });
      row.querySelector('.t-op').addEventListener('change', function (e) { t.op = e.target.value; renderTests(); });
      target.addEventListener('input', function () { t.target = target.value; });
      exp.addEventListener('input', function () { t.expected = exp.value; });
      row.querySelector('button').addEventListener('click', function () { req.tests.splice(i, 1); renderTests(); });
      box.appendChild(row);
    });
    if (!req.tests.length) {
      box.innerHTML = '<div class="muted" style="margin-bottom:8px">No tests yet.</div>';
    }
  }
  $('add-test').addEventListener('click', function () {
    req.tests.push({ id: String(Date.now()) + Math.random().toString(16).slice(2, 6), type: 'status', target: '', op: 'equals', expected: '200' });
    renderTests();
  });

  // ------------------------------------------------------------ render request
  function renderAll() {
    $('method').value = req.method;
    colorMethod();
    $('url').value = req.url;
    $('follow-redirects').checked = req.followRedirects !== false;
    var hasQuery = req.url.indexOf('?') >= 0;
    if (hasQuery) { syncFromUrl(); } else { kvTable($('params'), req.params, rebuildUrl, { key: 'Parameter', value: 'Value' }); }
    kvTable($('headers'), req.headers, renderCtHint, headerTableOptions);
    renderAuth();
    renderBody();
    renderTests();
  }

  // ------------------------------------------------------------ top bar
  // keep the editor tab's title and coloured icon in step with the method and URL
  var metaTimer = null;
  function sendMeta() {
    clearTimeout(metaTimer);
    metaTimer = setTimeout(function () {
      vscode.postMessage({ type: 'meta', method: req.method, url: $('url').value, name: req.name || '' });
    }, 300);
  }

  $('follow-redirects').addEventListener('change', function () { req.followRedirects = $('follow-redirects').checked; });
  $('method').addEventListener('change', function () { req.method = $('method').value; colorMethod(); sendMeta(); });
  $('url').addEventListener('input', function () { req.url = $('url').value; syncFromUrl(); sendMeta(); });

  function fmtTime(ms) {
    return ms < 1000 ? Math.round(ms) + ' ms' : (ms / 1000).toFixed(2) + ' s';
  }

  // live timer: counts up from the moment Send is clicked until the response arrives
  var timerId = null;
  function startTimer() {
    stopTimer();
    var t0 = performance.now();
    $('st-time').textContent = '0 ms';
    timerId = setInterval(function () { $('st-time').textContent = fmtTime(performance.now() - t0); }, 50);
  }
  function stopTimer() {
    if (timerId !== null) { clearInterval(timerId); timerId = null; }
  }

  function setLoading(on) {
    loading = on;
    $('send').textContent = on ? 'Cancel' : 'Send';
    $('send').classList.toggle('cancel', on);
    if (on) {
      $('st-status').textContent = 'Sending\u2026';
      $('st-status').className = 'badge';
      $('st-size').textContent = '\u2014';
      startTimer();
      $('res-actions').hidden = true;
      $('res-body').innerHTML = '<div class="placeholder">Sending request\u2026</div>';
    } else {
      stopTimer();
    }
  }

  // each send has a number; the reply carries it back, so a late reply from a cancelled request is ignored
  var sendSeq = 0;
  function cancelRequest() {
    vscode.postMessage({ type: 'cancel' });
    sendSeq++; // whatever the host still sends for the old request no longer matches
    lastRes = null;
    setLoading(false);
    $('st-status').textContent = 'Cancelled';
    $('st-status').className = 'badge err';
    $('st-size').textContent = '—';
    $('st-time').textContent = '—';
    updateResActions();
    $('res-body').innerHTML = '<div class="placeholder">Request cancelled.</div>';
  }
  function send() {
    if (!req) { return; }
    if (loading) { cancelRequest(); return; }
    setLoading(true);
    sendSeq++;
    vscode.postMessage({ type: 'send', request: collect(), seq: sendSeq });
  }
  function save() {
    if (req) { vscode.postMessage({ type: 'save', request: collect() }); }
  }
  $('send').addEventListener('click', send);
  $('save').addEventListener('click', save);

  window.addEventListener('keydown', function (e) {
    var mod = e.ctrlKey || e.metaKey;
    if (mod && e.key === 'Enter') { e.preventDefault(); send(); }
    else if (mod && e.key.toLowerCase() === 's') { e.preventDefault(); save(); }
    else if (mod && !e.altKey && e.key.toLowerCase() === 'f') {
      var active = document.activeElement;
      if (active === $('body-raw') || active === $('find-input')) {
        e.preventDefault();
        findShow();
      } else if ($('res-pane').contains(active) && resTab === 'response' && !$('res-actions').hidden) {
        e.preventDefault();
        resFindShow();
      }
    }
  });

  // ------------------------------------------------------------ response
  // (highlightJson lives in common.js, shared with the body editor)

  var prettyOn = true;

  function looksJson(res) {
    return /json/i.test(res.contentType) || /^\s*[\[{]/.test(res.body);
  }

  function looksHtml(res) {
    return /html/i.test(res.contentType || '') || /^\s*(<!doctype\s+html|<html[\s>])/i.test(res.body || '');
  }

  // HTML responses can be shown as a page ("preview") or as raw text ("code"); the choice is kept for later responses
  var htmlView = 'preview';
  function showingPreview(res) { return htmlView === 'preview' && looksHtml(res); }

  /** Pretty / Copy only appear when there is a text response to act on; Pretty only for JSON, Preview/Code only for HTML. */
  function updateResActions() {
    var show = resTab === 'response' && !!lastRes && !lastRes.error && !lastRes.isBinary && !!lastRes.body;
    $('res-actions').hidden = !show;
    // Pretty: JSON, XML, and HTML while showing its code
    $('pretty').hidden = !(show && (looksHtml(lastRes) ? htmlView === 'code' : looksJson(lastRes) || looksXml(lastRes)));
    $('html-view').hidden = !(show && looksHtml(lastRes));
    $('json-fold').hidden = !(show && prettyOn && !looksHtml(lastRes) && !looksXml(lastRes) && !!$('res-body').querySelector('.blk'));
    var btns = $('html-view').querySelectorAll('button');
    for (var i = 0; i < btns.length; i++) {
      var on = btns[i].dataset.view === htmlView;
      btns[i].classList.toggle('on', on);
      btns[i].setAttribute('aria-pressed', String(on));
    }
  }

  $('html-view').addEventListener('click', function (e) {
    var b = e.target.closest && e.target.closest('button[data-view]');
    if (!b || b.dataset.view === htmlView) { return; }
    htmlView = b.dataset.view;
    renderResponseBody();
    updateResActions();
  });

  /** Adds <base href> so relative image paths in the preview resolve against the response URL. */
  function withBase(html, url) {
    if (!url || !/^https?:/i.test(url) || /<base[\s>]/i.test(html)) { return html; }
    var tag = '<base href="' + escAttr(url) + '">';
    return /<head[^>]*>/i.test(html) ? html.replace(/<head[^>]*>/i, function (m) { return m + tag; }) : tag + html;
  }

  /** Makes the preview fill the visible response area. */
  function sizePreview() {
    var f = $('res-body').querySelector('iframe.html-preview');
    if (!f) { return; }
    var scroll = $('res-scroll');
    var top = f.getBoundingClientRect().top - scroll.getBoundingClientRect().top + scroll.scrollTop;
    f.style.height = Math.max(200, scroll.clientHeight - top - 12) + 'px';
  }
  if (window.ResizeObserver) { new ResizeObserver(sizePreview).observe($('res-scroll')); }

  function looksXml(res) {
    return !looksHtml(res) && (/xml/i.test(res.contentType || '') || /^\s*<\?xml/i.test(res.body || ''));
  }

  /** Text to show and copy: beautified when Pretty is on. kind says how to colour it. */
  function prettyText(res) {
    if (looksHtml(res) || looksXml(res)) {
      var xml = looksXml(res);
      var text = res.body;
      if (prettyOn && text.length < 2000000) {
        try { text = formatMarkup(text, xml); } catch (e) { text = res.body; }
      }
      return { text: text, kind: xml ? 'xml' : 'html' };
    }
    var isJson = /json/i.test(res.contentType) || /^\s*[\[{]/.test(res.body);
    if (prettyOn && isJson) {
      try { return { text: JSON.stringify(JSON.parse(res.body), null, 2), kind: 'json' }; } catch (e) { /* fall through */ }
    }
    return { text: res.body, kind: '' };
  }

  // Ctrl+F in the response: matches are wrapped in <span class="fm"> inside the rendered output
  var rFindIdx = 0;
  var rFindHits = [];
  function resFindOpen() { return !$('rfind-bar').hidden; }
  function resFindMark() {
    for (var i = 0; i < rFindHits.length; i++) {
      for (var j = 0; j < rFindHits[i].length; j++) { rFindHits[i][j].classList.toggle('cur', i === rFindIdx); }
    }
    $('rfind-count').textContent = !$('rfind-input').value ? '' : rFindHits.length ? (rFindIdx + 1) + '/' + rFindHits.length : 'No results';
    var cur = rFindHits[rFindIdx];
    if (cur && cur[0]) { cur[0].scrollIntoView({ block: 'center', inline: 'nearest' }); }
  }
  function applyResFind() {
    rFindHits = [];
    var pre = $('res-body').querySelector('pre.code');
    var q = resFindOpen() ? $('rfind-input').value.toLowerCase() : '';
    if (!pre || !q) { $('rfind-count').textContent = ''; return; }
    if (pre.querySelector('.blk.collapsed')) { setFolds(false); } // matches inside collapsed blocks would be invisible
    var nodes = [];
    var full = '';
    var walker = document.createTreeWalker(pre, NodeFilter.SHOW_TEXT);
    while (walker.nextNode()) {
      nodes.push({ node: walker.currentNode, start: full.length });
      full += walker.currentNode.nodeValue;
    }
    var lower = full.toLowerCase();
    var starts = [];
    for (var at = lower.indexOf(q); at !== -1 && starts.length < 5000; at = lower.indexOf(q, at + q.length)) { starts.push(at); }
    // wrap from the last match to the first so earlier offsets stay valid
    var hits = [];
    for (var i = starts.length - 1; i >= 0; i--) {
      var from = starts[i];
      var to = from + q.length;
      var spans = [];
      for (var n = nodes.length - 1; n >= 0; n--) {
        var nd = nodes[n];
        var len = nd.node.nodeValue.length;
        if (nd.start >= to || nd.start + len <= from) { continue; }
        var r = document.createRange();
        r.setStart(nd.node, Math.max(from - nd.start, 0));
        r.setEnd(nd.node, Math.min(to - nd.start, len));
        var span = document.createElement('span');
        span.className = 'fm';
        r.surroundContents(span);
        spans.push(span);
      }
      hits[i] = spans;
    }
    rFindHits = hits;
    if (rFindIdx >= rFindHits.length) { rFindIdx = 0; }
    resFindMark();
  }
  function resFindGo(step) {
    if (!rFindHits.length) { return; }
    rFindIdx = (rFindIdx + step + rFindHits.length) % rFindHits.length;
    resFindMark();
  }
  function resFindShow() {
    // find works on the text, so leave the page preview for the raw HTML
    if (lastRes && showingPreview(lastRes)) { htmlView = 'code'; updateResActions(); }
    $('rfind-bar').hidden = false;
    var sel = String(window.getSelection() || '');
    if (sel && sel.indexOf('\n') === -1) { $('rfind-input').value = sel; }
    $('rfind-input').focus();
    $('rfind-input').select();
    rFindIdx = 0;
    renderResponseBody();
  }
  function resFindHide() {
    $('rfind-bar').hidden = true;
    renderResponseBody();
    var pre = $('res-body').querySelector('pre.code');
    (pre || $('res-scroll')).focus();
  }
  $('rfind-input').addEventListener('input', function () { rFindIdx = 0; renderResponseBody(); });
  $('rfind-input').addEventListener('keydown', function (e) {
    if (e.key === 'Enter') { e.preventDefault(); resFindGo(e.shiftKey ? -1 : 1); }
    else if (e.key === 'Escape') { e.preventDefault(); resFindHide(); }
  });
  $('save-file').addEventListener('click', function () { vscode.postMessage({ type: 'download' }); });
  $('rfind-next').addEventListener('click', function () { resFindGo(1); });
  $('rfind-prev').addEventListener('click', function () { resFindGo(-1); });
  $('rfind-close').addEventListener('click', resFindHide);
  // the response is contenteditable only to get a caret; block every edit (typing, paste, cut, drop)
  $('res-body').addEventListener('click', function (e) {
    var caret = e.target.closest && e.target.closest('[data-fold]');
    if (caret) { caret.parentNode.classList.toggle('collapsed'); return; }
    var btn = e.target.closest && e.target.closest('[data-act="download"], [data-act="openEditor"]');
    if (btn) { vscode.postMessage({ type: btn.dataset.act }); }
  });
  $('res-body').addEventListener('beforeinput', function (e) { e.preventDefault(); });

  /**
   * Pretty-printed JSON as highlighted HTML where every { ... } / [ ... ] block can be collapsed.
   * Block = a line ending in { or [ up to its closing line; the text stays continuous so copy and find still work.
   */
  function foldableJson(text) {
    var lines = text.split('\n');
    var out = '';
    var depth = 0;
    var blocks = 0;
    for (var i = 0; i < lines.length; i++) {
      var line = lines[i];
      var t = line.replace(/^\s+/, '');
      var indent = line.slice(0, line.length - t.length);
      var nl = i < lines.length - 1 ? '\n' : '';
      var num = '<span class="n" data-n="' + (i + 1) + '"></span>'; // line number, drawn in the gutter by CSS
      if (/^[\]}]/.test(t) && depth > 0) {
        depth--;
        out += num + indent + '</span><span class="dots">…</span>' + highlightJson(t) + '</span>' + nl;
      } else if (/[\[{]$/.test(t)) {
        depth++;
        blocks++;
        out += num + indent + '<span class="blk"><span class="caret" data-fold contenteditable="false"></span>' + highlightJson(t) + '<span class="fb">\n';
      } else {
        out += num + indent + highlightJson(t) + nl;
      }
    }
    return depth === 0 && blocks > 0 ? out : null;
  }

  /** Collapse every block below the top level, or expand them all. */
  function setFolds(collapse) {
    var blks = $('res-body').querySelectorAll('.blk');
    for (var i = 0; i < blks.length; i++) {
      blks[i].classList.toggle('collapsed', collapse && i > 0);
    }
  }

  function renderResponseBody() {
    var res = lastRes;
    var box = $('res-body');
    $('rfind-count').textContent = '';
    if (!res) { return; }
    if (res.error) { box.innerHTML = '<div class="error">' + esc(res.error) + '</div>'; return; }
    if (res.imageBase64) {
      box.innerHTML = '<img class="preview" src="data:' + escAttr(res.contentType) + ';base64,' + res.imageBase64 + '">' +
        '<div class="file-actions"><button class="secondary small dl-btn" data-act="download">Save File</button>' +
          '<button class="secondary small dl-btn" data-act="openEditor">Open in VS Code</button></div>';
      return;
    }
    if (res.isBinary) {
      box.innerHTML = '<div class="placeholder">Binary response (' + bytes(res.sizeBytes) + ') \u2014 not displayed.' +
        '<br><br><div class="file-actions"><button class="secondary dl-btn" data-act="download">Save File</button>' +
        '<button class="secondary dl-btn" data-act="openEditor">Open in VS Code</button></div>' +
        '<div class="muted">' + esc(res.fileName || 'file') + '</div></div>';
      return;
    }
    if (!res.body) { box.innerHTML = '<div class="placeholder">Empty response body.</div>'; return; }
    if (showingPreview(res)) {
      // sandboxed with no permissions: no scripts, forms or popups. The page inherits this webview's CSP,
      // so it cannot load anything from the network either (inline styles still apply).
      var frame = document.createElement('iframe');
      frame.className = 'html-preview';
      frame.setAttribute('sandbox', '');
      frame.setAttribute('title', 'HTML preview');
      frame.srcdoc = withBase(res.body, res.url);
      box.innerHTML = '';
      box.appendChild(frame);
      sizePreview();
      return;
    }
    var p = prettyText(res);
    var small = p.text.length < 500000;
    var folded = small && p.kind === 'json' && prettyOn ? foldableJson(p.text) : null;
    var html = folded || (!small || !p.kind ? esc(p.text)
      : p.kind === 'json' ? highlightJson(p.text)
      : highlightMarkup(p.text, p.kind === 'xml'));
    box.innerHTML = '<pre class="code' + (folded ? ' foldable' : '') + '" contenteditable="true" spellcheck="false">' + html + '</pre>';
    applyResFind();
  }

  function table(headers, rows) {
    if (!rows.length) { return '<div class="placeholder">Nothing to show.</div>'; }
    return '<table class="grid"><tr>' + headers.map(function (h) { return '<th>' + h + '</th>'; }).join('') + '</tr>' +
      rows.map(function (r) { return '<tr>' + r.map(function (c) { return '<td>' + esc(c) + '</td>'; }).join('') + '</tr>'; }).join('') +
      '</table>';
  }

  function showResponse(res, tests) {
    setLoading(false);
    lastRes = res;

    var badge = $('st-status');
    if (res.error) {
      badge.textContent = 'Error';
      badge.className = 'badge err';
    } else {
      badge.textContent = res.status + ' ' + res.statusText;
      badge.className = 'badge s' + String(res.status)[0];
    }
    $('st-size').textContent = res.error ? '\u2014' : bytes(res.sizeBytes);
    $('st-time').textContent = res.timeMs ? fmtTime(res.timeMs) : '\u2014';
    var rd = $('st-redirect');
    if (res.redirects && res.redirects.length) {
      rd.hidden = false;
      rd.innerHTML = 'Redirected ' + res.redirects.length + '\u00d7 \u2192 <b>' + esc(res.url || '') + '</b>';
      rd.title = res.redirects.map(function (h) { return h.status + '  ' + h.from + '  \u2192  ' + h.to; }).join('\n');
    } else {
      rd.hidden = true;
    }

    renderResponseBody();
    updateResActions();
    $('res-headers').innerHTML = table(['Header', 'Value'], res.headers);
    $('res-cookies').innerHTML = table(['Name', 'Value', 'Attributes'], res.cookies.map(function (c) { return [c.name, c.value, c.attrs]; }));

    var passed = tests.filter(function (t) { return t.passed; }).length;
    $('results-tab').textContent = tests.length ? 'Results ' + passed + '/' + tests.length : 'Results';
    $('res-results').innerHTML = tests.length
      ? tests.map(function (t) {
          return '<div class="result"><span class="' + (t.passed ? 'ok' : 'bad') + '">' + (t.passed ? '\u2714' : '\u2716') + '</span><span>' +
            esc(t.label) + (t.message ? ' <span class="muted">\u2014 ' + esc(t.message) + '</span>' : '') + '</span></div>';
        }).join('')
      : '<div class="placeholder">No tests. Add some in the Tests tab.</div>';
  }

  $('fold-all').addEventListener('click', function () { setFolds(true); });
  $('unfold-all').addEventListener('click', function () { setFolds(false); });

  // Pretty is a toggle button; Copy briefly turns into a tick
  $('pretty').addEventListener('click', function () {
    prettyOn = !prettyOn;
    $('pretty').classList.toggle('on', prettyOn);
    $('pretty').setAttribute('aria-pressed', String(prettyOn));
    renderResponseBody();
    updateResActions();
  });

  var COPY_ICON = $('copy').innerHTML;
  var TICK_ICON = '<svg viewBox="0 0 16 16" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 8.5l3.2 3.2L13 4.8"/></svg>';
  var copyTimer = null;
  $('copy').addEventListener('click', function () {
    if (lastRes && !lastRes.error) {
      vscode.postMessage({ type: 'copy', text: prettyText(lastRes).text });
      $('copy').innerHTML = TICK_ICON;
      clearTimeout(copyTimer);
      copyTimer = setTimeout(function () { $('copy').innerHTML = COPY_ICON; }, 1200);
      toast('Copied');
    }
  });

  // ------------------------------------------------------------ messages from extension
  window.addEventListener('message', function (e) {
    var m = e.data;
    if (m.type === 'load') {
      loadRequest(m.request);
    } else if (m.type === 'response') {
      if (m.seq !== undefined && m.seq !== sendSeq) { return; } // reply to a request that was cancelled or replaced
      showResponse(m.response, m.tests || []);
    } else if (m.type === 'filePicked') {
      var cb = picks[m.id];
      delete picks[m.id];
      if (cb && m.path) { cb(m.path, m.size); }
    } else if (m.type === 'renamed') {
      req.name = m.name;
    } else if (m.type === 'saved') {
      req.name = m.name;
      toast('Saved');
    }
  });

  var reportedRender = false;
  function loadRequest(r) {
    req = normalize(r);
    renderAll();
    if (!req.url) { $('url').focus(); }
    // tell the extension the page is drawn (only the first time), so it can log the open time
    if (!reportedRender) {
      reportedRender = true;
      requestAnimationFrame(function () { vscode.postMessage({ type: 'rendered' }); });
    }
  }

  // The request is embedded in the page, so it renders at once instead of waiting for a
  // "ready" -> "load" round trip with the extension. Falls back to the round trip if missing.
  var initEl = document.getElementById('init-data');
  var started = false;
  if (initEl) {
    try { loadRequest(JSON.parse(initEl.textContent)); started = true; } catch (e) { /* fall back below */ }
  }
  if (!started) { vscode.postMessage({ type: 'ready' }); }
})();
