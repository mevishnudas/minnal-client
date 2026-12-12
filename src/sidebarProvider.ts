import * as vscode from 'vscode';
import { Store } from './storage';
import { RequestPanels } from './requestPanel';
import { webviewHtml } from './util';

export class SidebarProvider implements vscode.WebviewViewProvider {
  static readonly viewType = 'minnal.sidebar';
  private view?: vscode.WebviewView;

  constructor(
    private readonly ctx: vscode.ExtensionContext,
    private readonly store: Store,
    private readonly panels: RequestPanels
  ) {
    store.onDidChange(() => this.push());
  }

  resolveWebviewView(view: vscode.WebviewView): void {
    this.view = view;
    view.webview.options = {
      enableScripts: true,
      localResourceRoots: [vscode.Uri.joinPath(this.ctx.extensionUri, 'media')]
    };
    view.webview.html = webviewHtml(view.webview, this.ctx.extensionUri, {
      title: 'Minnal Client',
      styles: ['common.css', 'sidebar.css'],
      scripts: ['common.js', 'sidebar.js'],
      body: '<div id="app"></div>'
    });
    view.webview.onDidReceiveMessage((m) => this.handle(m));
  }

  /** Tells the sidebar the tab is open, so it can drop its "opening" dimming straight away. */
  private opened(): void {
    this.view?.webview.postMessage({ type: 'opened' });
  }

  private push(): void {
    this.view?.webview.postMessage({ type: 'state', ...this.store.snapshot() });
  }

  /** Handles a message from the sidebar page. Also used by the right-click menu commands. */
  async handle(msg: any): Promise<void> {
    const data = this.store.snapshot();
    switch (msg.type) {
      case 'ready':
        this.push();
        break;
      case 'newRequest':
        this.panels.open(RequestPanels.blank(), undefined, msg.t);
        this.opened();
        break;
      case 'open': {
        if (msg.kind === 'request') {
          const req = this.store.findFolder(msg.collectionId)?.requests.find((r) => r.id === msg.id);
          if (req) {
            this.panels.open(JSON.parse(JSON.stringify(req)), msg.collectionId, msg.t);
          }
          this.opened();
        } else {
          const entry = data.history.find((h) => h.id === msg.id);
          if (entry) {
            // keeps the request id, so saving it later removes it from Activity
            this.panels.open(JSON.parse(JSON.stringify(entry.request)), undefined, msg.t);
          }
          this.opened();
        }
        break;
      }
      case 'newCollection':
        vscode.commands.executeCommand('minnal.newCollection');
        break;
      case 'move':
        this.store.moveItem(msg.kind, msg.id, msg.targetId, msg.pos);
        break;
      case 'newRequestIn':
        this.panels.open(RequestPanels.blank(), msg.folderId);
        this.opened();
        break;
      case 'newFolder': {
        const parent = this.store.findFolder(msg.parentId);
        if (parent) {
          const name = await vscode.window.showInputBox({
            prompt: `New folder in "${parent.name}"`,
            placeHolder: 'e.g. Login, Dashboard'
          });
          if (name) {
            this.store.addFolder(parent.id, name);
          }
        }
        break;
      }
      case 'renameFolder': {
        const f = this.store.findFolder(msg.id);
        if (f) {
          const name = await vscode.window.showInputBox({ prompt: 'Rename', value: f.name });
          if (name) {
            this.store.renameFolder(f.id, name);
          }
        }
        break;
      }
      case 'renameRequest': {
        const folder = this.store.findFolder(msg.collectionId);
        const r = folder?.requests.find((x) => x.id === msg.id);
        if (r) {
          const name = await vscode.window.showInputBox({ prompt: 'Rename request', value: r.name || r.url });
          if (name?.trim()) {
            const updated = this.store.renameRequest(r.id, name.trim());
            if (updated) {
              this.panels.renamed(updated);
            }
          }
        }
        break;
      }
      case 'deleteFolder': {
        const f = this.store.findFolder(msg.id);
        if (f && (await this.confirm(`Delete "${f.name}" and everything inside it?`))) {
          this.store.deleteFolder(msg.id);
        }
        break;
      }
      case 'deleteRequest':
        this.store.deleteRequest(msg.collectionId, msg.id);
        break;
      case 'deleteHistory':
        this.store.deleteHistoryByRequest(msg.requestId);
        break;
      case 'clearHistory':
        vscode.commands.executeCommand('minnal.clearHistory');
        break;
    }
  }

  private async confirm(message: string): Promise<boolean> {
    return (await vscode.window.showWarningMessage(message, { modal: true }, 'Delete')) === 'Delete';
  }
}
