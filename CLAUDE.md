# Minnal Client

Free, fully local REST API client for VS Code. Full feature list and data models: [SPEC.md](SPEC.md) (read only the section you need, it is long).

## Commands
- `npm run compile` builds `src/*.ts` to `out/`. Required after any change in `src/`.
- `npm run watch` rebuilds on save.
- F5 runs the extension in a dev window (it compiles first). "Reload Window" does NOT recompile.
- `npx vsce package` makes the `.vsix`.
- Changes in `media/` (JS/CSS) need no compile, only a window reload. The files are embedded into each webview page and cached in memory at activation (`src/util.ts`), so reopening a tab is not enough.
- Open-time timing is written to Output > "Minnal Client" (click to extension, panel created, page drawn). Check it first when someone reports a slow open.
- No test framework yet. Check webview scripts with `node --check media/<file>.js`.

## Layout
- `src/extension.ts`: activation, commands (new request/collection, switch env, clear history).
- `src/storage.ts`: `Store`, one JSON file `minnal.json` in the extension's global storage. Collections, nested folders, history, environments, move logic.
- `src/runner.ts`: sends the HTTP request (Node `fetch`), `{{var}}` resolution, auth, bodies incl. multipart files, assertions.
- `src/requestPanel.ts`: one webview tab per request. Contains the HTML skeleton, send/save/cancel/pickFile handling.
- `src/sidebarProvider.ts`: sidebar webview and its messages (open, move, rename, delete, env, history).
- `src/envPanel.ts` + `media/env.*`: the Environments editor tab, opened from a collection's right-click menu (no Env tab in the sidebar).
- `src/types.ts`, `src/util.ts` (webview HTML + CSP builder).
- `media/`: plain JS/CSS webviews, no framework, no bundler. `common.js` (shared `kvTable`, `esc`), `request.*`, `sidebar.*`.

## Rules
- Fully local. No telemetry, no backend, no network calls except the requests the user sends. Everything is free, no paid tiers or limits.
- The webview never makes network calls. It posts messages to the extension host, which runs the request. One exception: the HTML response Preview (a no-permission sandboxed iframe) may load http(s) images (`remoteImages` in the request panel's CSP). Scripts, styles, fonts and frames stay blocked.
- Webviews are plain scripts (no modules, no `import`). Keep a strict CSP: scripts come from `media/` with a nonce, no inline handlers.
- Escape all user text with `esc()` / `escAttr()` before putting it into `innerHTML`.
- Data model: a top-level `Folder` is a "collection"; folders nest (`requests[]` + `folders[]`). Form body rows are one `body.form` list; rows with `type: 'file'` are shown in the Files section.
- Environments belong to a top-level collection (`Folder.environments` / `activeEnvId`), not global. A request's variables come from `store.activeVars(folderId)`, which walks up to the top-level collection. Unsaved requests have no environment. Edited via right-click collection → Environments…. Old global environments are migrated into each collection on load.
- Activity tab = recent requests that are NOT saved in a collection. Saving a request removes it from history, and sending a saved request is not logged.
- Right-click menus use `data-vscode-context` on rows + `webview/context` menus and hidden `minnal.ctx.*` commands in package.json (they call `SidebarProvider.handle`).
- Sidebar re-renders on every store change; keep typing focus (search box, env editor) in mind when changing `render()`.

## Gotchas
- Windows machine, shell is bash/PowerShell. Use forward slashes in bash.
- `retainContextWhenHidden` is on for panels and the sidebar, so webview state survives tab switches.
- Pending work: import/export (Postman, OpenAPI, cURL), code generation, OAuth 2, SSL toggle, cookie jar. See status table in SPEC.md section 5.4.
