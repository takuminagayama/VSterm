import * as net from 'node:net';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { z } from 'zod';

const path = process.env.VSTERM_IPC_PATH;
const token = process.env.VSTERM_IPC_TOKEN;
if (!path || !token) { throw new Error('VSterm 拡張機能から MCP サーバーを起動してください。'); }

function callBridge(request: object): Promise<unknown> {
  return new Promise((resolve, reject) => {
    const socket = net.createConnection(path!);
    let response = '';
    socket.setEncoding('utf8');
    socket.setTimeout(35000, () => socket.destroy(new Error('VSterm 拡張機能への接続がタイムアウトしました。')));
    socket.once('connect', () => socket.write(JSON.stringify({ ...request, token }) + '\n'));
    socket.on('data', (chunk: string) => {
      response += chunk;
      if (response.length > 262144) { socket.destroy(new Error('応答が大きすぎます。')); return; }
      const end = response.indexOf('\n');
      if (end < 0) { return; }
      try {
        const result = JSON.parse(response.slice(0, end)) as { error?: string; result?: unknown };
        socket.destroy();
        if (result.error) { reject(new Error(result.error)); } else { resolve(result.result); }
      } catch (error) { socket.destroy(); reject(error); }
    });
    socket.once('error', error => reject(new Error(`VSterm 拡張機能に接続できません: ${error.message}`)));
    socket.once('end', () => { if (!response.includes('\n')) { reject(new Error('VSterm 拡張機能との接続が切断されました。')); } });
  });
}

const server = new McpServer({ name: 'vsterm', version: '0.0.3' });
const execute = async (request: object) => {
  try { return { content: [{ type: 'text' as const, text: JSON.stringify(await callBridge(request)) }] }; }
  catch (error) { return { isError: true, content: [{ type: 'text' as const, text: error instanceof Error ? error.message : String(error) }] }; }
};
const newline = z.enum(['none', 'cr', 'lf', 'crlf']).default('none');
const ending = (value: string) => ({ none: '', cr: '\r', lf: '\n', crlf: '\r\n' })[value] ?? '';

server.registerTool('serial_status', { description: 'Get the current VSterm serial connection and the current receive cursor.', inputSchema: {}, annotations: { readOnlyHint: true } },
  async () => execute({ method: 'status' }));
server.registerTool('serial_read', { description: 'Read received UTF-8 text without consuming it. Pass nextCursor to continue; lost indicates older data was discarded. The cursor changes on reconnect.', inputSchema: { cursor: z.string().max(128).optional(), limit: z.number().int().min(1).max(32768).optional() }, annotations: { readOnlyHint: true } },
  async ({ cursor, limit }) => execute({ method: 'read', cursor, limit }));
server.registerTool('serial_write', { description: 'Send text to the connected serial device. This can change the device state.', inputSchema: { text: z.string().min(1).max(16000), newline }, annotations: { readOnlyHint: false, destructiveHint: true } },
  async ({ text, newline }) => execute({ method: 'write', text: text + ending(newline) }));
server.registerTool('serial_send_and_wait', { description: 'Send text and wait for a substring or timeout. Unsolicited device output may be included. Other sends are rejected while waiting.', inputSchema: { text: z.string().min(1).max(16000), newline, until: z.string().min(1).max(1024), timeoutMs: z.number().int().min(100).max(30000).default(5000) }, annotations: { readOnlyHint: false, destructiveHint: true } },
  async ({ text, newline, until, timeoutMs }) => execute({ method: 'sendAndWait', text: text + ending(newline), until, timeoutMs }));

void server.connect(new StdioServerTransport()).catch(error => { console.error(error); process.exitCode = 1; });
