import * as vscode from 'vscode';
import { SerialSession } from './serialSession';
import { SerialController } from './serialController';

export class TerminalView implements vscode.WebviewViewProvider {
  private view: vscode.WebviewView | undefined;
  private status = '未接続';
  private pending = '';
  private ready = false;

  constructor(private readonly extensionUri: vscode.Uri, private readonly session: SerialSession, private readonly controller: SerialController) {}

  resolveWebviewView(view: vscode.WebviewView): void {
    this.view = view;
    this.ready = false;
    view.webview.options = { enableScripts: true, localResourceRoots: [this.extensionUri] };
    view.webview.html = this.html(view.webview);
    view.onDidDispose(() => { if (this.view === view) { this.view = undefined; this.ready = false; } });
    view.webview.onDidReceiveMessage((message: unknown) => {
      if (!message || typeof message !== 'object' || !('type' in message)) { return; }
      const input = message as { type: string; data?: unknown };
      if (input.type === 'ready') {
        this.ready = true;
        this.setStatus(this.status);
        if (this.pending) { const data = this.pending; this.pending = ''; this.write(data); }
      } else if (input.type === 'connect') {
        void vscode.commands.executeCommand('vsterm.connect');
      } else if (input.type === 'disconnect') {
        void vscode.commands.executeCommand('vsterm.disconnect');
      } else if (input.type === 'save' && typeof input.data === 'string') {
        void vscode.workspace.openTextDocument({ language: 'plaintext', content: input.data })
          .then(document => vscode.window.showTextDocument(document))
          .then(undefined, error => {
            void vscode.window.showErrorMessage(`VSterm: ${error instanceof Error ? error.message : String(error)}`);
          });
      } else if (input.type === 'input' && typeof input.data === 'string' && this.session.isConnected) {
        const newline = vscode.workspace.getConfiguration('vsterm').get<string>('newline', 'cr');
        const lineEnding = newline === 'crlf' ? '\r\n' : newline === 'lf' ? '\n' : '\r';
        void this.controller.write(input.data.replace(/\r(?!\n)/g, lineEnding), 'manual').catch(error => {
          void vscode.window.showErrorMessage(`VSterm: ${error instanceof Error ? error.message : String(error)}`);
        });
      }
    });
  }

  write(data: string): void {
    if (!this.view || !this.ready) { this.pending = (this.pending + data).slice(-1024 * 1024); return; }
    void this.view.webview.postMessage({ type: 'data', data });
  }

  setStatus(status: string): void {
    this.status = status;
    if (this.ready) { void this.view?.webview.postMessage({ type: 'status', status }); }
  }

  private html(webview: vscode.Webview): string {
    const resource = (...parts: string[]) => webview.asWebviewUri(vscode.Uri.joinPath(this.extensionUri, ...parts));
    const xterm = resource('node_modules', '@xterm', 'xterm', 'lib', 'xterm.js');
    const fit = resource('node_modules', '@xterm', 'addon-fit', 'lib', 'addon-fit.js');
    const css = resource('node_modules', '@xterm', 'xterm', 'css', 'xterm.css');
    const script = resource('media', 'terminal.js');
    const style = resource('media', 'terminal.css');
    return `<!DOCTYPE html><html lang="ja"><head><meta charset="UTF-8">
      <meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src ${webview.cspSource}; style-src ${webview.cspSource} 'unsafe-inline';">
      <meta name="viewport" content="width=device-width, initial-scale=1.0">
      <link rel="stylesheet" href="${css}"><link rel="stylesheet" href="${style}"></head>
      <body><div class="toolbar"><button id="connect">接続</button><button id="disconnect">切断</button><button id="clear">画面クリア</button><span id="status">未接続</span><button id="save">保存</button></div>
      <div id="terminal" aria-label="シリアルターミナル"></div>
      <script src="${xterm}"></script><script src="${fit}"></script><script src="${script}"></script></body></html>`;
  }
}
