import * as vscode from 'vscode';
import { SerialOptions, SerialSession } from './serialSession';
import { TerminalView } from './terminalView';
import { SerialController } from './serialController';
import { IpcBridge } from './ipcBridge';

export function activate(context: vscode.ExtensionContext): void {
  const session = new SerialSession();
  const controller = new SerialController(session);
  const view = new TerminalView(context.extensionUri, session, controller);
  const bridge = new IpcBridge(controller);
  const bridgeReady = bridge.start();
  let connecting = false;
  let connectedPath = '';
  const showError = (error: unknown) => {
    void vscode.window.showErrorMessage(`VSterm: ${error instanceof Error ? error.message : String(error)}`);
  };

  session.on('data', (text: string) => view.write(text));
  session.on('sent', ({ text, source }: { text: string; source: string }) => {
    if (source === 'mcp') { view.write(`\r\n[VSterm MCP 送信: ${JSON.stringify(text)}]\r\n`); }
  });
  session.on('serialError', showError);
  session.on('disconnect', (error?: Error) => {
    view.setStatus(error ? `切断: ${error.message}` : '未接続');
    view.write(`\r\n[VSterm: ${connectedPath} を切断しました${error ? `: ${error.message}` : ''}]\r\n`);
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
        validateInput: value => /^\d+$/.test(value) && Number(value) > 0 && Number.isSafeInteger(Number(value)) ? null : '正の整数を入力してください。',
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
      await vscode.commands.executeCommand('vsterm.terminal.focus');
      connectedPath = options.path;
      view.setStatus('接続中…');
      controller.resetHistory();
      await session.connect(options);
      view.setStatus(`${options.path} · ${options.baudRate} bps`);
      view.write(`\r\n[VSterm: ${options.path} に ${options.baudRate} bps で接続しました]\r\n`);
    } catch (error) { connectedPath = ''; view.setStatus('未接続'); showError(error); }
    finally { connecting = false; }
  });
  const disconnect = vscode.commands.registerCommand('vsterm.disconnect', () => session.disconnect().catch(showError));
  context.subscriptions.push(
    vscode.lm.registerMcpServerDefinitionProvider('vsterm.mcp', {
      provideMcpServerDefinitions: async () => {
        await bridgeReady;
        return [new vscode.McpStdioServerDefinition('VSterm', process.execPath,
          [vscode.Uri.joinPath(context.extensionUri, 'out', 'mcpServer.js').fsPath],
          { ELECTRON_RUN_AS_NODE: '1', VSTERM_IPC_PATH: bridge.path, VSTERM_IPC_TOKEN: bridge.token }, '0.0.3')];
      },
    }),
    vscode.window.registerWebviewViewProvider('vsterm.terminal', view, { webviewOptions: { retainContextWhenHidden: true } }),
    connect, disconnect,
    { dispose: () => { bridge.dispose(); if (session.isConnected) { void session.disconnect().catch(() => {}); } } },
  );
}
