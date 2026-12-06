(() => {
  const vscode = acquireVsCodeApi();
  const terminal = new Terminal({ cursorBlink: true, fontFamily: 'var(--vscode-editor-font-family)', fontSize: 14, scrollback: 10000, theme: { background: '#1e1e1e' } });
  const fit = new FitAddon.FitAddon();
  terminal.loadAddon(fit);
  const container = document.getElementById('terminal');
  terminal.open(container);
  const resize = () => { if (container.clientWidth && container.clientHeight) { fit.fit(); } };
  new ResizeObserver(resize).observe(container);
  resize();
  terminal.attachCustomKeyEventHandler(event => {
    if (event.type !== 'keydown' || event.altKey || event.metaKey || event.shiftKey) { return true; }
    let data;
    if (event.key === 'Backspace') { data = '\x08'; }
    else if (event.key === 'Delete' && !event.ctrlKey) { data = '\x7f'; }
    else { return true; }
    event.preventDefault();
    vscode.postMessage({ type: 'input', data });
    return false;
  });
  terminal.onData(data => vscode.postMessage({ type: 'input', data }));
  document.getElementById('connect').addEventListener('click', () => vscode.postMessage({ type: 'connect' }));
  document.getElementById('disconnect').addEventListener('click', () => vscode.postMessage({ type: 'disconnect' }));
  document.getElementById('clear').addEventListener('click', () => terminal.clear());
  document.getElementById('save').addEventListener('click', () => {
    // Wait until previously received data has been parsed before taking the snapshot.
    terminal.write('', () => {
      const buffer = terminal.buffer.active;
      let text = '';
      for (let i = 0; i < buffer.length; i++) {
        const line = buffer.getLine(i);
        const next = buffer.getLine(i + 1);
        text += line.translateToString(!next?.isWrapped);
        if (next && !next.isWrapped) { text += '\n'; }
      }
      vscode.postMessage({ type: 'save', data: text });
    });
  });
  window.addEventListener('message', ({ data: message }) => {
    if (message.type === 'data') { terminal.write(message.data); }
    if (message.type === 'status') { document.getElementById('status').textContent = message.status; }
  });
  vscode.postMessage({ type: 'ready' });
})();
