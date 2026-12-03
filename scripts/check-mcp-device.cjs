// Hardware smoke test. Use only with a device that accepts the specified text.
const { Client } = require('@modelcontextprotocol/sdk/client/index.js');
const { StdioClientTransport } = require('@modelcontextprotocol/sdk/client/stdio.js');
const { SerialSession } = require('../out/serialSession');
const { SerialController } = require('../out/serialController');
const { IpcBridge } = require('../out/ipcBridge');
const [path, baudText, text, until] = process.argv.slice(2);
if (!path || !baudText || !text || !until) {
  console.error('Usage: node scripts/check-mcp-device.cjs <port> <baud> <text> <expected-substring>');
  process.exit(1);
}
(async () => {
  const session = new SerialSession();
  session.on('serialError', error => console.error(error.message));
  const bridge = new IpcBridge(new SerialController(session));
  const client = new Client({ name: 'vsterm-device-test', version: '1.0.0' });
  let bridgeStarted = false;
  try {
    await session.connect({ path, baudRate: Number(baudText), dataBits: 8, stopBits: 1, parity: 'none', rtscts: false, xon: false, xoff: false });
    await bridge.start();
    bridgeStarted = true;
    const transport = new StdioClientTransport({ command: process.execPath, args: [require.resolve('../out/mcpServer')], env: { ...process.env, VSTERM_IPC_PATH: bridge.path, VSTERM_IPC_TOKEN: bridge.token } });
    await client.connect(transport);
    const result = await client.callTool({ name: 'serial_send_and_wait', arguments: { text, until, timeoutMs: 3000 } });
    if (result.isError) { throw Error(result.content[0].text); }
    const data = JSON.parse(result.content[0].text);
    console.log(JSON.stringify(data));
    if (data.reason !== 'matched') process.exitCode = 1;
  } finally {
    await client.close();
    if (bridgeStarted) bridge.dispose();
    if (session.isConnected) await session.disconnect();
  }
})().catch(error => { console.error(error.message); process.exitCode = 1; });
