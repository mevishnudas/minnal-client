import * as vscode from 'vscode';
import * as fs from 'fs';
import * as path from 'path';
import { randomUUID } from 'crypto';
import { Collection, Environment, Folder, HistoryEntry, SavedRequest } from './types';

export interface StoreData {
  collections: Collection[];
  history: HistoryEntry[];
  /** Legacy: environments used to be global. They now live on each collection (see migrateEnvironments). */
  environments?: Environment[];
  activeEnvId?: string;
}

/** Local JSON-file storage. Everything lives on this machine. */
export class Store {
  private data: StoreData = { collections: [], history: [], environments: [] };
  private readonly file: string;
  private readonly emitter = new vscode.EventEmitter<void>();
  readonly onDidChange = this.emitter.event;

  constructor(dir: string) {
    this.file = path.join(dir, 'minnal.json');
    try {
      this.data = { ...this.data, ...JSON.parse(fs.readFileSync(this.file, 'utf8')) };
    } catch {
      /* first run or unreadable file: start empty */
    }
    this.data.collections.forEach((c) => {
      this.normalize(c);
      c.environments = c.environments ?? [];
    });
    this.pruneSavedFromHistory();
    this.migrateEnvironments();
  }

  /**
   * Environments used to be global. Each existing collection now gets its own copy of them, so
   * nothing is lost and every project keeps working. If there are no collections yet, the old
   * environments wait and are handed to the first collection that is created.
   */
  private migrateEnvironments(): void {
    const legacy = this.data.environments ?? [];
    if (!legacy.length || !this.data.collections.length) {
      return;
    }
    for (const c of this.data.collections) {
      if (c.environments && c.environments.length) {
        continue;
      }
      const idMap: Record<string, string> = {};
      c.environments = legacy.map((e) => {
        const id = randomUUID();
        idMap[e.id] = id;
        return { ...JSON.parse(JSON.stringify(e)), id } as Environment;
      });
      if (this.data.activeEnvId && idMap[this.data.activeEnvId]) {
        c.activeEnvId = idMap[this.data.activeEnvId];
      }
    }
    this.data.environments = [];
    this.data.activeEnvId = undefined;
    this.save(true);
  }

  /** Activity only lists requests that are NOT saved in a collection. */
  private pruneSavedFromHistory(): void {
    const saved = new Set<string>();
    const walk = (list: Folder[]) =>
      list.forEach((f) => {
        f.requests.forEach((r) => saved.add(r.id));
        walk(f.folders);
      });
    walk(this.data.collections);
    this.data.history = this.data.history.filter((h) => !saved.has(h.request.id));
  }

  /** Older saves have no `folders` array. */
  private normalize(f: Folder): void {
    f.requests = f.requests ?? [];
    f.folders = f.folders ?? [];
    f.folders.forEach((x) => this.normalize(x));
  }

  private save(silent = false): void {
    try {
      fs.mkdirSync(path.dirname(this.file), { recursive: true });
      fs.writeFileSync(this.file, JSON.stringify(this.data, null, 2));
    } catch (e) {
      vscode.window.showErrorMessage(`Minnal Client: could not save data (${(e as Error).message})`);
    }
    if (!silent) {
      this.emitter.fire();
    }
  }

  snapshot(): StoreData {
    return this.data;
  }

  // ---- collections ----
  addCollection(name: string): Collection {
    const c: Collection = { id: randomUUID(), name, requests: [], folders: [], environments: [] };
    this.data.collections.push(c);
    this.migrateEnvironments(); // hands any leftover global environments to the first collection
    this.save();
    return c;
  }

  /** Finds a collection or any nested folder by id. */
  findFolder(id: string, list: Folder[] = this.data.collections): Folder | undefined {
    for (const f of list) {
      if (f.id === id) {
        return f;
      }
      const hit = this.findFolder(id, f.folders);
      if (hit) {
        return hit;
      }
    }
    return undefined;
  }

  addFolder(parentId: string, name: string): Folder | undefined {
    const parent = this.findFolder(parentId);
    if (!parent) {
      return undefined;
    }
    const f: Folder = { id: randomUUID(), name, requests: [], folders: [] };
    parent.folders.push(f);
    this.save();
    return f;
  }

  renameFolder(id: string, name: string): void {
    const f = this.findFolder(id);
    if (f) {
      f.name = name;
      this.save();
    }
  }

  /** Deletes a collection or a nested folder, with everything inside it. */
  deleteFolder(id: string): void {
    const remove = (list: Folder[]): boolean => {
      const i = list.findIndex((f) => f.id === id);
      if (i >= 0) {
        list.splice(i, 1);
        return true;
      }
      return list.some((f) => remove(f.folders));
    };
    if (remove(this.data.collections)) {
      this.save();
    }
  }

  private findRequestParent(reqId: string, list: Folder[] = this.data.collections): Folder | undefined {
    for (const f of list) {
      if (f.requests.some((r) => r.id === reqId)) {
        return f;
      }
      const hit = this.findRequestParent(reqId, f.folders);
      if (hit) {
        return hit;
      }
    }
    return undefined;
  }

  /** Id of the folder that currently holds a saved request, if it is saved. */
  folderOfRequest(reqId: string): string | undefined {
    return this.findRequestParent(reqId)?.id;
  }

  private locateFolder(
    id: string,
    list: Folder[] = this.data.collections,
    parent?: Folder
  ): { list: Folder[]; index: number; parent?: Folder } | undefined {
    for (let i = 0; i < list.length; i++) {
      if (list[i].id === id) {
        return { list, index: i, parent };
      }
      const hit = this.locateFolder(id, list[i].folders, list[i]);
      if (hit) {
        return hit;
      }
    }
    return undefined;
  }

  /**
   * Drag-and-drop move.
   * - `targetId` is a folder or a request, or '__root__' (top level, folders only).
   * - pos 'inside' puts the item at the end of the target folder; 'before'/'after' place it next to the target.
   * A folder can never be moved into itself or one of its own sub-folders.
   */
  moveItem(kind: 'request' | 'folder', id: string, targetId: string, pos: 'before' | 'after' | 'inside'): void {
    if (id === targetId) {
      return;
    }

    // source
    let srcList: any[];
    let srcIdx: number;
    let srcFolder: Folder | undefined;
    if (kind === 'request') {
      const p = this.findRequestParent(id);
      if (!p) {
        return;
      }
      srcList = p.requests;
      srcIdx = srcList.findIndex((r) => r.id === id);
    } else {
      const loc = this.locateFolder(id);
      if (!loc) {
        return;
      }
      srcList = loc.list;
      srcIdx = loc.index;
      srcFolder = loc.list[loc.index];
    }

    // destination
    let dstList: any[];
    let dstIdx: number;
    let container: Folder | undefined;
    const tFolder = targetId === '__root__' ? undefined : this.findFolder(targetId);

    if (targetId === '__root__') {
      if (kind !== 'folder') {
        return;
      }
      dstList = this.data.collections;
      dstIdx = dstList.length;
    } else if (tFolder) {
      if (pos === 'inside' || kind === 'request') {
        container = tFolder;
        dstList = kind === 'request' ? tFolder.requests : tFolder.folders;
        dstIdx = dstList.length;
      } else {
        const loc = this.locateFolder(targetId)!;
        container = loc.parent;
        dstList = loc.list;
        dstIdx = loc.index + (pos === 'after' ? 1 : 0);
      }
    } else {
      const parent = this.findRequestParent(targetId);
      if (!parent || kind !== 'request') {
        return;
      }
      container = parent;
      dstList = parent.requests;
      dstIdx = parent.requests.findIndex((r) => r.id === targetId) + (pos === 'after' ? 1 : 0);
    }

    // never nest a folder inside itself
    if (srcFolder && container && (container.id === id || this.findFolder(container.id, srcFolder.folders))) {
      return;
    }

    const [item] = srcList.splice(srcIdx, 1);
    if (srcList === dstList && srcIdx < dstIdx) {
      dstIdx--;
    }
    dstList.splice(dstIdx, 0, item);
    this.save();
  }

  /** Every collection and folder as a "Project / Login" path, for pickers. */
  folderPaths(): { id: string; path: string }[] {
    const out: { id: string; path: string }[] = [];
    const walk = (list: Folder[], prefix: string) => {
      for (const f of list) {
        const p = prefix ? `${prefix} / ${f.name}` : f.name;
        out.push({ id: f.id, path: p });
        walk(f.folders, p);
      }
    };
    walk(this.data.collections, '');
    return out;
  }

  upsertRequest(collectionId: string, req: SavedRequest): void {
    const col = this.findFolder(collectionId);
    if (!col) {
      return;
    }
    const copy: SavedRequest = JSON.parse(JSON.stringify(req));
    const i = col.requests.findIndex((r) => r.id === copy.id);
    if (i >= 0) {
      col.requests[i] = copy;
    } else {
      col.requests.push(copy);
    }
    // once saved, a request leaves Activity (which only shows unsaved requests)
    this.data.history = this.data.history.filter((h) => h.request.id !== copy.id);
    this.save();
  }

  /** Renames a saved request. Returns the updated request, or undefined if it isn't saved. */
  renameRequest(requestId: string, name: string): SavedRequest | undefined {
    const r = this.findRequestParent(requestId)?.requests.find((x) => x.id === requestId);
    if (r) {
      r.name = name;
      this.save();
    }
    return r;
  }

  deleteRequest(collectionId: string, requestId: string): void {
    const col = this.findFolder(collectionId);
    if (col) {
      col.requests = col.requests.filter((r) => r.id !== requestId);
      this.save();
    }
  }

  // ---- export / import ----

  /** Collections as a portable JSON document. No ids given = every collection. */
  exportCollections(ids?: string[]): { minnal: number; exportedAt: string; collections: Collection[] } {
    const list = ids ? this.data.collections.filter((c) => ids.includes(c.id)) : this.data.collections;
    return { minnal: 1, exportedAt: new Date().toISOString(), collections: JSON.parse(JSON.stringify(list)) };
  }

  /**
   * Merges imported collections into the store. Anything whose id already exists is skipped and
   * left untouched; new requests, folders, environments and collections are added. Ids are kept,
   * so importing the same file twice changes nothing the second time.
   */
  importCollections(incoming: unknown): { added: number; skipped: number } {
    const stats = { added: 0, skipped: 0 };
    const isObj = (x: unknown): x is Record<string, any> => !!x && typeof x === 'object' && !Array.isArray(x);

    const mergeFolder = (target: Folder, src: Folder, root: boolean): void => {
      for (const r of src.requests ?? []) {
        if (!isObj(r) || typeof r.id !== 'string') {
          continue;
        }
        if (target.requests.some((x) => x.id === r.id)) {
          stats.skipped++;
        } else {
          target.requests.push(r as SavedRequest);
          stats.added++;
        }
      }
      for (const f of src.folders ?? []) {
        if (!isObj(f) || typeof f.id !== 'string') {
          continue;
        }
        const existing = target.folders.find((x) => x.id === f.id);
        if (existing) {
          stats.skipped++;
          mergeFolder(existing, f as Folder, false);
        } else {
          this.normalize(f as Folder);
          target.folders.push(f as Folder);
          stats.added++;
        }
      }
      if (root) {
        target.environments = target.environments ?? [];
        for (const e of src.environments ?? []) {
          if (!isObj(e) || typeof e.id !== 'string') {
            continue;
          }
          if (target.environments.some((x) => x.id === e.id)) {
            stats.skipped++;
          } else {
            target.environments.push(e as Environment);
            stats.added++;
          }
        }
        if (!target.activeEnvId && src.activeEnvId && target.environments.some((e) => e.id === src.activeEnvId)) {
          target.activeEnvId = src.activeEnvId;
        }
      }
    };

    for (const c of Array.isArray(incoming) ? incoming : []) {
      if (!isObj(c) || typeof c.id !== 'string' || typeof c.name !== 'string') {
        continue;
      }
      const existing = this.data.collections.find((x) => x.id === c.id);
      if (existing) {
        stats.skipped++;
        mergeFolder(existing, c as Folder, true);
      } else {
        const col = c as Folder;
        this.normalize(col);
        col.environments = col.environments ?? [];
        this.data.collections.push(col);
        stats.added++;
      }
    }
    if (stats.added) {
      this.pruneSavedFromHistory();
      this.save();
    }
    return stats;
  }

  // ---- history ----
  addHistory(req: SavedRequest, status?: number, timeMs?: number): void {
    const limit = vscode.workspace.getConfiguration('minnal').get<number>('historyLimit', 200);
    // one entry per request: re-sending moves it to the top instead of adding a duplicate
    this.data.history = this.data.history.filter((h) => h.request.id !== req.id);
    this.data.history.unshift({
      id: randomUUID(),
      time: Date.now(),
      request: JSON.parse(JSON.stringify(req)),
      status,
      timeMs
    });
    this.data.history.length = Math.min(this.data.history.length, Math.max(1, limit));
    this.save();
  }

  /** Removes one request (and all its earlier sends) from Activity. */
  deleteHistoryByRequest(requestId: string): void {
    this.data.history = this.data.history.filter((h) => h.request.id !== requestId);
    this.save();
  }

  clearHistory(): void {
    this.data.history = [];
    this.save();
  }

  // ---- environments (they belong to a top-level collection, not to the whole app) ----

  /** The top-level collection that contains this collection / folder id. */
  rootOf(folderId: string | undefined): Folder | undefined {
    if (!folderId) {
      return undefined;
    }
    return this.data.collections.find((c) => c.id === folderId || !!this.findFolder(folderId, c.folders));
  }

  envsOf(collectionId: string): Environment[] {
    return this.rootOf(collectionId)?.environments ?? [];
  }

  /**
   * A collection has exactly one environment. Returns it, creating an empty one the first time.
   * If older data holds several, the one that was active (else the first) is the one in use.
   */
  environmentOf(collectionId: string): Environment | undefined {
    const col = this.rootOf(collectionId);
    if (!col) {
      return undefined;
    }
    col.environments = col.environments ?? [];
    let env = col.environments.find((e) => e.id === col.activeEnvId) ?? col.environments[0];
    if (!env) {
      env = { id: randomUUID(), name: 'Environment', variables: [] };
      col.environments.push(env);
      col.activeEnvId = env.id;
      this.save(true);
    } else if (col.activeEnvId !== env.id) {
      col.activeEnvId = env.id;
      this.save(true);
    }
    return env;
  }

  /** `silent` skips the change event so the sidebar editor keeps focus while typing. */
  saveEnvironment(collectionId: string, env: Environment, silent = false): void {
    const list = this.rootOf(collectionId)?.environments;
    const i = list ? list.findIndex((e) => e.id === env.id) : -1;
    if (list && i >= 0) {
      list[i] = env;
      this.save(silent);
    }
  }

  /**
   * Variables for a request: the active environment of the collection it lives in.
   * `folderId` is the folder / collection holding the request. Unsaved requests have no environment.
   */
  activeVars(folderId: string | undefined): Record<string, string> {
    const col = this.rootOf(folderId);
    const env = col?.environments?.find((e) => e.id === col.activeEnvId) ?? col?.environments?.[0];
    const vars: Record<string, string> = {};
    for (const v of env?.variables ?? []) {
      if (v.enabled && v.key) {
        vars[v.key] = v.value;
      }
    }
    return vars;
  }
}
