import * as vscode from 'vscode';
import { Store } from './storage';
import { webviewHtml } from './util';

/** One editor tab per collection for editing that collection's single environment. */
export class EnvPanels {
  private readonly panels = new Map<string, vscode.WebviewPanel>();

  constructor(
    private readonly ctx: vscode.ExtensionContext,
    private readonly store: Store
  ) {
    store.onDidChange(() => this.pushAll());
  }

  open(collectionId: string): void {
    const col = this.store.rootOf(collectionId);
    if (!col) {
      return;
    }
    this.store.environmentOf(col.id); // every collection has one environment
    const existing = this.panels.get(col.id);
    if (existing) {
      existing.reveal();
      return;
    }

    const panel = vscode.window.createWebviewPanel('minnal.environments', `Environment: ${col.name}`, vscode.ViewColumn.Active, {
      enableScripts: true,
      retainContextWhenHidden: true,
      localResourceRoots: [vscode.Uri.joinPath(this.ctx.extensionUri, 'media')]
    });
    panel.iconPath = vscode.Uri.joinPath(this.ctx.extensionUri, 'media', 'icons', 'env.svg');
    this.panels.set(col.id, panel);

    panel.webview.html = webviewHtml(panel.webview, this.ctx.extensionUri, {
      title: 'Minnal Environments',
      styles: ['common.css', 'env.css'],
      scripts: ['common.js', 'env.js'],
      body: '<div id="app"></div>'
    });
    panel.webview.onDidReceiveMessage((m) => this.onMessage(col.id, m));
    panel.onDidDispose(() => this.panels.delete(col.id));
  }

  private onMessage(collectionId: string, msg: any): void {
    switch (msg.type) {
      case 'ready':
        this.push(collectionId);
        break;
      case 'saveEnv':
        this.store.saveEnvironment(collectionId, msg.env, true); // silent: the editor keeps focus while typing
        break;
    }
  }

  private pushAll(): void {
    for (const id of [...this.panels.keys()]) {
      this.push(id);
    }
  }

  private push(collectionId: string): void {
    const panel = this.panels.get(collectionId);
    if (!panel) {
      return;
    }
    const col = this.store.rootOf(collectionId);
    if (!col) {
      panel.dispose(); // the collection was deleted
      return;
    }
    panel.title = `Environment: ${col.name}`;
    panel.webview.postMessage({ type: 'state', name: col.name, env: this.store.environmentOf(col.id) });
  }
}
