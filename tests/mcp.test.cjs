const { test } = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const net = require('node:net');
const { Client } = require('@modelcontextprotocol/sdk/client/index.js');
const { StdioClientTransport } = require('@modelcontextprotocol/sdk/client/stdio.js');
const { SerialController } = require('../out/serialController');
const { IpcBridge } = require('../out/ipcBridge');

class FakeSession extends EventEmitter {
  isConnected = true;
  get status() { return { connected: this.isConnected, options: { path: 'test' } }; }
  async write(text) {
    if (!this.isConnected) throw Error('disconnected');
    setTimeout(() => this.emit('data', `応答:${text}`), 5);
  }
}
const value = result => JSON.parse(result.content[0].text);

test('MCP tools share serial session, preserve history, and handle concurrent sends', async () => {
  const session = new FakeSession();
  const controller = new SerialController(session);
  const bridge = new IpcBridge(controller);
  await bridge.start();
  const transport = new StdioClientTransport({ command: process.env.VSTERM_TEST_NODE || process.execPath, args: [require.resolve('../out/mcpServer')], env: { ...process.env, ELECTRON_RUN_AS_NODE: '1', VSTERM_IPC_PATH: bridge.path, VSTERM_IPC_TOKEN: bridge.token } });
  const client = new Client({ name: 'test', version: '1.0.0' });
  try {
    await client.connect(transport);
    const names = (await client.listTools()).tools.map(tool => tool.name).sort();
    assert.deepEqual(names, ['serial_read', 'serial_send_and_wait', 'serial_status', 'serial_write']);
    const before = value(await client.callTool({ name: 'serial_status', arguments: {} }));
    assert.equal(before.connected, true);
    const unauthorized = await new Promise((resolve, reject) => {
      const socket = net.createConnection(bridge.path);
      let data = '';
      socket.on('connect', () => socket.write(JSON.stringify({ token: 'wrong', method: 'status' }) + '\n'));
      socket.on('data', chunk => { data += chunk; });
      socket.on('end', () => resolve(JSON.parse(data)));
      socket.on('error', reject);
    });
    assert.match(unauthorized.error, /認証/);
    const response = value(await client.callTool({ name: 'serial_send_and_wait', arguments: { text: '1', until: '応答:1', timeoutMs: 1000 } }));
    assert.equal(response.reason, 'matched');
    assert.equal(response.text, '応答:1');
    const read1 = value(await client.callTool({ name: 'serial_read', arguments: { cursor: before.cursor } }));
    const read2 = value(await client.callTool({ name: 'serial_read', arguments: { cursor: before.cursor } }));
    assert.equal(read1.text, '応答:1');
    assert.deepEqual(read1, read2);
    const waiting = controller.sendAndWait('2', 'never', 100);
    await assert.rejects(controller.write('3', 'manual'), /応答待ち/);
    assert.equal((await waiting).reason, 'timeout');
    const oldCursor = controller.cursor;
    controller.resetHistory();
    assert.throws(() => controller.read(oldCursor), /接続が切り替わって/);
    session.isConnected = false;
    const disconnected = await client.callTool({ name: 'serial_write', arguments: { text: '1' } });
    assert.equal(disconnected.isError, true);
    const fail = await client.callTool({ name: 'serial_write', arguments: { text: 'x'.repeat(16001) } });
    assert.equal(fail.isError, true);
  } finally {
    await client.close();
    bridge.dispose();
  }
});

test('bounded history reports discarded data and preserves Unicode boundaries', () => {
  const session = new FakeSession();
  const controller = new SerialController(session);
  const old = controller.cursor;
  session.emit('data', '😀'.repeat(150000));
  const result = controller.read(old, 3);
  assert.equal(result.lost, true);
  assert.equal(result.text, '😀');
  assert.equal(result.hasMore, true);
});
