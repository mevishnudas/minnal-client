import { randomUUID } from 'crypto';
import { promises as fs } from 'fs';
import * as path from 'path';
import { Assertion, Cookie, ResponseData, SavedRequest, TestResult } from './types';

export interface RunOptions {
  timeoutMs: number;
  followRedirects: boolean;
}

const MIME: Record<string, string> = {
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
  '.svg': 'image/svg+xml',
  '.pdf': 'application/pdf',
  '.json': 'application/json',
  '.xml': 'application/xml',
  '.txt': 'text/plain',
  '.csv': 'text/csv',
  '.html': 'text/html',
  '.zip': 'application/zip',
  '.mp3': 'audio/mpeg',
  '.mp4': 'video/mp4'
};

const VAR_RE =/\{\{\s*([^{}\s]+)\s*\}\}/g;

/** Replaces {{name}} with environment values and built-in dynamic variables. Unknown names are left as-is. */
export function resolveVars(text: string, vars: Record<string, string>): string {
  return text.replace(VAR_RE, (match, name: string) => {
    if (Object.prototype.hasOwnProperty.call(vars, name)) {
      return vars[name];
    }
    switch (name) {
      case '$guid':
        return randomUUID();
      case '$timestamp':
        return String(Math.floor(Date.now() / 1000));
      case '$isoTimestamp':
        return new Date().toISOString();
      case '$randomInt':
        return String(Math.floor(Math.random() * 1000));
      default:
        return match;
    }
  });
}

function errorResponse(message: string, timeMs = 0): ResponseData {
  return {
    status: 0,
    statusText: '',
    headers: [],
    cookies: [],
    body: '',
    contentType: '',
    isBinary: false,
    sizeBytes: 0,
    timeMs,
    error: message
  };
}

const EXT_BY_TYPE: Record<string, string> = {
  'application/pdf': '.pdf', 'application/zip': '.zip', 'application/gzip': '.gz', 'application/x-tar': '.tar',
  'application/octet-stream': '.bin', 'application/msword': '.doc', 'application/vnd.ms-excel': '.xls',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document': '.docx',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet': '.xlsx',
  'application/json': '.json', 'text/csv': '.csv', 'text/plain': '.txt', 'text/html': '.html', 'application/xml': '.xml',
  'text/xml': '.xml', 'application/vnd.ms-powerpoint': '.ppt',
  'application/vnd.openxmlformats-officedocument.presentationml.presentation': '.pptx',
  'image/png': '.png', 'image/jpeg': '.jpg', 'image/gif': '.gif', 'image/webp': '.webp', 'image/bmp': '.bmp',
  'image/x-icon': '.ico', 'audio/mpeg': '.mp3', 'audio/wav': '.wav', 'video/mp4': '.mp4', 'video/webm': '.webm'
};

/** File name for a downloaded response: Content-Disposition, else the URL's last segment, else "response". */
function suggestFileName(disposition: string | null, url: string, contentType: string): string {
  let name = '';
  const star = /filename\*\s*=\s*[^']*'[^']*'([^;]+)/i.exec(disposition ?? '');
  const plain = /filename\s*=\s*("([^"]+)"|[^;]+)/i.exec(disposition ?? '');
  try {
    if (star) {
      name = decodeURIComponent(star[1].trim());
    } else if (plain) {
      name = (plain[2] ?? plain[1]).trim();
    }
  } catch {
    name = '';
  }
  if (!name) {
    try {
      name = decodeURIComponent(new URL(url).pathname.split('/').filter(Boolean).pop() ?? '');
    } catch {
      name = '';
    }
  }
  name = path.basename(name).replace(/[<>:"/\\|?*\x00-\x1f]/g, '_').trim() || 'response';
  if (!path.extname(name)) {
    name += EXT_BY_TYPE[contentType.split(';')[0].trim().toLowerCase()] ?? '';
  }
  return name;
}

function parseCookie(line: string): Cookie {
  const parts = line.split(';').map((s) => s.trim());
  const [name, ...rest] = parts[0].split('=');
  return { name, value: rest.join('='), attrs: parts.slice(1).join('; ') };
}

function describeError(e: unknown): string {
  const err = e as { message?: string; cause?: { code?: string; message?: string } };
  const cause = err.cause?.code ?? err.cause?.message;
  return cause ? `${err.message ?? 'Request failed'} (${cause})` : (err.message ?? 'Request failed');
}

export async function runRequest(
  req: SavedRequest,
  vars: Record<string, string>,
  opts: RunOptions,
  signal: AbortSignal
): Promise<ResponseData> {
  const r = (s: string) => resolveVars(s ?? '', vars);

  let url: URL;
  try {
    let raw = r(req.url).trim();
    if (!raw) {
      return errorResponse('Enter a URL to send a request.');
    }
    const unresolved = [...new Set(raw.match(/\{\{\s*[^{}\s]+\s*\}\}/g) ?? [])];
    if (unresolved.length) {
      return errorResponse(
        `No value for ${unresolved.join(', ')}.\n` +
          'Variables come from the environment of the collection this request is saved in. ' +
          'Save the request in a collection, then add the variable to its environment (right-click the collection > Environment…).'
      );
    }
    if (!/^[a-z][a-z0-9+.-]*:\/\//i.test(raw)) {
      raw = 'http://' + raw;
    }
    url = new URL(raw);
  } catch {
    return errorResponse('Invalid URL. Check the address and any {{variables}} in it.');
  }

  const headers = new Headers();
  try {
    for (const h of req.headers) {
      if (h.enabled && h.key.trim()) {
        headers.append(r(h.key.trim()), r(h.value));
      }
    }
  } catch (e) {
    return errorResponse(`Invalid header: ${describeError(e)}`);
  }

  // Auth
  const a = req.auth;
  if (a.type === 'basic') {
    const token = Buffer.from(`${r(a.username)}:${r(a.password)}`).toString('base64');
    headers.set('authorization', `Basic ${token}`);
  } else if (a.type === 'bearer' && a.token) {
    headers.set('authorization', `Bearer ${r(a.token)}`);
  } else if (a.type === 'apikey' && a.keyName) {
    if (a.keyIn === 'query') {
      url.searchParams.set(r(a.keyName), r(a.keyValue));
    } else {
      try {
        headers.set(r(a.keyName), r(a.keyValue));
      } catch (e) {
        return errorResponse(`Invalid API key header: ${describeError(e)}`);
      }
    }
  }

  // Body
  let body: any = undefined;
  if (req.method !== 'GET' && req.method !== 'HEAD') {
    const b = req.body;
    const setType = (t: string) => {
      if (!headers.has('content-type')) {
        headers.set('content-type', t);
      }
    };
    switch (b.mode) {
      case 'json':
        body = r(b.raw);
        setType('application/json');
        break;
      case 'xml':
        body = r(b.raw);
        setType('application/xml');
        break;
      case 'text':
        body = r(b.raw);
        setType('text/plain');
        break;
      case 'binary': {
        if (!b.binaryPath) {
          return errorResponse('Binary body: choose a file first (Body tab, Binary, Choose…).');
        }
        const filePath = r(b.binaryPath);
        try {
          body = await fs.readFile(filePath);
        } catch (e) {
          return errorResponse(`Cannot read the binary body file: ${filePath}\n${(e as Error).message}`);
        }
        setType(MIME[path.extname(filePath).toLowerCase()] ?? 'application/octet-stream');
        break;
      }
      case 'urlencoded': {
        const p = new URLSearchParams();
        for (const f of b.form) {
          if (f.enabled && f.key && f.type !== 'file') {
            p.append(r(f.key), r(f.value));
          }
        }
        body = p.toString();
        setType('application/x-www-form-urlencoded');
        break;
      }
      case 'form': {
        const fd = new FormData();
        for (const f of b.form) {
          if (!f.enabled || !f.key) {
            continue;
          }
          if (f.type === 'file') {
            if (!f.filePath) {
              continue; // file row with nothing chosen yet
            }
            const filePath = r(f.filePath);
            try {
              const data = await fs.readFile(filePath);
              const ext = path.extname(filePath).toLowerCase();
              fd.append(r(f.key), new Blob([data], { type: MIME[ext] ?? 'application/octet-stream' }), path.basename(filePath));
            } catch (e) {
              return errorResponse(`Cannot read file for "${f.key}": ${filePath}\n${(e as Error).message}`);
            }
          } else {
            fd.append(r(f.key), r(f.value));
          }
        }
        body = fd;
        headers.delete('content-type'); // fetch adds the multipart boundary itself
        break;
      }
    }
  }

  if (!headers.has('user-agent')) {
    headers.set('user-agent', 'MinnalClient/0.1');
  }
  if (!headers.has('accept')) {
    headers.set('accept', '*/*');
  }

  const ac = new AbortController();
  const onAbort = () => ac.abort('cancel');
  signal.addEventListener('abort', onAbort);
  const timer = setTimeout(() => ac.abort('timeout'), opts.timeoutMs);
  const t0 = performance.now();

  try {
    // redirects are followed by hand so each hop can be shown (e.g. an expired session sending you to a login page)
    const follow = req.followRedirects ?? opts.followRedirects;
    const redirects: { status: number; from: string; to: string }[] = [];
    let curUrl = String(url);
    let curMethod: string = req.method;
    let curBody = body;
    let res: Response;
    for (;;) {
      res = await fetch(curUrl, { method: curMethod, headers, body: curBody, redirect: 'manual', signal: ac.signal } as any);
      const loc = res.headers.get('location');
      if (!follow || !loc || ![301, 302, 303, 307, 308].includes(res.status)) {
        break;
      }
      if (redirects.length >= 20) {
        return errorResponse('Too many redirects (more than 20).', Math.round(performance.now() - t0));
      }
      const next = new URL(loc, curUrl).toString();
      redirects.push({ status: res.status, from: curUrl, to: next });
      await res.arrayBuffer().catch(() => undefined); // drain the redirect body
      if (res.status === 303 || ((res.status === 301 || res.status === 302) && curMethod !== 'GET' && curMethod !== 'HEAD')) {
        curMethod = curMethod === 'HEAD' ? 'HEAD' : 'GET'; // browsers switch to GET and drop the body
        curBody = undefined;
        headers.delete('content-type');
        headers.delete('content-length');
      }
      if (new URL(next).origin !== new URL(curUrl).origin) {
        headers.delete('authorization'); // never hand credentials to another site
        headers.delete('cookie');
      }
      curUrl = next;
    }

    const buf = Buffer.from(await res.arrayBuffer());
    const timeMs = Math.round(performance.now() - t0);

    const contentType = res.headers.get('content-type') ?? '';
    const disposition = res.headers.get('content-disposition') ?? '';
    // office files (xlsx, docx...) have "xml" in their type, so match xml only as application/xml, text/xml or +xml
    const knownBinary =
      /officedocument|ms-excel|msword|ms-powerpoint|opendocument|pdf|zip|gzip|x-tar|x-7z|rar|octet-stream|^audio\/|^video\/|^font\/|font-|protobuf|msgpack|wasm/i.test(
        contentType
      );
    const textual = /^text\/|json|[/+]xml|javascript|x-www-form-urlencoded|html|svg|csv|yaml/i.test(contentType);
    const isImage = /^image\//i.test(contentType) && !/svg/i.test(contentType);
    const isAttachment = /^\s*attachment/i.test(disposition) && !textual;

    let validUtf8 = true;
    if (!textual && !knownBinary && !isImage) {
      try {
        new TextDecoder('utf-8', { fatal: true }).decode(buf.subarray(0, 65536));
      } catch {
        validUtf8 = false;
      }
    }

    let text = '';
    let isBinary = false;
    let imageBase64: string | undefined;
    if (isImage) {
      isBinary = true;
      imageBase64 = buf.toString('base64');
    } else if (knownBinary || isAttachment) {
      isBinary = true;
    } else if (textual || (validUtf8 && !buf.subarray(0, 8192).includes(0))) {
      text = buf.toString('utf8');
    } else {
      isBinary = true;
    }

    const setCookies: string[] =
      (res.headers as any).getSetCookie?.() ??
      (res.headers.get('set-cookie') ? [res.headers.get('set-cookie') as string] : []);
    const headerList: [string, string][] = [];
    res.headers.forEach((value, key) => headerList.push([key, value]));

    return {
      status: res.status,
      statusText: res.statusText,
      headers: headerList,
      cookies: setCookies.map(parseCookie),
      body: text,
      contentType,
      isBinary,
      imageBase64,
      sizeBytes: buf.length,
      url: curUrl,
      redirects: redirects.length ? redirects : undefined,
      // raw bytes are kept for every response so any of them can be saved as a file
      fileName: suggestFileName(disposition, String(url), contentType),
      bytes: buf,
      timeMs
    };
  } catch (e) {
    const timeMs = Math.round(performance.now() - t0);
    if (ac.signal.reason === 'timeout') {
      return errorResponse(`Request timed out after ${opts.timeoutMs} ms.`, timeMs);
    }
    if (ac.signal.reason === 'cancel') {
      return errorResponse('Request cancelled.', timeMs);
    }
    return errorResponse(describeError(e), timeMs);
  } finally {
    clearTimeout(timer);
    signal.removeEventListener('abort', onAbort);
  }
}

// ---------------------------------------------------------------- tests

function jsonGet(obj: unknown, path: string): unknown {
  const parts = path
    .replace(/^\$\.?/, '')
    .replace(/\[(\d+)\]/g, '.$1')
    .split('.')
    .filter(Boolean);
  let cur: any = obj;
  for (const p of parts) {
    if (cur === null || typeof cur !== 'object' || !(p in cur)) {
      return undefined;
    }
    cur = cur[p];
  }
  return cur;
}

function compare(op: Assertion['op'], actual: string | undefined, expected: string): boolean {
  switch (op) {
    case 'exists':
      return actual !== undefined;
    case 'equals':
      if (actual === undefined) {
        return false;
      }
      return actual === expected || (actual.trim() !== '' && expected.trim() !== '' && Number(actual) === Number(expected));
    case 'contains':
      return actual !== undefined && actual.includes(expected);
    case 'lt':
      return actual !== undefined && Number(actual) < Number(expected);
    case 'gt':
      return actual !== undefined && Number(actual) > Number(expected);
  }
}

const TYPE_LABEL: Record<Assertion['type'], string> = {
  status: 'Status code',
  time: 'Response time',
  header: 'Header',
  body: 'Body',
  json: 'JSON'
};
const OP_LABEL: Record<Assertion['op'], string> = {
  equals: 'equals',
  contains: 'contains',
  lt: 'is less than',
  gt: 'is greater than',
  exists: 'exists'
};

export function runTests(tests: Assertion[], res: ResponseData, vars: Record<string, string>): TestResult[] {
  return tests.map((t) => {
    const expected = resolveVars(t.expected ?? '', vars);
    const target = resolveVars(t.target ?? '', vars);
    let actual: string | undefined;
    switch (t.type) {
      case 'status':
        actual = String(res.status);
        break;
      case 'time':
        actual = String(res.timeMs);
        break;
      case 'header':
        actual = res.headers.find(([k]) => k.toLowerCase() === target.toLowerCase())?.[1];
        break;
      case 'body':
        actual = res.body;
        break;
      case 'json':
        try {
          const v = jsonGet(JSON.parse(res.body), target);
          actual = v === undefined ? undefined : typeof v === 'string' ? v : JSON.stringify(v);
        } catch {
          actual = undefined;
        }
        break;
    }
    const passed = compare(t.op, actual, expected);
    const label =
      `${TYPE_LABEL[t.type]}${target ? ` "${target}"` : ''} ${OP_LABEL[t.op]}` + (t.op === 'exists' ? '' : ` ${expected}`);
    const shown = actual === undefined ? 'nothing' : actual.length > 60 ? actual.slice(0, 60) + '…' : actual;
    return { id: t.id, label, passed, message: passed ? '' : `got ${shown}` };
  });
}
