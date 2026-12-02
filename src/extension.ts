import * as vscode from 'vscode';

export function activate(context: vscode.ExtensionContext): void {
  context.subscriptions.push(
    vscode.commands.registerCommand('vsterm.hello', () => {
      vscode.window.showInformationMessage('VSterm のデバッグ環境が起動しました。');
    }),
  );
}
