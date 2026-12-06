import * as vscode from 'vscode';
import * as os from 'os';
import { Store } from './storage';
import { RequestPanels } from './requestPanel';
import { SidebarProvider } from './sidebarProvider';
import { EnvPanels } from './envPanel';
import { warmMediaCache } from './util';

export function activate(ctx: vscode.ExtensionContext): void {
  warmMediaCache(ctx.extensionUri); // read the UI files now, not on the first click
  const log = vscode.window.createOutputChannel('Minnal Client');
  ctx.subscriptions.push(log);
  const store = new Store(ctx.globalStorageUri.fsPath);
  const panels = new RequestPanels(ctx, store, log);
  const sidebar = new SidebarProvider(ctx, store, panels);
  const envPanels = new EnvPanels(ctx, store);

  ctx.subscriptions.push(
    vscode.window.registerWebviewViewProvider(SidebarProvider.viewType, sidebar, {
      webviewOptions: { retainContextWhenHidden: true }
    }),

    vscode.commands.registerCommand('minnal.newRequest', () => panels.open(RequestPanels.blank())),

    vscode.commands.registerCommand('minnal.newCollection', async () => {
      const name = await vscode.window.showInputBox({ prompt: 'Collection name', placeHolder: 'e.g. User API' });
      if (name) {
        store.addCollection(name);
      }
    }),

    // Environments belong to a collection. From the right-click menu the collection is already known;
    // from the toolbar / command palette we ask which one (skipped when there is only one).
    vscode.commands.registerCommand('minnal.switchEnvironment', async (forCollectionId?: string) => {
      const { collections } = store.snapshot();
      if (!collections.length) {
        vscode.window.showInformationMessage('Create a collection first. Environments belong to a collection.');
        return;
      }
      let col = collections[0];
      const known = typeof forCollectionId === 'string' ? collections.find((c) => c.id === forCollectionId) : undefined;
      if (known) {
        col = known;
      } else if (collections.length > 1) {
        const pickedCol = await vscode.window.showQuickPick(
          collections.map((c) => ({ label: c.name, id: c.id, description: `${c.environments?.length ?? 0} environments` })),
          { placeHolder: 'Switch environment for which collection?' }
        );
        if (!pickedCol) {
          return;
        }
        col = collections.find((c) => c.id === pickedCol.id) ?? col;
      }
      const envs = col.environments ?? [];
      const items: (vscode.QuickPickItem & { id?: string })[] = [
        { label: 'No Environment', id: undefined, description: col.activeEnvId ? '' : 'active' },
        ...envs.map((e) => ({ label: e.name, id: e.id, description: e.id === col.activeEnvId ? 'active' : '' }))
      ];
      const pick = await vscode.window.showQuickPick(items, { placeHolder: `Active environment for "${col.name}"` });
      if (pick) {
        store.setActiveEnvironment(col.id, pick.id);
      }
    }),

    // ---- right-click menu on the sidebar ("webview/context" in package.json) ----
    // each command receives the data-vscode-context object of the row that was clicked: { id, folderId?, ... }
    vscode.commands.registerCommand('minnal.ctx.newRequest', (c: { id: string }) =>
      sidebar.handle({ type: 'newRequestIn', folderId: c.id })
    ),
    vscode.commands.registerCommand('minnal.ctx.newFolder', (c: { id: string }) =>
      sidebar.handle({ type: 'newFolder', parentId: c.id })
    ),
    vscode.commands.registerCommand('minnal.ctx.rename', (c: { id: string }) => sidebar.handle({ type: 'renameFolder', id: c.id })),
    vscode.commands.registerCommand('minnal.ctx.delete', (c: { id: string }) => sidebar.handle({ type: 'deleteFolder', id: c.id })),
    vscode.commands.registerCommand('minnal.ctx.environments', (c: { id: string }) => envPanels.open(c.id)),
    vscode.commands.registerCommand('minnal.ctx.switchEnvironment', (c: { id: string }) =>
      vscode.commands.executeCommand('minnal.switchEnvironment', c.id)
    ),
    vscode.commands.registerCommand('minnal.ctx.openRequest', (c: { id: string; folderId: string }) =>
      sidebar.handle({ type: 'open', kind: 'request', id: c.id, collectionId: c.folderId })
    ),
    vscode.commands.registerCommand('minnal.ctx.deleteRequest', (c: { id: string; folderId: string }) =>
      sidebar.handle({ type: 'deleteRequest', id: c.id, collectionId: c.folderId })
    ),

    // ---- export / import (JSON file) ----
    vscode.commands.registerCommand('minnal.exportAll', async () => {
      if (!store.snapshot().collections.length) {
        vscode.window.showInformationMessage('Nothing to export. Create a collection first.');
        return;
      }
      await exportToFile(store.exportCollections(), 'minnal-collections.json');
    }),
    vscode.commands.registerCommand('minnal.ctx.export', async (c: { id: string }) => {
      const col = store.findFolder(c.id);
      if (col) {
        await exportToFile(store.exportCollections([col.id]), `${col.name.replace(/[^\w.-]+/g, '_')}.minnal.json`);
      }
    }),
    vscode.commands.registerCommand('minnal.import', async () => {
      const picked = await vscode.window.showOpenDialog({
        canSelectMany: false,
        filters: { 'Minnal export (JSON)': ['json'] },
        openLabel: 'Import'
      });
      if (!picked?.length) {
        return;
      }
      try {
        const parsed = JSON.parse(Buffer.from(await vscode.workspace.fs.readFile(picked[0])).toString('utf8'));
        const list = Array.isArray(parsed) ? parsed : parsed?.collections;
        if (!Array.isArray(list)) {
          throw new Error('not a Minnal export file (no "collections" list)');
        }
        const { added, skipped } = store.importCollections(list);
        vscode.window.showInformationMessage(
          `Minnal import: ${added} added, ${skipped} already existed and were skipped.`
        );
      } catch (e) {
        vscode.window.showErrorMessage(`Minnal import failed: ${(e as Error).message}`);
      }
    }),

    vscode.commands.registerCommand('minnal.clearHistory', async () => {
      const ok = await vscode.window.showWarningMessage('Clear all request history?', { modal: true }, 'Clear');
      if (ok === 'Clear') {
        store.clearHistory();
      }
    })
  );
}

async function exportToFile(data: unknown, defaultName: string): Promise<void> {
  const base = vscode.workspace.workspaceFolders?.[0]?.uri ?? vscode.Uri.file(os.homedir());
  const target = await vscode.window.showSaveDialog({
    defaultUri: vscode.Uri.joinPath(base, defaultName),
    filters: { JSON: ['json'] },
    saveLabel: 'Export'
  });
  if (!target) {
    return;
  }
  await vscode.workspace.fs.writeFile(target, Buffer.from(JSON.stringify(data, null, 2), 'utf8'));
  vscode.window.showInformationMessage(
    `Exported to ${target.fsPath}. The file includes environment variables and auth values, so keep it private.`
  );
}

export function deactivate(): void {}
