import * as vscode from 'vscode';
import { SerialSession, SerialOptions } from './serialSession';

export function activate(context: vscode.ExtensionContext): void {
  const session = new SerialSession();
  const output = new vscode.EventEmitter<string>();
  let terminal: vscode.Terminal | undefined;
  let connectedPath = '';
  let connecting = false;
  const showError = (error: unknown) => {
    void vscode.window.showErrorMessage(`VSterm: ${error instanceof Error ? error.message : String(error)}`);
  };
  session.on('data', (text: string) => output.fire(text));
  session.on('serialError', showError);
  session.on('disconnect', (error?: Error) => {
    output.fire(`\r\n[VSterm: ${connectedPath} を切断しました${error ? `: ${error.message}` : ''}]\r\n`);
    connectedPath = '';
  });

  const connect = vscode.commands.registerCommand('vsterm.connect', async () => {
    if (connecting) { showError(new Error('接続処理中です。')); return; }
    connecting = true;
    try {
      if (session.isConnected) { throw new Error('既に接続されています。先に切断してください。'); }
      const ports = await SerialSession.list();
      if (!ports.length) { throw new Error('シリアルポートが見つかりません。'); }
      const selected = await vscode.window.showQuickPick(
        ports.map(port => ({ label: port.path, description: port.manufacturer })),
        { title: 'VSterm: シリアルポートを選択', placeHolder: '一覧を更新するにはコマンドを再実行してください' },
      );
      if (!selected) { return; }
      const config = vscode.workspace.getConfiguration('vsterm');
      const baudInput = await vscode.window.showInputBox({
        title: 'VSterm: ボーレート', value: String(config.get<number>('baudRate', 115200)),
        validateInput: value => /^\d+$/.test(value) && Number(value) > 0 ? null : '正の整数を入力してください。',
      });
      if (!baudInput) { return; }
      const flow = config.get<string>('flowControl', 'none');
      const options: SerialOptions = {
        path: selected.label, baudRate: Number(baudInput),
        dataBits: config.get<SerialOptions['dataBits']>('dataBits', 8),
        stopBits: config.get<SerialOptions['stopBits']>('stopBits', 1),
        parity: config.get<SerialOptions['parity']>('parity', 'none'),
        rtscts: flow === 'rtscts', xon: flow === 'xonxoff', xoff: flow === 'xonxoff',
      };
      if (!terminal) {
        const pty: vscode.Pseudoterminal = {
          onDidWrite: output.event,
          open: () => {},
          close: () => {
            terminal = undefined;
            if (session.isConnected) { void session.disconnect().catch(showError); }
          },
          handleInput: data => {
            const newline = config.get<string>('newline', 'cr');
            const lineEnding = newline === 'crlf' ? '\r\n' : newline === 'lf' ? '\n' : '\r';
            void session.write(data.replace(/\r(?!\n)/g, lineEnding)).catch(showError);
          },
        };
        terminal = vscode.window.createTerminal({ name: 'VSterm', pty });
      }
      terminal.show();
      connectedPath = options.path;
      await session.connect(options);
      if (!terminal) { await session.disconnect(); return; }
      output.fire(`\r\n[VSterm: ${options.path} に ${options.baudRate} bps で接続しました]\r\n`);
    } catch (error) { connectedPath = ''; showError(error); }
    finally { connecting = false; }
  });
  const disconnect = vscode.commands.registerCommand('vsterm.disconnect', () => session.disconnect().catch(showError));
  context.subscriptions.push(connect, disconnect, { dispose: () => { terminal?.dispose(); if (session.isConnected) { void session.disconnect().catch(() => {}); } } }, output);
}
