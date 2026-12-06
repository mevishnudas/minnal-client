(function () {
  var vscode = acquireVsCodeApi();
  var app = document.getElementById('app');

  // a collection has exactly one environment; its variables apply to every request in the collection
  var state = { name: '', env: null };

  /** What the user can see, used to skip redraws when nothing visible changed (keeps typing focus). */
  function signature(s) {
    return JSON.stringify([s.name, s.env && s.env.id, s.env && cleanRows(s.env.variables || [])]);
  }

  function render() {
    var env = state.env;
    app.innerHTML = '<div class="env-page">' +
      '<header class="env-head"><div><div class="env-title">Environment</div>' +
      '<div class="muted">Collection <b>' + esc(state.name) + '</b>. Variables apply to every request in this collection, including its folders.</div></div></header>' +
      '<div class="env-body"><section class="env-editor">' +
      (env
        ? '<div class="hint">Use <code>{{name}}</code> in the URL, headers, auth and body.</div><div id="env-vars"></div>'
        : '<div class="placeholder">Loading…</div>') +
      '</section></div></div>';

    if (env) {
      env.variables = env.variables || [];
      kvTable(document.getElementById('env-vars'), env.variables, function () {
        vscode.postMessage({ type: 'saveEnv', env: { id: env.id, name: env.name, variables: cleanRows(env.variables) } });
      }, { key: 'Variable', value: 'Value' });
    }
  }

  window.addEventListener('message', function (e) {
    var m = e.data;
    if (m.type !== 'state') { return; }
    var incoming = { name: m.name, env: m.env };
    var same = signature(incoming) === signature(state);
    state.name = incoming.name;
    if (same) { return; } // nothing visible changed, so do not redraw and steal focus
    state = incoming;
    render();
  });

  render();
  vscode.postMessage({ type: 'ready' });
})();
