/* Shared helpers for both webviews (plain globals, no modules). */

function esc(s) {
  return String(s === undefined || s === null ? '' : s)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

function escAttr(s) {
  return esc(s).replace(/"/g, '&quot;');
}

function baseName(p) {
  return String(p || '').split(/[\\/]/).pop();
}

/**
 * Autocomplete dropdown shown directly under `input`.
 * (The native <datalist> popup is misplaced inside VS Code webviews, so this draws its own.)
 * `getItems()` returns the suggestions (array of strings) or undefined for none.
 * Keys: Down/Up to move, Enter or Tab to accept, Esc to close. Picking fires a normal `input` event.
 */
var suggestBox = null;
function attachSuggest(input, getItems) {
  var active = -1;
  var shown = [];
  var picking = false; // true while accepting a suggestion, so it does not reopen itself

  function box() {
    if (!suggestBox) {
      suggestBox = document.createElement('div');
      suggestBox.className = 'suggest';
      suggestBox.style.display = 'none';
      document.body.appendChild(suggestBox);
    }
    return suggestBox;
  }

  function hide() {
    if (suggestBox && suggestBox.owner === input) { suggestBox.style.display = 'none'; suggestBox.owner = null; }
    active = -1;
  }

  function pick(item) {
    picking = true;
    input.value = item;
    hide();
    input.dispatchEvent(new Event('input', { bubbles: true })); // lets the table row pick up the new value
    input.focus();
    picking = false;
  }

  function paint() {
    var b = box();
    b.innerHTML = '';
    shown.forEach(function (item, i) {
      var d = document.createElement('div');
      d.textContent = item;
      if (i === active) { d.className = 'active'; }
      d.addEventListener('mousedown', function (e) { e.preventDefault(); pick(item); }); // before blur
      b.appendChild(d);
    });
    var act = b.querySelector('.active');
    if (act && act.scrollIntoView) { act.scrollIntoView({ block: 'nearest' }); }
  }

  function show() {
    if (picking) { return; }
    var items = getItems() || [];
    var q = input.value.trim().toLowerCase();
    var starts = items.filter(function (s) { return s.toLowerCase().indexOf(q) === 0; });
    var contains = items.filter(function (s) { return s.toLowerCase().indexOf(q) > 0; });
    shown = starts.concat(contains).filter(function (s) { return s.toLowerCase() !== q; });
    if (!shown.length) { hide(); return; }
    active = -1;
    var b = box();
    b.owner = input;
    paint();
    var r = input.getBoundingClientRect();
    b.style.display = 'block';
    b.style.left = r.left + 'px';
    b.style.top = (r.bottom + 2) + 'px';   // directly below the input
    b.style.minWidth = Math.max(r.width, 160) + 'px';
    b.style.maxHeight = Math.max(80, Math.min(200, window.innerHeight - r.bottom - 12)) + 'px';
  }

  input.setAttribute('autocomplete', 'off');
  input.addEventListener('input', show);
  input.addEventListener('focus', show);
  input.addEventListener('blur', hide);
  input.addEventListener('keydown', function (e) {
    var open = suggestBox && suggestBox.owner === input && suggestBox.style.display !== 'none';
    if (!open) { return; }
    if (e.key === 'ArrowDown') { e.preventDefault(); active = (active + 1) % shown.length; paint(); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); active = (active - 1 + shown.length) % shown.length; paint(); }
    else if ((e.key === 'Enter' || e.key === 'Tab') && active >= 0) { e.preventDefault(); pick(shown[active]); }
    else if (e.key === 'Escape') { e.preventDefault(); hide(); }
  });
}

// the dropdown is positioned in viewport coordinates, so close it when anything scrolls or resizes
window.addEventListener('scroll', function () { if (suggestBox) { suggestBox.style.display = 'none'; suggestBox.owner = null; } }, true);
window.addEventListener('resize', function () { if (suggestBox) { suggestBox.style.display = 'none'; suggestBox.owner = null; } });

/**
 * Returns HTML with JSON tokens wrapped in <span class="j-*"> (colours live in common.css).
 * Safe on partial or invalid JSON, so it can colour a body while it is being typed.
 * {{variables}} get their own colour, inside strings and standing alone.
 */
function highlightJson(text) {
  var VAR = /\{\{[^{}]*\}\}/g;
  function withVars(s) { return s.replace(VAR, '<span class="j-var">$&</span>'); }
  return esc(text).replace(
    /(\{\{[^{}]*\}\})|("(?:\\.|[^"\\])*")(\s*:)?|\b(true|false|null)\b|-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?/g,
    function (m, variable, str, colon, lit) {
      if (variable) { return '<span class="j-var">' + m + '</span>'; }
      if (str) {
        return colon
          ? '<span class="j-key">' + withVars(str) + '</span>' + colon
          : '<span class="j-str">' + withVars(str) + '</span>';
      }
      if (lit) { return '<span class="j-lit">' + m + '</span>'; }
      return '<span class="j-num">' + m + '</span>';
    }
  );
}

/** Drops the empty trailing rows that kvTable keeps around for typing. */
function cleanRows(rows) {
  return rows
    .filter(function (r) { return r.key || r.value || r.filePath; })
    .map(function (r) {
      var o = { key: r.key, value: r.value, enabled: r.enabled };
      if (r.type === 'file') { o.type = 'file'; }
      if (r.filePath) { o.filePath = r.filePath; }
      return o;
    });
}

/**
 * Renders an editable key/value table into `container`.
 * `rows` is mutated in place; an empty row is always kept at the end.
 * Options (4th arg `ph`): { key, value, files: true, fileOnly: true, pickFile: function (cb) }.
 * With `files`, each row gets a Text/File switch and a "Choose..." button for files.
 * With `fileOnly`, every row is a file row (no switch).
 * Autocomplete: `keyItems` = array of suggested names; `valueItems(key)` = array of suggested values for that name.
 */
function kvTable(container, rows, onChange, placeholders) {
  var ph = placeholders || { key: 'Key', value: 'Value' };
  container.innerHTML = '';
  var table = document.createElement('div');
  table.className = 'kv';
  container.appendChild(table);

  function ensureTrailing() {
    var last = rows[rows.length - 1];
    if (!last || last.key || last.value || last.filePath) {
      var fresh = { key: '', value: '', enabled: true };
      if (ph.fileOnly) { fresh.type = 'file'; }
      rows.push(fresh);
      table.appendChild(makeRow(fresh));
    }
  }

  function makeRow(row) {
    var el = document.createElement('div');
    el.className = 'kvrow';
    if (ph.fileOnly) { row.type = 'file'; }

    var cb = document.createElement('input');
    cb.type = 'checkbox';
    cb.checked = row.enabled !== false;
    cb.addEventListener('change', function () { row.enabled = cb.checked; onChange(); });

    var k = document.createElement('input');
    k.type = 'text';
    k.placeholder = ph.key;
    k.spellcheck = false;
    k.value = row.key;
    k.addEventListener('input', function () { row.key = k.value; ensureTrailing(); onChange(); });
    if (ph.keyItems) { attachSuggest(k, function () { return ph.keyItems; }); }

    var v = document.createElement('input');
    v.type = 'text';
    v.placeholder = ph.value;
    v.spellcheck = false;
    v.value = row.value;
    v.addEventListener('input', function () { row.value = v.value; ensureTrailing(); onChange(); });

    // optional per-key value suggestions: ph.valueItems(key) returns an array of strings or undefined
    if (ph.valueItems) { attachSuggest(v, function () { return ph.valueItems(row.key); }); }

    var valueBox = document.createElement('div');
    valueBox.className = 'valuebox';

    function renderValue() {
      valueBox.innerHTML = '';
      if (ph.files && row.type === 'file') {
        var name = document.createElement('input');
        name.type = 'text';
        name.readOnly = true;
        name.placeholder = 'No file chosen';
        name.value = baseName(row.filePath);
        name.title = row.filePath || '';
        name.addEventListener('click', choose);
        var btn = document.createElement('button');
        btn.className = 'secondary small';
        btn.textContent = 'Choose…';
        btn.addEventListener('click', choose);
        valueBox.appendChild(name);
        valueBox.appendChild(btn);
        function choose() {
          ph.pickFile(function (p) {
            row.filePath = p;
            name.value = baseName(p);
            name.title = p;
            ensureTrailing();
            onChange();
          });
        }
      } else {
        valueBox.appendChild(v);
      }
    }
    renderValue();

    var del = document.createElement('button');
    del.className = 'icon del';
    del.title = 'Remove';
    del.textContent = '×';
    del.addEventListener('click', function () {
      var i = rows.indexOf(row);
      if (i >= 0) { rows.splice(i, 1); }
      el.remove();
      ensureTrailing();
      onChange();
    });

    el.appendChild(cb);
    el.appendChild(k);
    if (ph.files && !ph.fileOnly) {
      var type = document.createElement('select');
      type.className = 'kvtype';
      type.title = 'Field type';
      type.innerHTML = '<option value="text">Text</option><option value="file">File</option>';
      type.value = row.type === 'file' ? 'file' : 'text';
      type.addEventListener('change', function () {
        row.type = type.value;
        if (row.type === 'file') { row.value = ''; v.value = ''; } else { row.filePath = undefined; }
        renderValue();
        onChange();
      });
      el.appendChild(type);
    }
    el.appendChild(valueBox);
    el.appendChild(del);
    return el;
  }

  rows.forEach(function (r) { table.appendChild(makeRow(r)); });
  ensureTrailing();
}
