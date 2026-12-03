import { randomBytes, timingSafeEqual } from 'node:crypto';
import * as net from 'node:net';
import { z } from 'zod';
import { SerialController } from './serialController';

const requestSchema = z.discriminatedUnion('method', [
  z.object({ method: z.literal('status') }),
  z.object({ method: z.literal('read'), cursor: z.string().max(128).optional(), limit: z.number().int().min(1).max(32768).optional() }),
  z.object({ method: z.literal('write'), text: z.string().min(1).max(16384) }),
  z.object({ method: z.literal('sendAndWait'), text: z.string().min(1).max(16384), until: z.string().min(1).max(1024), timeoutMs: z.number().int().min(100).max(30000) }),
]);

export class IpcBridge {
  readonly token = randomBytes(32).toString('hex');
  readonly path = process.platform === 'win32'
    ? `\\\\.\\pipe\\vsterm-${randomBytes(16).toString('hex')}`
    : `/tmp/vsterm-${randomBytes(16).toString('hex')}.sock`;
  private readonly server = net.createServer(socket => this.handle(socket));

  constructor(private readonly controller: SerialController) {}
  start(): Promise<void> {
    return new Promise((resolve, reject) => {
      this.server.once('error', reject);
      this.server.listen(this.path, () => { this.server.off('error', reject); resolve(); });
    });
  }
  dispose(): void { this.server.close(); }

  private handle(socket: net.Socket): void {
    let input = '';
    socket.setEncoding('utf8');
    socket.setTimeout(35000, () => socket.destroy());
    socket.on('error', () => {});
    socket.on('data', (chunk: string) => {
      input += chunk;
      if (input.length > 65536) { socket.destroy(); return; }
      const end = input.indexOf('\n');
      if (end < 0) { return; }
      socket.removeAllListeners('data');
      void this.dispatch(input.slice(0, end)).then(
        result => socket.end(JSON.stringify({ result }) + '\n'),
        error => socket.end(JSON.stringify({ error: error instanceof Error ? error.message : String(error) }) + '\n'),
      );
    });
  }

  private async dispatch(json: string): Promise<unknown> {
    const parsed: unknown = JSON.parse(json);
    if (!parsed || typeof parsed !== 'object' || !('token' in parsed) || typeof parsed.token !== 'string') { throw new Error('認証に失敗しました。'); }
    const supplied = Buffer.from(parsed.token);
    const expected = Buffer.from(this.token);
    if (supplied.length !== expected.length || !timingSafeEqual(supplied, expected)) { throw new Error('認証に失敗しました。'); }
    const request = requestSchema.parse(parsed);
    switch (request.method) {
      case 'status': return { ...this.controller.session.status, cursor: this.controller.cursor };
      case 'read': return this.controller.read(request.cursor, request.limit);
      case 'write': await this.controller.write(request.text, 'mcp'); return { sent: true, cursor: this.controller.cursor };
      case 'sendAndWait': return this.controller.sendAndWait(request.text, request.until, request.timeoutMs);
    }
  }
}
