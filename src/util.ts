import * as vscode from 'vscode';
import * as fs from 'fs';
import * as path from 'path';
import { randomBytes } from 'crypto';

interface HtmlOptions {
  title: string;
  styles: string[];
  scripts: string[];
  body: string;
  /** Let the page show http(s) images: needed by the HTML response preview. */
  remoteImages?: boolean;
}

// media files are read from disk once and kept in memory
const mediaCache = new Map<string, string>();

function readMedia(extensionUri: vscode.Uri, file: string): string {
  let text = mediaCache.get(file);
  if (text === undefined) {
    text = fs.readFileSync(path.join(extensionUri.fsPath, 'media', file), 'utf8');
    mediaCache.set(file, text);
  }
  return text;
}

/** Reads the media files at startup so the first tab does not have to wait for the disk. */
export function warmMediaCache(extensionUri: vscode.Uri): void {
  for (const f of ['common.css', 'request.css', 'sidebar.css', 'env.css', 'common.js', 'request.js', 'sidebar.js', 'env.js']) {
    try {
      readMedia(extensionUri, f);
    } catch {
      /* a missing file will surface when the page is built */
    }
  }
}

/**
 * Builds a webview page. The CSS and JS are embedded in the page instead of linked, so the
 * webview does not make four extra round trips through VS Code to load them (slow right after a
 * window reload, when the workbench is busy). Scripts run under a nonce-based CSP.
 */
export function webviewHtml(webview: vscode.Webview, extensionUri: vscode.Uri, o: HtmlOptions): string {
  const nonce = randomBytes(16).toString('hex');
  const csp = [
    `default-src 'none'`,
    `img-src ${webview.cspSource} data:${o.remoteImages ? ' https: http:' : ''}`,
    `style-src ${webview.cspSource} 'unsafe-inline'`,
    `script-src 'nonce-${nonce}'`
  ].join('; ');

  // a literal "</script" or "</style" inside the text would end the element early
  const safeScript = (s: string) => s.replace(/<\/script/gi, '<\\/script');
  const safeStyle = (s: string) => s.replace(/<\/style/gi, '<\\/style');

  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8">
<meta http-equiv="Content-Security-Policy" content="${csp}">
<meta name="viewport" content="width=device-width, initial-scale=1.0">
<title>${o.title}</title>
${o.styles.map((s) => `<style>${safeStyle(readMedia(extensionUri, s))}</style>`).join('\n')}
</head>
<body>
${o.body}
${o.scripts.map((s) => `<script nonce="${nonce}">${safeScript(readMedia(extensionUri, s))}</script>`).join('\n')}
</body>
</html>`;
}
