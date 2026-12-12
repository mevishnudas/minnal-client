(function () {
  var vscode = acquireVsCodeApi();
  var app = document.getElementById('app');

  var state = { collections: [], history: [] };
  var ui = Object.assign({ tab: 'activity', expanded: {}, search: {} }, vscode.getState() || {});
  if (ui.tab !== 'activity' && ui.tab !== 'collections') { ui.tab = 'activity'; } // the Env tab no longer exists
  ui.search = ui.search || {};

  function saveUi() { vscode.setState(ui); }
  function send(msg) { msg.t = Date.now(); vscode.postMessage(msg); } // t = click time, for the timing log

  function ago(ts) {
    var s = Math.floor((Date.now() - ts) / 1000);
    if (s < 60) { return 'now'; }
    if (s < 3600) { return Math.floor(s / 60) + 'm'; }
    if (s < 86400) { return Math.floor(s / 3600) + 'h'; }
    return Math.floor(s / 86400) + 'd';
  }

  var METHOD_SHORT = { DELETE: 'DEL', OPTIONS: 'OPT' };
  function methodBadge(m) { return '<span class="method ' + esc(m) + '" title="' + esc(m) + '">' + esc(METHOD_SHORT[m] || m) + '</span>'; }

  // small inline icons (currentColor, so they follow the theme)
  var LINE = ' fill="none" stroke="currentColor" stroke-width="1.2" stroke-linecap="round" stroke-linejoin="round"';
  var ICON = {
    chevron: '<path d="M6 3.8 10.2 8 6 12.2"' + LINE + '/>',
    folder: '<path d="M1.5 4a1 1 0 0 1 1-1h3.2l1.4 1.5h6.4a1 1 0 0 1 1 1V12a1 1 0 0 1-1 1h-11a1 1 0 0 1-1-1z" fill="currentColor"/>',
    project: '<path d="M1.5 4a1 1 0 0 1 1-1h3.2l1.4 1.5h6.4a1 1 0 0 1 1 1V12a1 1 0 0 1-1 1h-11a1 1 0 0 1-1-1z" fill="currentColor"/><path d="M1.5 6.5h13" stroke="var(--vscode-sideBar-background, #1e1e1e)" stroke-width="0.8"/>',
    filePlus: '<path d="M4 1.8h4.6L12 5.2V13a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V2.8a1 1 0 0 1 1-1z"' + LINE + '/><path d="M7.5 7v4M5.5 9h4"' + LINE + '/>',
    folderPlus: '<path d="M1.5 4a1 1 0 0 1 1-1h3.2l1.4 1.5h6.4a1 1 0 0 1 1 1V12a1 1 0 0 1-1 1h-11a1 1 0 0 1-1-1z"' + LINE + '/><path d="M8 7v4M6 9h4"' + LINE + '/>',
    pencil: '<path d="M10.8 2.7 13.3 5.2 5.6 12.9 2.6 13.4 3.1 10.4z"' + LINE + '/>',
    trash: '<path d="M2.8 4.5h10.4M6.2 4.5V3h3.6v1.5M4.2 4.5l.6 8.5h6.4l.6-8.5M6.8 7v3.8M9.2 7v3.8"' + LINE + '/>'
  };
  function svg(name, cls) {
    return '<svg class="ico ' + (cls || '') + '" viewBox="0 0 16 16" width="14" height="14" aria-hidden="true">' + ICON[name] + '</svg>';
  }
  function actionBtn(act, id, title, icon, extra) {
    return '<button class="act' + (act.indexOf('del') === 0 ? ' danger' : '') + '" data-act="' + act + '" data-id="' + id + '"' +
      (extra || '') + ' title="' + title + '">' + svg(icon) + '</button>';
  }

  function reqLabel(r) {
    return r.name || r.url.replace(/^[a-z]+:\/\//i, '') || 'Untitled request';
  }

  // ------------------------------------------------------------ views
  // ------------------------------------------------------------ search (Activity and Collections, one query each)
  ICON.close = '<path d="M4 4l8 8M12 4l-8 8"' + LINE + '/>';

  function terms() {
    var q = (ui.search[ui.tab] || '').trim().toLowerCase();
    return q ? q.split(/\s+/) : [];
  }
  function matchesAll(text) {
    var s = String(text).toLowerCase();
    return terms().every(function (t) { return s.indexOf(t) >= 0; });
  }
  function reqMatches(r) { return matchesAll(r.method + ' ' + (r.name || '') + ' ' + r.url); }

  /** Escapes text and wraps the searched words in <mark>. */
  function hl(text) {
    var t = terms();
    if (!t.length) { return esc(text); }
    var re = new RegExp('(' + t.map(function (x) { return x.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'); }).join('|') + ')', 'ig');
    return String(text).split(re).map(function (part, i) { return i % 2 ? '<mark>' + esc(part) + '</mark>' : esc(part); }).join('');
  }

  /** A folder pruned to what matches the search: whole folder if its own name matches, else only matching descendants. */
  function filterFolder(f) {
    if (matchesAll(f.name)) { return f; }
    var reqs = (f.requests || []).filter(reqMatches);
    var subs = (f.folders || []).map(filterFolder).filter(Boolean);
    if (!reqs.length && !subs.length) { return null; }
    return { id: f.id, name: f.name, requests: reqs, folders: subs };
  }

  function searchBox() {
    var v = ui.search[ui.tab] || '';
    var what = ui.tab === 'activity' ? 'activity' : 'collections';
    return '<div class="search"><input id="search" type="text" spellcheck="false" placeholder="Search ' + what + '…" value="' + escAttr(v) + '">' +
      '<button class="act" data-act="clear-search" title="Clear search">' + svg('close') + '</button></div>';
  }

  /** Recent unsaved requests: newest first, one row per request, never anything saved in a collection. */
  function unsavedHistory() {
    var saved = {};
    (function walk(list) {
      list.forEach(function (f) {
        (f.requests || []).forEach(function (r) { saved[r.id] = true; });
        walk(f.folders || []);
      });
    })(state.collections);
    var seen = {};
    return state.history.filter(function (h) {
      var id = h.request.id;
      if (saved[id] || seen[id]) { return false; }
      seen[id] = true;
      return true;
    });
  }

  function activityView() {
    var all = unsavedHistory();
    if (!all.length) {
      return '<div class="placeholder">No unsaved requests.<br>Requests you send but don\'t save to a collection show up here.</div>';
    }
    var searching = terms().length > 0;
    var history = searching ? all.filter(function (h) { return reqMatches(h.request); }) : all;
    var head = '<div class="toolbar end"><button class="link" data-act="clear-history">Clear all</button></div>';
    if (!history.length) {
      return head + '<div class="placeholder">No requests match your search.</div>';
    }
    return head + history.map(function (h) {
      return '<div class="item" data-act="open-history" data-id="' + escAttr(h.id) + '" title="' + escAttr(h.request.url) + '">' +
        methodBadge(h.request.method) + '<span class="label">' + hl(reqLabel(h.request)) + '</span>' +
        '<span class="time">' + ago(h.time) + '</span>' +
        '<span class="actions">' + actionBtn('del-history', escAttr(h.request.id), 'Remove from activity', 'trash') + '</span></div>';
    }).join('');
  }

  function collectionsView() {
    var html = '<div class="section-head"><span>Collections</span>' +
      '<button class="act always" data-act="new-collection" title="New collection">' + svg('folderPlus') + '</button></div>';
    if (!state.collections.length) {
      return html + '<div class="placeholder">No collections yet.<br>Click the folder button above, or save a request to create one.</div>';
    }
    var shown = terms().length ? state.collections.map(filterFolder).filter(Boolean) : state.collections;
    if (!shown.length) {
      return html + '<div class="placeholder">Nothing matches your search.</div>';
    }
    shown.forEach(function (c) { html += folderHtml(c, 0); });
    html += '<div class="rootdrop" data-dnd="root" data-id="__root__"><span>Drop a folder here to make it a top-level collection</span></div>';
    return html;
  }

  // ------------------------------------------------------------ drag and drop
  var drag = null; // { kind: 'request' | 'folder', id }

  function findFolderById(id, list) {
    for (var i = 0; i < list.length; i++) {
      if (list[i].id === id) { return list[i]; }
      var hit = findFolderById(id, list[i].folders || []);
      if (hit) { return hit; }
    }
    return null;
  }

  function folderContains(folder, id) {
    return (folder.folders || []).some(function (x) { return x.id === id || folderContains(x, id); });
  }

  function clearDrop() {
    app.querySelectorAll('.drop-before, .drop-after, .drop-inside').forEach(function (el) {
      el.classList.remove('drop-before', 'drop-after', 'drop-inside');
    });
  }

  /** Where would the dragged item land if dropped at the pointer? null = not allowed. */
  function dropTarget(e) {
    var el = e.target.closest ? e.target.closest('[data-dnd]') : null;
    if (!el || !drag) { return null; }
    var kind = el.dataset.dnd;
    var id = el.dataset.id;
    if (kind === 'root') { return drag.kind === 'folder' ? { el: el, id: '__root__', pos: 'inside' } : null; }
    if (id === drag.id) { return null; }
    var rect = el.getBoundingClientRect();
    var ratio = (e.clientY - rect.top) / rect.height;
    var pos;
    if (kind === 'folder') {
      if (drag.kind === 'folder') {
        var src = findFolderById(drag.id, state.collections);
        if (src && folderContains(src, id)) { return null; } // can't move a folder into its own child
        pos = ratio < 0.25 ? 'before' : ratio > 0.75 ? 'after' : 'inside';
      } else {
        pos = 'inside';
      }
    } else {
      if (drag.kind !== 'request') { return null; }
      pos = ratio < 0.5 ? 'before' : 'after';
    }
    return { el: el, id: id, pos: pos };
  }

  app.addEventListener('dragstart', function (e) {
    var el = e.target.closest ? e.target.closest('[data-dnd]') : null;
    if (!el || el.dataset.dnd === 'root') { return; }
    drag = { kind: el.dataset.dnd, id: el.dataset.id };
    e.dataTransfer.effectAllowed = 'move';
    e.dataTransfer.setData('text/plain', drag.id);
    el.classList.add('drag-src');
    app.classList.add('dragging');
  });

  app.addEventListener('dragover', function (e) {
    if (!drag) { return; }
    var t = dropTarget(e);
    clearDrop();
    if (!t) { return; }
    e.preventDefault();
    e.dataTransfer.dropEffect = 'move';
    t.el.classList.add('drop-' + t.pos);
  });

  app.addEventListener('drop', function (e) {
    if (!drag) { return; }
    var t = dropTarget(e);
    clearDrop();
    if (!t) { return; }
    e.preventDefault();
    if (t.pos === 'inside' && t.id !== '__root__') { ui.expanded[t.id] = true; saveUi(); }
    send({ type: 'move', kind: drag.kind, id: drag.id, targetId: t.id, pos: t.pos });
    drag = null;
  });

  app.addEventListener('dragend', function () {
    drag = null;
    clearDrop();
    app.classList.remove('dragging');
    app.querySelectorAll('.drag-src').forEach(function (el) { el.classList.remove('drag-src'); });
  });

  function countRequests(f) {
    return (f.requests || []).length + (f.folders || []).reduce(function (n, x) { return n + countRequests(x); }, 0);
  }

  /** A collection (depth 0) or folder, with its sub-folders and requests when expanded. */
  function folderHtml(f, depth) {
    var open = terms().length > 0 || !!ui.expanded[f.id]; // while searching, show every match expanded
    var id = escAttr(f.id);
    var root = depth === 0;
    var html = '<div class="node">' +
      // data-vscode-context makes VS Code show its native right-click menu (see "webview/context" in package.json)
      '<div class="item folder' + (root ? ' root' : '') + '" draggable="true" data-dnd="folder" data-act="toggle" data-id="' + id + '"' +
      ' data-vscode-context="' + escAttr(JSON.stringify({ webviewSection: root ? 'collection' : 'folder', id: f.id, preventDefaultContextMenuItems: true })) + '">' +
      '<span class="chev' + (open ? ' open' : '') + '">' + svg('chevron') + '</span>' +
      svg(root ? 'project' : 'folder', 'folder-ico') +
      '<span class="label">' + hl(f.name) + '</span>' +
      '<span class="count">' + countRequests(f) + '</span>' +
      '<span class="actions">' +
      actionBtn('new-req-in', id, 'New request here', 'filePlus') +
      actionBtn('new-folder', id, 'New folder inside', 'folderPlus') +
      actionBtn('rename-folder', id, 'Rename', 'pencil') +
      actionBtn('del-folder', id, 'Delete', 'trash') +
      '</span></div>';
    if (open) {
      var folders = f.folders || [];
      html += '<div class="children">';
      if (!folders.length && !f.requests.length) {
        html += '<div class="item empty">Empty — drop items here</div>';
      }
      folders.forEach(function (sub) { html += folderHtml(sub, depth + 1); });
      f.requests.forEach(function (r) {
        html += '<div class="item req" draggable="true" data-dnd="request" data-act="open-req" data-col="' + id +
          '" data-id="' + escAttr(r.id) + '" title="' + escAttr(r.url) + '"' +
          ' data-vscode-context="' + escAttr(JSON.stringify({ webviewSection: 'request', id: r.id, folderId: f.id, preventDefaultContextMenuItems: true })) + '">' +
          methodBadge(r.method) + '<span class="label">' + hl(reqLabel(r)) + '</span>' +
          '<span class="actions">' + actionBtn('rename-req', escAttr(r.id), 'Rename request', 'pencil', ' data-col="' + id + '"') +
          actionBtn('del-req', escAttr(r.id), 'Delete request', 'trash', ' data-col="' + id + '"') + '</span></div>';
      });
      html += '</div>';
    }
    return html + '</div>';
  }

  // ------------------------------------------------------------ render
  function render() {
    // keep typing focus in the search box across a re-render (e.g. when history changes)
    var active = document.activeElement;
    var keepFocus = active && active.id === 'search';
    var caret = keepFocus ? active.selectionStart : 0;

    var tabs = { activity: 'Activity', collections: 'Collections' };
    app.innerHTML =
      '<button class="primary wide" data-act="new-request">New Request</button>' +
      '<nav class="tabs">' + Object.keys(tabs).map(function (t) {
        return '<button data-act="tab" data-id="' + t + '" class="' + (ui.tab === t ? 'active' : '') + '">' + tabs[t] + '</button>';
      }).join('') + '</nav>' +
      searchBox() +
      '<div id="list">' + listBody() + '</div>';

    if (keepFocus) {
      var s = app.querySelector('#search');
      if (s) { s.focus(); s.setSelectionRange(caret, caret); }
    }
  }

  function listBody() {
    return ui.tab === 'activity' ? activityView() : collectionsView();
  }

  // typing in the search box only redraws the list, so the box keeps focus
  app.addEventListener('input', function (e) {
    if (e.target.id !== 'search') { return; }
    ui.search[ui.tab] = e.target.value;
    saveUi();
    app.querySelector('#list').innerHTML = listBody();
  });

  // ------------------------------------------------------------ events
  /** Instant feedback while the editor tab is opening (the first tab after a reload can take a moment). */
  function markOpening(el) {
    el.classList.add('opening');
    setTimeout(function () { el.classList.remove('opening'); }, 1500); // safety net if no "opened" reply arrives
  }
  function clearOpening() {
    app.querySelectorAll('.opening').forEach(function (el) { el.classList.remove('opening'); });
  }

  app.addEventListener('click', function (e) {
    var el = e.target.closest('[data-act]');
    if (!el) { return; }
    var id = el.dataset.id;
    if (el.dataset.act === 'open-history' || el.dataset.act === 'open-req' || el.dataset.act === 'new-request') { markOpening(el); }
    switch (el.dataset.act) {
      case 'new-request': send({ type: 'newRequest' }); break;
      case 'tab': ui.tab = id; saveUi(); render(); break;
      case 'open-history': send({ type: 'open', kind: 'history', id: id }); break;
      case 'clear-history': send({ type: 'clearHistory' }); break;
      case 'del-history': e.stopPropagation(); send({ type: 'deleteHistory', requestId: id }); break;
      case 'clear-search': ui.search[ui.tab] = ''; saveUi(); render(); { var s = app.querySelector('#search'); if (s) { s.focus(); } } break;
      case 'new-collection': send({ type: 'newCollection' }); break;
      case 'toggle': ui.expanded[id] = !ui.expanded[id]; saveUi(); render(); break;
      case 'new-req-in': ui.expanded[id] = true; saveUi(); send({ type: 'newRequestIn', folderId: id }); break;
      case 'new-folder': ui.expanded[id] = true; saveUi(); send({ type: 'newFolder', parentId: id }); break;
      case 'rename-folder': send({ type: 'renameFolder', id: id }); break;
      case 'del-folder': send({ type: 'deleteFolder', id: id }); break;
      case 'open-req': send({ type: 'open', kind: 'request', id: id, collectionId: el.dataset.col }); break;
      case 'rename-req': e.stopPropagation(); send({ type: 'renameRequest', id: id, collectionId: el.dataset.col }); break;
      case 'del-req': e.stopPropagation(); send({ type: 'deleteRequest', id: id, collectionId: el.dataset.col }); break;
    }
  });

  window.addEventListener('message', function (e) {
    var m = e.data;
    if (m.type === 'opened') { clearOpening(); return; } // the tab is open: stop dimming the button
    if (m.type !== 'state') { return; }
    state = { collections: m.collections, history: m.history };
    render();
  });

  render();
  send({ type: 'ready' });
})();
