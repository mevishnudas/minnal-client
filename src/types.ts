export type Method = 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE' | 'HEAD' | 'OPTIONS';

export interface KV {
  key: string;
  value: string;
  enabled: boolean;
  /** Form-data rows only: 'file' sends the file at `filePath` instead of `value`. */
  type?: 'text' | 'file';
  filePath?: string;
}

export interface Body {
  mode: 'none' | 'json' | 'xml' | 'text' | 'form' | 'urlencoded' | 'binary';
  raw: string;
  form: KV[];
  /** Binary mode: the file whose bytes are the whole request body. */
  binaryPath?: string;
}

export interface Auth {
  type: 'none' | 'basic' | 'bearer' | 'apikey';
  username: string;
  password: string;
  token: string;
  keyName: string;
  keyValue: string;
  keyIn: 'header' | 'query';
}

export interface Assertion {
  id: string;
  type: 'status' | 'time' | 'header' | 'body' | 'json';
  target: string;
  op: 'equals' | 'contains' | 'lt' | 'gt' | 'exists';
  expected: string;
}

export interface SavedRequest {
  id: string;
  name: string;
  method: Method;
  url: string;
  params: KV[];
  headers: KV[];
  body: Body;
  auth: Auth;
  tests: Assertion[];
  /** Per request override of the minnal.followRedirects setting. Unset = follow the setting. */
  followRedirects?: boolean;
}

/** A folder holds requests and further folders. A top-level folder is a "collection" (e.g. a project). */
export interface Folder {
  id: string;
  name: string;
  requests: SavedRequest[];
  folders: Folder[];
  /** Top-level collections only: their own environments, used by every request inside them. */
  environments?: Environment[];
  /** Top-level collections only: the environment that is switched on for this collection. */
  activeEnvId?: string;
}

export type Collection = Folder;

export interface Environment {
  id: string;
  name: string;
  variables: KV[];
}

export interface HistoryEntry {
  id: string;
  time: number;
  request: SavedRequest;
  status?: number;
  timeMs?: number;
}

export interface Cookie {
  name: string;
  value: string;
  attrs: string;
}

export interface ResponseData {
  status: number;
  statusText: string;
  headers: [string, string][];
  cookies: Cookie[];
  body: string;
  contentType: string;
  isBinary: boolean;
  imageBase64?: string;
  sizeBytes: number;
  /** Final URL after redirects; the HTML preview resolves relative image paths against it. */
  url?: string;
  /** Redirects that were followed to reach this response, in order. */
  redirects?: { status: number; from: string; to: string }[];
  /** Suggested file name for Download (binary and image responses). */
  fileName?: string;
  /** Raw bytes, kept on the extension host for Download. Never sent to the webview. */
  bytes?: Buffer;
  timeMs: number;
  error?: string;
}

export interface TestResult {
  id: string;
  label: string;
  passed: boolean;
  message: string;
}
