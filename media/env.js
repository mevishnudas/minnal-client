(function () {
  var vscode = acquireVsCodeApi();
  var app = document.getElementById('app');

  var state = { name: '', environments: [], activeEnvId: undefined };
  var selected; // id of the environment shown in the editor

  /** What the user can see, used to skip redraws when nothing visible changed (keeps typing focus). */
  function signature(s) {
    return JSON.stringify([s.name, s.activeEnvId, s.environments.map(function (e) {
      return { id: e.id, name: e.name, vars: cleanRows(e.variables || []) };
    })]);
  }

  function current() {
    return state.environments.filter(function (e) { return e.id === selected; })[0];
  }

  function render() {
    var envs = state.environments;
    var html = '<div class="env-page">' +
      '<header class="env-head"><div><div class="env-title">Environments</div>' +
      '<div class="muted">Collection <b>' + esc(state.name) + '</b>. Variables apply to every request in this collection, including its folders.</div></div>' +
      '<button class="primary" data-act="new">New Environment</button></header>' +
      '<div class="env-body"><aside class="env-list">' +
      '<div class="env-item" data-act="active" data-id=""><input type="radio" name="active"' + (state.activeEnvId ? '' : ' checked') +
      '><span class="label muted">No Environment</span></div>';
    envs.forEach(function (e) {
      var isActive = state.activeEnvId === e.id;
      html += '<div class="env-item' + (selected === e.id ? ' sel' : '') + '" data-act="select" data-id="' + escAttr(e.id) + '">' +
        '<input type="radio" name="active" data-act="active" data-id="' + escAttr(e.id) + '" title="Use this environment"' + (isActive ? ' checked' : '') + '>' +
        '<span class="label">' + esc(e.name) + '</span>' + (isActive ? '<span class="tag">active</span>' : '') +
        '<button class="icon" data-act="del" data-id="' + escAttr(e.id) + '" title="Delete environment">×</button></div>';
    });
    html += '</aside><section class="env-editor">';
    var env = current();
    if (env) {
      html += '<input id="env-name" type="text" value="' + escAttr(env.name) + '" placeholder="Environment name">' +
        '<div class="hint">Use <code>{{name}}</code> in the URL, headers, auth and body. The radio button on the left switches this environment on for the collection.</div>' +
        '<div id="env-vars"></div>';
    } else if (!envs.length) {
      html += '<div class="placeholder">No environments yet.<br>Click <b>New Environment</b>, then add variables like <code>baseUrl</code>.</div>';
    } else {
      html += '<div class="placeholder">Select an environment to edit its variables.</div>';
    }
    html += '</section></div></div>';
    app.innerHTML = html;

    if (env) {
      var vars = document.getElementById('env-vars');
      function persist() {
        vscode.postMessage({ type: 'saveEnv', env: { id: env.id, name: env.name, variables: cleanRows(env.variables) } });
      }
      kvTable(vars, env.variables, persist, { key: 'Variable', value: 'Value' });
      document.getElementById('env-name').addEventListener('input', function (e) {
        env.name = e.target.value;
        var label = app.querySelector('.env-item[data-id="' + env.id + '"] .label');
        if (label) { label.textContent = env.name; }
        persist();
      });
    }
  }

  app.addEventListener('click', function (e) {
    var el = e.target.closest('[data-act]');
    if (!el) { return; }
    var id = el.dataset.id;
    switch (el.dataset.act) {
      case 'new': vscode.postMessage({ type: 'newEnv' }); break;
      case 'select': selected = id; render(); break;
      case 'del': e.stopPropagation(); vscode.postMessage({ type: 'deleteEnv', id: id }); break;
      case 'active': e.stopPropagation(); vscode.postMessage({ type: 'setActive', id: id }); break;
    }
  });

  window.addEventListener('message', function (e) {
    var m = e.data;
    if (m.type !== 'state') { return; }
    var incoming = { name: m.name, environments: m.environments, activeEnvId: m.activeEnvId };
    if (m.focusEnv) { selected = m.focusEnv; }
    var same = signature(incoming) === signature(state) && !m.focusEnv;
    state.name = incoming.name;
    if (same) { return; } // nothing visible changed, so do not redraw and steal focus
    state = incoming;
    if (!current()) { selected = state.environments.length ? state.environments[0].id : undefined; }
    render();
  });

  render();
  vscode.postMessage({ type: 'ready' });
})();
