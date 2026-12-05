# Minnal Client — Project Specification

> *Minnal* (മിന്നൽ) means "lightning" in Malayalam. Minnal Client is a fast, lightweight REST API client that lives inside VS Code.

---

## 1. Overview

**Goal:** Let developers design, send, inspect and save HTTP/REST requests without leaving VS Code.

**Principles**
- Fast to open, fast to send. Minimal startup cost: lazy activation, no background work until the user opens the view or runs a command.
- Fully local: everything runs on the user's machine. There is no backend server, no cloud service, no account, no telemetry and no external API dependency. The only network traffic is the requests the user chooses to send.
- Works fully offline (except for the API calls being tested).
- Zero running cost: nothing to host or pay for, so the project has no infrastructure cost.
- All data stored on disk as plain files.
- Native feel: uses VS Code theming, icons, keybindings and webview UI.
- Git-friendly: collections stored as plain JSON files that can be committed.

**Pricing:** 100% free, with no limits. There is no paid tier, no feature gating, no request or collection caps, no account or login, and no license keys. Every feature listed in this spec is available to everyone.

**Non-goals (v1)**
- Team sync / cloud workspace
- Mock servers, load testing, monitors
- WebSocket / gRPC (planned for later versions)

---

## 2. Target Users

- Backend and full-stack developers testing APIs during development
- Frontend developers inspecting API responses
- Students learning REST

---

## 3. Tech Stack

| Area | Choice |
|---|---|
| Language | TypeScript |
| Extension host | VS Code Extension API (`engines.vscode` ≥ 1.85) |
| Bundler | esbuild |
| UI | Webview (React + Vite, or plain TS + HTML for lighter weight) |
| UI styling | VS Code CSS variables (`--vscode-*`), `@vscode/webview-ui-toolkit` alternative: custom components |
| HTTP engine | Node `undici` (or `axios`) running in the extension host |
| Storage | JSON files via `vscode.workspace.fs` + `ExtensionContext.globalState` |
| Testing | `@vscode/test-electron`, Vitest/Jest for core logic |
| Packaging | `vsce` |

---

## 4. Architecture

```
┌─────────────────────────── VS Code ───────────────────────────┐
│                                                               │
│  Activity Bar ──► Sidebar Webview/TreeView (Collections,      │
│                   History, Environments)                      │
│                                                               │
│  Editor Area  ──► Request Panel (Webview)                     │
│                       │  postMessage                          │
│                       ▼                                       │
│  Extension Host (Node)                                        │
│    ├─ RequestRunner     (build + send HTTP, timing, redirects)│
│    ├─ VariableResolver  ({{var}} substitution)                │
│    ├─ AuthManager       (Basic, Bearer, API Key, OAuth2)      │
│    ├─ StorageService    (collections, envs, history)          │
│    ├─ Importers/Exporters (Postman, OpenAPI, cURL)            │
│    ├─ CodeGenerator     (cURL, fetch, axios, Python, ...)     │
│    └─ TestRunner        (assertions on response)              │
└───────────────────────────────────────────────────────────────┘
```

**Rule:** the webview never makes network calls. It sends messages to the extension host, which runs the request and returns the response. This avoids CORS issues and keeps secrets out of the UI layer.

### Suggested folder structure

```
minnal-client/
├─ src/
│  ├─ extension.ts            # activate/deactivate, command registration
│  ├─ commands/
│  ├─ core/
│  │  ├─ requestRunner.ts
│  │  ├─ variableResolver.ts
│  │  ├─ auth/
│  │  ├─ assertions.ts
│  │  └─ codegen/
│  ├─ storage/
│  │  ├─ collectionStore.ts
│  │  ├─ environmentStore.ts
│  │  └─ historyStore.ts
│  ├─ importers/              # postman.ts, openapi.ts, curl.ts
│  ├─ views/
│  │  ├─ sidebarProvider.ts
│  │  └─ requestPanel.ts
│  └─ types/
├─ webview/                   # React/Vite UI source
│  ├─ src/
│  └─ vite.config.ts
├─ media/                     # icons, logo
├─ test/
├─ package.json
├─ tsconfig.json
├─ esbuild.js
├─ README.md
└─ CHANGELOG.md
```

---

## 5. Features

### 5.1 MVP (v0.1)

| # | Feature | Details |
|---|---|---|
| 1 | **Send requests** | Methods: GET, POST, PUT, PATCH, DELETE, HEAD, OPTIONS. URL bar, send button, cancel in-flight request. |
| 2 | **Query params** | Key/value table with enable/disable checkboxes, synced with URL. |
| 3 | **Headers** | Key/value table with enable/disable. **Autocomplete:** header names (Accept, Authorization, Content-Type, Cache-Control, …) and per-header value suggestions (e.g. Content-Type → `application/json`, Accept-Encoding → `gzip, deflate, br`). A note lists the headers sent automatically (`User-Agent`, `Accept`, and `Content-Type` from the body). |
| 4 | **Body** | `none`, `JSON`, `Text`, `XML`, `form-urlencoded`, `multipart/form-data`, `binary`. **Form** mode is split into two sections: **Fields** (normal text inputs) on top and **Files** below. Each file row has a field name and a **Choose…** button that opens the native file picker. File paths may contain `{{variables}}`. The filename and content type are sent automatically. An unreadable file shows a clear error instead of sending. Form-encode mode has no files section. **Binary** mode sends one chosen file as the entire body (its size is shown). A **Content-Type hint** under the body types shows which type will be sent (automatic, or your own header if you set one). **Format JSON / Format XML** button re-indents the body and reports invalid input. |
| 5 | **Response viewer** | Status code and text, time, size, headers, cookies. **Live timer:** the Time field counts up from the moment Send is clicked and is replaced by the exact measured time when the response arrives (shown in `ms`, or in seconds from 1 s). Status shows "Sending…" meanwhile. Body tabs: Pretty / Raw / Preview (HTML, image). JSON syntax highlight. |
| 6 | **Collections** | Collections hold **nested folders** to any depth (e.g. `MyProject → Login`, `MyProject → Dashboard`). Per-folder actions: new request here, new subfolder, rename, delete. **Drag and drop, any to any** (see 5.1.1). |
| 7 | **Environments (per collection)** | Environments belong to a top-level collection (project), not to the whole app. Each collection has its own environments and its own active one. A request uses the active environment of the collection it is saved in, including requests in nested folders. `{{variable}}` substitution in URL, headers, body, auth. The Env tab has a collection selector. Unsaved requests have no environment, and an unresolved `{{variable}}` in the URL gives a clear error naming it. Dragging a folder to another collection switches it to that collection's environment. Environments from older versions were global; they are copied into every existing collection on first start. |
| 8 | **History (Activity tab)** | Automatic log of requests that are **not saved to a collection**. Saved requests never appear here: saving a request removes it from Activity, and sending a saved request is not logged. Click an entry to reopen it. Hover an entry to delete it individually, or use **Clear all**. Capped by `minnal.historyLimit`. |
| 8a | **Search** | A search box at the top of both **Activity** and **Collections** (each keeps its own query). Multiple words must all match; each word is checked against the method, name and URL of a request. In Collections, a folder whose name matches shows all its contents, otherwise only the matching requests and the folders leading to them are shown (expanded automatically). Matches are highlighted, and a clear (×) button resets the search. |
| 9 | **Sidebar** | Activity bar icon with Activity / Collections tabs. There is no Env tab: environments are managed from a collection's right-click menu. |
| 10 | **Multiple tabs** | Several request tabs open at once. |

#### 5.1.1 Drag and drop in Collections

Requests and folders (including whole collections) can be dragged to any other place in the tree.

| Drop on | Result |
|---|---|
| Middle of a folder or collection | Moves inside it (appended at the end); the folder expands. |
| Top / bottom edge of a folder (outer quarters) | Places the dragged folder before / after it, so folders and collections can be reordered. |
| Top / bottom half of a request | Places the dragged request before / after it. This reorders within a folder and also moves between folders. |
| "Drop here" zone at the bottom of the list (visible while dragging) | Promotes a folder to a top-level collection. |

Rules:
- A folder can never be moved into itself or into one of its own sub-folders (the drop is shown as not allowed).
- A request cannot be placed at the top level; it must live in a folder.
- A visual indicator shows the landing spot: a line for before / after, a highlighted box for "inside", and the dragged item is dimmed.
- If a request open in a tab is moved, saving it later saves into its current folder (no duplicate in the old one).

### 5.2 v0.2

| # | Feature | Details |
|---|---|---|
| 11 | **Authentication** | None, Basic, Bearer, API Key (header/query), OAuth 2.0 (auth code + client credentials). |
| 12 | **Import / Export** | Import Postman v2.1 collections, OpenAPI 3 / Swagger, cURL commands. Export collection as JSON. |
| 13 | **Code generation** | cURL, JavaScript (fetch/axios), Python (requests), Node, Java, Go, PHP, C#. Copy to clipboard. |
| 14 | **Assertions / tests** | Declarative checks: status equals, header contains, JSON path equals, response time < N. Pass/fail summary. |
| 15 | **Variable extraction** | Save a value from a response (JSON path) into an environment variable. |
| 16 | **Cookie jar** | Automatic cookie storage per domain; view and clear. |
| 17 | **Settings** | Timeout, follow redirects, SSL verification toggle, proxy, default headers. |

### 5.3 v0.3 and beyond

- GraphQL editor (query, variables, schema introspection)
- Pre-request and post-response scripts (sandboxed JS)
- Collection runner (run all requests in order, with report)
- WebSocket and Server-Sent Events client
- gRPC support
- Global and collection-level variables, dynamic variables (`{{$guid}}`, `{{$timestamp}}`, `{{$randomInt}}`)
- Response diffing, saved response examples
- Secret variables stored via `vscode.SecretStorage`
- Workspace-scoped collections committed to the repo (`.minnal/` folder)

### 5.4 Implementation status

| Area | Status |
|---|---|
| All HTTP methods, cancel, timeout, redirects setting | Built |
| Query params (synced with URL), headers | Built |
| Body: none / JSON / XML / Text / Form (Fields + Files) / Form-encode / Binary | Built |
| Header name and value autocomplete, Content-Type hint, Format JSON / XML | Built |
| Auth: Basic, Bearer, API Key | Built |
| Auth: OAuth 2.0 | Planned |
| Response: status, size, **live timer**, pretty JSON, headers, cookies, image preview | Built |
| Tests tab with assertions and Results tab | Built |
| Collections with **nested folders**, rename, delete | Built |
| **Drag and drop** (any to any) | Built |
| Environments per collection, with `{{variables}}` and dynamic `{{$guid}}`, `{{$timestamp}}`, `{{$randomInt}}` | Built |
| History (Activity tab) | Built |
| Import (Postman / OpenAPI / cURL), export | Planned |
| Code generation | Planned |
| Variable extraction, cookie jar, SSL toggle, proxy | Planned |

---

## 6. UI Specification

### 6.1 Sidebar (Activity Bar view container)
```
MINNAL CLIENT
├─ ▸ Collections
│    └─ ▾ MyProject                 (hover: 📄 new request · 📁 new folder · ✎ rename · × delete)
│         ├─ ▾ Login
│         │    ├─ POST Sign in
│         │    └─ POST Refresh token
│         ├─ ▸ Dashboard
│         └─ GET  Health check
├─ ▸ History
│    └─ GET  https://api.example.com/users   (2m ago)
```
- Title-bar actions: New Request, New Collection, Switch Environment, Clear History.
- Right-click a collection: New Request, New Folder, **Environments…** (opens an editor tab to add/edit/delete environments and pick the active one), Switch Environment…, Rename, Delete. Folders get the same menu minus the environment items; requests get Open / Delete Request.
- Per-folder hover actions: New request here, New subfolder, Rename, Delete (asks first, deletes everything inside).
- Move items by drag and drop (see 5.1.1).
- Later: Duplicate, Copy as cURL, Import.

### 6.2 Request panel (editor tab)
```
┌───────────────────────────────────────────────────────────┐
│ [GET ▾] [ {{baseUrl}}/users?page=1            ] [ Send ]  │
├───────────────────────────────────────────────────────────┤
│ Params | Headers | Auth | Body | Tests | Settings         │
│ ┌───────────────────────────────────────────────────────┐ │
│ │ ☑ key        value        description                 │ │
│ └───────────────────────────────────────────────────────┘ │
├───────────────────────────────────────────────────────────┤
│ Status: 200 OK   Time: 142 ms   Size: 1.2 KB              │
│ Body | Headers | Cookies | Test Results                   │
│ ┌───────────────────────────────────────────────────────┐ │
│ │ { "id": 1, "name": "Vishnu" }                         │ │
│ └───────────────────────────────────────────────────────┘ │
└───────────────────────────────────────────────────────────┘
```
- Request and response areas are in a resizable split (vertical or horizontal).
- Status badge colors: 2xx green, 3xx blue, 4xx orange, 5xx red.
- Fully respects light, dark and high-contrast themes.

### 6.3 Editor features
- Body and response use the **Monaco editor** (JSON/XML/HTML highlighting, folding, search).
- `{{variable}}` highlighted; hover shows resolved value; unresolved variables flagged.

---

## 7. Data Models

```ts
type HttpMethod = 'GET'|'POST'|'PUT'|'PATCH'|'DELETE'|'HEAD'|'OPTIONS';

interface KeyValue {
  key: string;
  value: string;
  enabled: boolean;
  description?: string;
  type?: 'text'|'file';   // form-data rows only: 'file' sends the file at filePath
  filePath?: string;
}

interface RequestBody {
  mode: 'none'|'json'|'text'|'xml'|'form-urlencoded'|'form-data'|'binary';
  raw?: string;
  form?: KeyValue[];       // text rows and file rows live in one list; the UI shows them as Fields / Files
  binaryPath?: string;
}

interface AuthConfig {
  type: 'none'|'basic'|'bearer'|'apikey'|'oauth2';
  basic?: { username: string; password: string };
  bearer?: { token: string };
  apikey?: { key: string; value: string; in: 'header'|'query' };
  oauth2?: { grantType: string; authUrl?: string; tokenUrl: string;
             clientId: string; clientSecret?: string; scope?: string };
}

interface Assertion {
  id: string;
  type: 'status'|'header'|'jsonpath'|'responseTime'|'bodyContains';
  target?: string;
  operator: 'equals'|'notEquals'|'contains'|'lessThan'|'greaterThan'|'exists';
  expected?: string | number;
}

interface SavedRequest {
  id: string;
  name: string;
  method: HttpMethod;
  url: string;
  params: KeyValue[];
  headers: KeyValue[];
  body: RequestBody;
  auth: AuthConfig;
  assertions: Assertion[];
  settings?: { timeoutMs?: number; followRedirects?: boolean; verifySsl?: boolean };
}

// A top-level Folder is a "Collection" (e.g. a project). Folders nest to any depth.
interface Folder  { id: string; name: string; requests: SavedRequest[]; folders: Folder[] }
type Collection = Folder;   // later: variables?: KeyValue[]; auth?: AuthConfig

interface Environment {
  id: string;
  name: string;
  variables: (KeyValue & { secret?: boolean })[];
}

interface ResponseData {
  status: number;
  statusText: string;
  headers: Record<string, string | string[]>;
  bodyBase64: string;
  contentType?: string;
  timeMs: number;
  sizeBytes: number;
  cookies: { name: string; value: string; domain?: string; path?: string }[];
  error?: string;
}

interface HistoryEntry { id: string; timestamp: number; request: SavedRequest; response?: Pick<ResponseData,'status'|'timeMs'|'sizeBytes'> }
```

---

## 8. Storage

| Data | Location | Format |
|---|---|---|
| Collections | `<globalStorage>/collections/*.json` (default) or `<workspace>/.minnal/collections/*.json` (opt-in) | JSON |
| Environments | `<globalStorage>/environments.json` | JSON |
| History | `<globalStorage>/history.json` (capped, default 200 entries) | JSON |
| Secrets (tokens, passwords) | `vscode.SecretStorage` | Encrypted by VS Code |
| UI state (active env, open tabs) | `ExtensionContext.workspaceState` | — |

Setting `minnal.storageLocation`: `"global"` (default) or `"workspace"`.

---

## 9. Message Protocol (Webview ⇄ Extension Host)

| Direction | Message `type` | Payload |
|---|---|---|
| WV → EXT | `sendRequest` | `SavedRequest` (unresolved) |
| WV → EXT | `cancelRequest` | `requestId` |
| WV → EXT | `saveRequest` | `{ collectionId, folderId?, request }` |
| WV → EXT | `generateCode` | `{ request, language }` |
| WV → EXT | `importFile` | `{ kind, path }` |
| EXT → WV | `response` | `ResponseData` |
| EXT → WV | `testResults` | `{ assertionId, passed, message }[]` |
| EXT → WV | `stateUpdate` | collections / envs / history snapshot |
| EXT → WV | `loadRequest` | `SavedRequest` |

---

## 10. Commands (`package.json` → `contributes.commands`)

| Command ID | Title |
|---|---|
| `minnal.newRequest` | Minnal: New Request |
| `minnal.newCollection` | Minnal: New Collection |
| `minnal.sendRequest` | Minnal: Send Request |
| `minnal.switchEnvironment` | Minnal: Switch Environment |
| `minnal.importCollection` | Minnal: Import Collection |
| `minnal.exportCollection` | Minnal: Export Collection |
| `minnal.copyAsCurl` | Minnal: Copy as cURL |
| `minnal.clearHistory` | Minnal: Clear History |
| `minnal.openSettings` | Minnal: Open Settings |

**Keybindings (defaults):** `Ctrl+Enter` / `Cmd+Enter` send request, `Ctrl+Alt+N` new request, `Ctrl+S` save request (when panel focused).

---

## 11. Configuration (`contributes.configuration`)

| Setting | Type | Default | Description |
|---|---|---|---|
| `minnal.requestTimeout` | number | `30000` | Timeout in ms |
| `minnal.followRedirects` | boolean | `true` | Follow HTTP redirects |
| `minnal.sslVerification` | boolean | `true` | Verify TLS certificates |
| `minnal.proxy` | string | `""` | HTTP(S) proxy URL |
| `minnal.historyLimit` | number | `200` | Max history entries |
| `minnal.storageLocation` | enum | `global` | `global` or `workspace` |
| `minnal.responseLayout` | enum | `vertical` | `vertical` or `horizontal` split |
| `minnal.defaultHeaders` | object | `{}` | Headers added to every request |

---

## 12. Request Execution Flow

1. User clicks **Send** → webview posts `sendRequest`.
2. `VariableResolver` substitutes `{{vars}}` (order: request-level > collection > environment > global).
3. `AuthManager` injects auth headers/params.
4. `RequestRunner` builds the request (body encoding, multipart, cookies) and sends it, recording start/end time.
5. Response is captured (status, headers, body, cookies, size, time).
6. `TestRunner` evaluates assertions.
7. History entry is saved; response and test results are posted back to the webview.
8. Errors (DNS, timeout, TLS, refused) are returned as `ResponseData.error` with a readable message.

---

## 13. Security & Privacy

- No telemetry, analytics or update pings. Nothing leaves the machine except the requests the user sends.
- Secrets and tokens stored in `SecretStorage`, never written to exported collections.
- Strict webview Content Security Policy, with `localResourceRoots` restricted to the extension's `media` and `dist` folders.
- Warn before disabling SSL verification.
- Sanitise all rendered HTML in the Preview tab (sandboxed iframe).

---

## 14. Performance Targets

- Activation time under 100 ms (lazy: `onView:minnal.sidebar`, `onCommand:*`).
- Webview first paint under 500 ms.
- Handle responses up to 10 MB smoothly; larger ones show a "download / open in editor" prompt.
- Bundle size of extension host code under 1 MB.

---

## 15. Testing Strategy

- **Unit:** variable resolution, assertion engine, importers, code generators (Vitest/Jest).
- **Integration:** `RequestRunner` against a local test server (e.g. `express` fixture).
- **E2E:** `@vscode/test-electron` for commands and activation.
- **Manual checklist** before each release (all body types, auth modes, import formats, light/dark themes).

---

## 16. Milestones

| Milestone | Scope | Outcome |
|---|---|---|
| **M0 – Scaffold** | `yo code` project, esbuild, webview "hello world", sidebar view | Extension runs in Extension Development Host |
| **M1 – Core request** | URL bar, method, params, headers, JSON body, send, response viewer | Can call an API and see the result |
| **M2 – Persistence** | Collections, save/load, history, tabs | Requests survive restarts |
| **M3 – Environments** | Variables, env switcher, `{{}}` highlighting | MVP complete → **v0.1 release** |
| **M4 – Auth & bodies** | All auth types, form-data, binary, cookies | |
| **M5 – Import/export & codegen** | Postman, OpenAPI, cURL, code snippets | |
| **M6 – Tests** | Assertions, variable extraction | **v0.2 release** |
| **M7 – Polish** | Icons, README with GIFs, settings, a11y, Marketplace publish | |

---

## 17. Publishing

- Publisher ID: *(to be created on the VS Code Marketplace)*
- Extension ID: `minnal-client`
- Category: `Testing`, `Other`
- Keywords: `rest`, `api`, `http`, `client`, `postman`, `graphql`
- Package: `vsce package` → `minnal-client-x.y.z.vsix`; publish with `vsce publish`
- Also publish to **Open VSX** for VSCodium users.
- License: MIT (suggested), free and open source with no paid tier

---

## 18. Open Questions

1. React webview vs. plain TypeScript webview (React is faster to build; plain is lighter).
2. Should workspace-scoped storage be the default so collections are committed with the project?
3. Scripting sandbox approach for pre-request scripts (`vm2` is deprecated; consider `isolated-vm` or a restricted `node:vm`).

---

## 19. References

- VS Code Extension API: https://code.visualstudio.com/api
- Webview guide: https://code.visualstudio.com/api/extension-guides/webview
- Postman Collection v2.1 schema: https://schema.postman.com
- OpenAPI Specification: https://spec.openapis.org
