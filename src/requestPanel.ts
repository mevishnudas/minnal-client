import * as vscode from 'vscode';
import { randomUUID } from 'crypto';
import { Store } from './storage';
import { runRequest, runTests } from './runner';
import { webviewHtml } from './util';
import { SavedRequest } from './types';

interface PanelState {
  panel: vscode.WebviewPanel;
  request: SavedRequest;
  collectionId?: string;
  ac?: AbortController;
  /** Raw bytes of the last binary response, for Download. */
  download?: { bytes: Buffer; fileName: string };
  disposed: boolean;
  timing?: { clickedAt?: number; t0: number; created: number };
}

const METHODS = ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'HEAD', 'OPTIONS'];

const SKELETON = `
<div class="topbar">
  <select id="method" class="method-select">${METHODS.map((m) => `<option>${m}</option>`).join('')}</select>
  <input id="url" class="url-input" type="text" spellcheck="false" placeholder="https://api.example.com/users   (use {{variables}})">
  <button id="send" class="primary">Send</button>
  <button id="save" class="secondary" title="Save to a collection (Ctrl+S)">Save</button>
</div>

<div class="main" id="main">
  <section class="pane" id="req-pane">
    <nav class="tabs" data-group="req">
      <button data-tab="query" class="active">Query</button>
      <button data-tab="headers">Headers</button>
      <button data-tab="auth">Auth</button>
      <button data-tab="body">Body</button>
      <button data-tab="tests">Tests</button>
    </nav>
    <div class="pane-body">
      <div class="tabpanel active" data-group="req" data-tab="query">
        <div class="section-title">Query Parameters</div>
        <div id="params"></div>
      </div>
      <div class="tabpanel" data-group="req" data-tab="headers">
        <div class="section-title">Headers</div>
        <div id="headers"></div>
        <label class="inline-check"><input type="checkbox" id="follow-redirects" checked><span>Follow redirects (shows the final page, e.g. the login page when logged out)</span></label>
      </div>
      <div class="tabpanel" data-group="req" data-tab="auth">
        <div class="section-title">Authorization</div>
        <select id="auth-type">
          <option value="none">No Auth</option>
          <option value="basic">Basic Auth</option>
          <option value="bearer">Bearer Token</option>
          <option value="apikey">API Key</option>
        </select>
        <div id="auth-fields" class="fields"></div>
      </div>
      <div class="tabpanel" data-group="req" data-tab="body">
        <div class="section-title">Body</div>
        <div id="body-modes" class="radios">
          <label><input type="radio" name="bmode" value="none"><span>None</span></label>
          <label><input type="radio" name="bmode" value="json"><span>JSON</span></label>
          <label><input type="radio" name="bmode" value="xml"><span>XML</span></label>
          <label><input type="radio" name="bmode" value="text"><span>Text</span></label>
          <label><input type="radio" name="bmode" value="form"><span>Form</span></label>
          <label><input type="radio" name="bmode" value="urlencoded"><span>Form-encode</span></label>
          <label><input type="radio" name="bmode" value="binary"><span>Binary</span></label>
        </div>
        <div class="body-head">
          <div id="ct-hint" class="hint"></div>
          <div class="fmt-actions"><span id="fmt-msg" class="muted"></span><button id="fmt-json" class="link">Format</button></div>
        </div>
        <div id="body-none" class="placeholder">This request has no body.</div>
        <div id="body-rawbox">
          <div id="find-bar" hidden>
            <input id="find-input" type="text" placeholder="Find" spellcheck="false">
            <span id="find-count" class="muted"></span>
            <button id="find-prev" class="secondary small" title="Previous (Shift+Enter)">&#8593;</button>
            <button id="find-next" class="secondary small" title="Next (Enter)">&#8595;</button>
            <button id="find-close" class="secondary small" title="Close (Esc)">&#10005;</button>
          </div>
          <div class="code-editor" id="body-editor">
            <pre id="body-find" aria-hidden="true"></pre>
            <pre id="body-hl" aria-hidden="true"></pre>
            <textarea id="body-raw" spellcheck="false" wrap="off"></textarea>
          </div>
        </div>
        <div id="body-binary">
          <div class="binary-box">
            <input id="bin-name" type="text" readonly placeholder="No file chosen">
            <button id="bin-choose" class="secondary small">Choose…</button>
            <button id="bin-clear" class="link">Clear</button>
          </div>
          <div id="bin-info" class="muted"></div>
        </div>
        <div id="body-form">
          <div id="form-text-box">
            <div class="subtitle">Fields</div>
            <div id="form-text"></div>
          </div>
          <div id="form-files-box">
            <div class="subtitle">Files</div>
            <div id="form-files"></div>
          </div>
        </div>
      </div>
      <div class="tabpanel" data-group="req" data-tab="tests">
        <div class="section-title">Tests <span class="muted">(checked after each response)</span></div>
        <div id="tests"></div>
        <button id="add-test" class="secondary small">+ Add Test</button>
      </div>
    </div>
  </section>

  <div class="gutter" id="gutter"></div>

  <section class="pane" id="res-pane">
    <div class="statusbar">
      <span>Status: <b id="st-status" class="badge">—</b></span>
      <span>Size: <b id="st-size">—</b></span>
      <span>Time: <b id="st-time">—</b></span>
      <span id="st-redirect" hidden></span>
    </div>
    <nav class="tabs" data-group="res">
      <button data-tab="response" class="active">Response</button>
      <button data-tab="headers">Headers</button>
      <button data-tab="cookies">Cookies</button>
      <button data-tab="results" id="results-tab">Results</button>
      <div class="res-actions" id="res-actions" hidden>
        <div class="seg" id="html-view" role="group" aria-label="HTML view" hidden>
          <button data-view="preview" title="Show the HTML as a web page">Preview</button>
          <button data-view="code" title="Show the raw HTML">Code</button>
        </div>
        <div class="seg" id="json-fold" role="group" aria-label="JSON folding" hidden>
          <button id="fold-all" title="Collapse all blocks">Collapse</button>
          <button id="unfold-all" title="Expand all blocks">Expand</button>
        </div>
        <button id="pretty" class="icon-btn on" title="Pretty print" aria-label="Pretty print" aria-pressed="true">
          <svg viewBox="0 0 16 16" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.3" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M6 2.5c-1.5 0-2 .7-2 2v2c0 1-.6 1.5-1.5 1.5.9 0 1.5.5 1.5 1.5v2c0 1.3.5 2 2 2M10 2.5c1.5 0 2 .7 2 2v2c0 1 .6 1.5 1.5 1.5-.9 0-1.5.5-1.5 1.5v2c0 1.3-.5 2-2 2"/></svg>
        </button>
        <button id="copy" class="icon-btn" title="Copy response" aria-label="Copy response">
          <svg viewBox="0 0 16 16" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.3" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="5.5" y="5.5" width="8" height="8" rx="1.3"/><path d="M10.5 5.5V3.8a1.3 1.3 0 0 0-1.3-1.3H3.8a1.3 1.3 0 0 0-1.3 1.3v5.4a1.3 1.3 0 0 0 1.3 1.3h1.7"/></svg>
        </button>
        <button id="save-file" class="icon-btn" title="Save response as a file" aria-label="Save response as a file">
          <svg viewBox="0 0 16 16" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.3" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M8 2.5v8M4.8 7.5 8 10.7l3.2-3.2M3 13h10"/></svg>
        </button>
      </div>
    </nav>
    <div class="pane-body" id="res-scroll" tabindex="0">
      <div class="tabpanel active" data-group="res" data-tab="response">
        <div id="rfind-bar" class="find-bar" hidden>
          <input id="rfind-input" type="text" placeholder="Find" spellcheck="false">
          <span id="rfind-count" class="muted"></span>
          <button id="rfind-prev" class="secondary small" title="Previous (Shift+Enter)">&#8593;</button>
          <button id="rfind-next" class="secondary small" title="Next (Enter)">&#8595;</button>
          <button id="rfind-close" class="secondary small" title="Close (Esc)">&#10005;</button>
        </div>
        <div id="res-body"><div class="placeholder">Hit <b>Send</b> to get a response.<br><span class="muted">Ctrl+Enter also sends.</span></div></div>
      </div>
      <div class="tabpanel" data-group="res" data-tab="headers"><div id="res-headers"></div></div>
      <div class="tabpanel" data-group="res" data-tab="cookies"><div id="res-cookies"></div></div>
      <div class="tabpanel" data-group="res" data-tab="results"><div id="res-results"></div></div>
    </div>
  </section>
</div>
<div id="toast"></div>
`;

export class RequestPanels {
  private readonly panels = new Map<string, PanelState>();

  constructor(
    private readonly ctx: vscode.ExtensionContext,
    private readonly store: Store,
    private readonly log: vscode.OutputChannel
  ) {}

  static blank(): SavedRequest {
    return {
      id: randomUUID(),
      name: '',
      method: 'GET',
      url: '',
      params: [],
      headers: [],
      body: { mode: 'none', raw: '', form: [] },
      auth: { type: 'none', username: '', password: '', token: '', keyName: '', keyValue: '', keyIn: 'header' },
      tests: []
    };
  }

  /** A saved request was renamed from the sidebar: update its open tab (title and the editor's copy of the name). */
  renamed(req: SavedRequest): void {
    const state = this.panels.get(req.id);
    if (state) {
      state.request.name = req.name;
      this.retitle(state, { method: state.request.method, url: state.request.url, name: req.name });
      this.post(state, { type: 'renamed', name: req.name });
    }
  }

  /** `clickedAt` (ms epoch, from the sidebar) lets the timing log show where the delay is. */
  open(req: SavedRequest, collectionId?: string, clickedAt?: number): void {
    const existing = this.panels.get(req.id);
    if (existing) {
      existing.panel.reveal();
      return;
    }
    const t0 = Date.now();

    const media = vscode.Uri.joinPath(this.ctx.extensionUri, 'media');
    const panel = vscode.window.createWebviewPanel('minnal.request', this.title(req), vscode.ViewColumn.Active, {
      enableScripts: true,
      retainContextWhenHidden: true,
      localResourceRoots: [media]
    });
    panel.iconPath = this.icon(req.method);
    const state: PanelState = { panel, request: req, collectionId, disposed: false };
    this.panels.set(req.id, state);
    state.timing = { clickedAt, t0, created: 0 };

    panel.webview.html = webviewHtml(panel.webview, this.ctx.extensionUri, {
      title: 'Minnal Request',
      styles: ['common.css', 'request.css'],
      scripts: ['common.js', 'request.js'],
      remoteImages: true, // images in the HTML response preview
      // embedded as inert JSON data (not executed, so the CSP allows it); "<" is escaped so it can't close the tag
      body:
        SKELETON +
        `<script type="application/json" id="init-data">${JSON.stringify(req).replace(/</g, '\\u003c').replace(/&/g, '\\u0026')}</script>`
    });
    state.timing.created = Date.now();
    panel.webview.onDidReceiveMessage((m) => this.onMessage(state, m));
    panel.onDidDispose(() => {
      state.disposed = true;
      state.ac?.abort('cancel');
      this.panels.delete(req.id);
    });
  }

  /** Tab icon: a lightning bolt in the colour of the HTTP method (GET green, POST orange, ...). */
  private icon(method: string): vscode.Uri {
    return vscode.Uri.joinPath(this.ctx.extensionUri, 'media', 'icons', `${method.toLowerCase()}.svg`);
  }

  /** Keeps the tab's title and icon in step with the request being edited. */
  private retitle(state: PanelState, req: Pick<SavedRequest, 'method' | 'url' | 'name'>): void {
    state.panel.title = this.title(req as SavedRequest);
    state.panel.iconPath = this.icon(req.method);
  }

  private title(req: SavedRequest): string {
    const label = req.name || req.url.replace(/^[a-z]+:\/\//i, '');
    if (!label) {
      return 'New Request';
    }
    const short = label.length > 28 ? label.slice(0, 28) + '…' : label;
    return `${req.method} ${short}`;
  }

  private post(state: PanelState, message: unknown): void {
    if (!state.disposed) {
      state.panel.webview.postMessage(message);
    }
  }

  private async onMessage(state: PanelState, msg: any): Promise<void> {
    switch (msg.type) {
      case 'ready':
        this.post(state, { type: 'load', request: state.request });
        break;
      case 'send':
        await this.send(state, msg.request, msg.seq);
        break;
      case 'cancel':
        state.ac?.abort('cancel');
        break;
      case 'rendered': {
        // the webview has finished drawing the request: write where the time went (Output > Minnal Client)
        const t = state.timing;
        if (t) {
          const now = Date.now();
          const toHost = t.clickedAt ? `click to extension ${t.t0 - t.clickedAt} ms, ` : '';
          this.log.appendLine(
            `Opened ${state.request.method} ${state.request.url || '(new)'}: ${toHost}` +
              `panel created ${t.created - t.t0} ms, page drawn ${now - t.created} ms` +
              (t.clickedAt ? `, total ${now - t.clickedAt} ms` : '')
          );
          state.timing = undefined;
        }
        break;
      }
      case 'meta': // method / URL edited in the webview
        this.retitle(state, { method: msg.method, url: String(msg.url ?? ''), name: String(msg.name ?? '') });
        break;
      case 'save':
        await this.save(state, msg.request);
        break;
      case 'pickFile': {
        const picked = await vscode.window.showOpenDialog({
          canSelectMany: false,
          canSelectFolders: false,
          openLabel: 'Select File'
        });
        let size: number | undefined;
        if (picked?.[0]) {
          try {
            size = (await vscode.workspace.fs.stat(picked[0])).size;
          } catch {
            /* size is only informational */
          }
        }
        this.post(state, { type: 'filePicked', id: msg.id, path: picked?.[0]?.fsPath, size });
        break;
      }
      case 'download':
        await this.download(state);
        break;
      case 'openEditor':
        await this.openInEditor(state);
        break;
      case 'copy':
        await vscode.env.clipboard.writeText(String(msg.text ?? ''));
        break;
    }
  }

  private async send(state: PanelState, req: SavedRequest, seq?: number): Promise<void> {
    state.request = req;
    this.retitle(state, req);
    state.ac?.abort('cancel');
    const ac = new AbortController();
    state.ac = ac;

    const cfg = vscode.workspace.getConfiguration('minnal');
    // variables come from the active environment of the collection this request belongs to
    const vars = this.store.activeVars(this.store.folderOfRequest(req.id) ?? state.collectionId);
    const res = await runRequest(
      req,
      vars,
      { timeoutMs: cfg.get<number>('requestTimeout', 900000), followRedirects: cfg.get<boolean>('followRedirects', true) },
      ac.signal
    );
    if (state.disposed || state.ac !== ac) {
      return; // panel closed, or a newer request replaced this one
    }
    state.ac = undefined;

    const tests = res.error ? [] : runTests(req.tests ?? [], res, vars);
    // Activity is the history of requests that are NOT saved to a collection
    if (!res.error && !this.store.folderOfRequest(req.id)) {
      this.store.addHistory(req, res.status, res.timeMs);
    }
    // raw bytes stay here; the webview only gets a Download button
    const { bytes, ...view } = res;
    state.download = bytes ? { bytes, fileName: res.fileName || 'response' } : undefined;
    this.post(state, { type: 'response', response: view, tests, seq });
  }

  /** Writes the response to a temp file and opens it in a VS Code editor tab (images and PDFs get a viewer). */
  private async openInEditor(state: PanelState): Promise<void> {
    const d = state.download;
    if (!d) {
      return;
    }
    try {
      const dir = vscode.Uri.file(require('path').join(require('os').tmpdir(), 'minnal-client', randomUUID()));
      await vscode.workspace.fs.createDirectory(dir);
      const file = vscode.Uri.joinPath(dir, d.fileName);
      await vscode.workspace.fs.writeFile(file, d.bytes);
      await vscode.commands.executeCommand('vscode.open', file, { preview: true });
    } catch (e) {
      vscode.window.showErrorMessage(`Could not open the file: ${e instanceof Error ? e.message : String(e)}`);
    }
  }

  private async download(state: PanelState): Promise<void> {
    const d = state.download;
    if (!d) {
      return;
    }
    const base = vscode.workspace.workspaceFolders?.[0]?.uri ?? vscode.Uri.file(require('os').homedir());
    const target = await vscode.window.showSaveDialog({ defaultUri: vscode.Uri.joinPath(base, d.fileName), saveLabel: 'Download' });
    if (!target) {
      return;
    }
    try {
      await vscode.workspace.fs.writeFile(target, d.bytes);
      vscode.window.showInformationMessage(`Saved ${target.fsPath}`);
    } catch (e) {
      vscode.window.showErrorMessage(`Could not save the file: ${e instanceof Error ? e.message : String(e)}`);
    }
  }

  /** Asks where to save: any collection or folder, or a new one. Returns its id. */
  private async pickContainer(): Promise<string | undefined> {
    const paths = this.store.folderPaths();
    const items: (vscode.QuickPickItem & { id: string })[] = [
      ...paths.map((p) => ({ label: p.path, id: p.id })),
      { label: '$(add) New Collection…', id: '__new' },
      { label: '$(new-folder) New Folder…', id: '__newfolder' }
    ];
    const pick = await vscode.window.showQuickPick(items, { placeHolder: 'Save request to…' });
    if (!pick) {
      return undefined;
    }
    if (pick.id === '__new') {
      const name = await vscode.window.showInputBox({ prompt: 'Collection name' });
      return name ? this.store.addCollection(name).id : undefined;
    }
    if (pick.id === '__newfolder') {
      if (!paths.length) {
        vscode.window.showInformationMessage('Create a collection first, then add folders inside it.');
        return undefined;
      }
      const parent = await vscode.window.showQuickPick(
        paths.map((p) => ({ label: p.path, id: p.id })),
        { placeHolder: 'Create the folder inside…' }
      );
      if (!parent) {
        return undefined;
      }
      const name = await vscode.window.showInputBox({ prompt: `New folder in "${parent.label}"` });
      return name ? this.store.addFolder(parent.id, name)?.id : undefined;
    }
    return pick.id;
  }

  private async save(state: PanelState, req: SavedRequest): Promise<void> {
    state.request = req;
    // the request may have been dragged to another folder since it was opened
    let colId = this.store.folderOfRequest(req.id) ?? state.collectionId;

    if (!colId || !this.store.findFolder(colId)) {
      colId = await this.pickContainer();
      if (!colId) {
        return;
      }
    }

    if (!req.name) {
      const path = req.url.replace(/^[a-z]+:\/\/[^/]*/i, '').split('?')[0] || req.url;
      const name = await vscode.window.showInputBox({
        prompt: 'Request name',
        value: `${req.method} ${path}`.trim()
      });
      if (!name) {
        return;
      }
      req.name = name;
    }

    this.store.upsertRequest(colId, req);
    state.collectionId = colId;
    this.retitle(state, req);
    this.post(state, { type: 'saved', name: req.name });
  }
}
