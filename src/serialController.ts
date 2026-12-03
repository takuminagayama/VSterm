import { randomUUID } from 'node:crypto';
import { SerialSession } from './serialSession';

const HISTORY_LIMIT = 256 * 1024;
const READ_LIMIT = 32 * 1024;

/** Shared state for the UI and all MCP clients. Positions are UTF-16 offsets. */
export class SerialController {
  private history = '';
  private base = 0;
  private generation = randomUUID();
  private queue: Promise<void> = Promise.resolve();
  private exclusive = false;

  constructor(readonly session: SerialSession) {
    session.on('data', (text: string) => {
      this.history += text;
      if (this.history.length > HISTORY_LIMIT) {
        let remove = this.history.length - HISTORY_LIMIT;
        if (/[\uDC00-\uDFFF]/.test(this.history[remove])) { remove++; }
        this.history = this.history.slice(remove);
        this.base += remove;
      }
    });
  }

  resetHistory(): void { this.history = ''; this.base = 0; this.generation = randomUUID(); }
  get cursor(): string { return `${this.generation}:${this.base + this.history.length}`; }

  read(cursor?: string, limit = READ_LIMIT) {
    let offset = this.base;
    let lost = false;
    if (cursor) {
      const match = /^([a-f0-9-]+):(\d+)$/.exec(cursor);
      if (!match || match[1] !== this.generation) { throw new Error('受信位置が無効か、接続が切り替わっています。'); }
      offset = Number(match[2]);
      if (!Number.isSafeInteger(offset) || offset > this.base + this.history.length) { throw new Error('受信位置が無効です。'); }
      if (offset < this.base) { offset = this.base; lost = true; }
    }
    let end = Math.min(offset - this.base + Math.max(1, Math.min(limit, READ_LIMIT)), this.history.length);
    if (end < this.history.length && /[\uDC00-\uDFFF]/.test(this.history[end])) { end--; }
    const text = this.history.slice(offset - this.base, end);
    return { text, nextCursor: `${this.generation}:${this.base + end}`, lost, hasMore: end < this.history.length };
  }

  write(text: string, source: 'manual' | 'mcp'): Promise<void> {
    if (this.exclusive) { return Promise.reject(new Error('応答待ちのため送信できません。')); }
    return this.enqueue(text, source);
  }

  private enqueue(text: string, source: 'manual' | 'mcp'): Promise<void> {
    const next = this.queue.then(async () => {
      await this.session.write(text);
      this.session.emit('sent', { text, source });
    });
    this.queue = next.catch(() => {});
    return next;
  }

  async sendAndWait(text: string, until: string, timeoutMs: number) {
    if (this.exclusive) { throw new Error('別の応答待ちが実行中です。'); }
    this.exclusive = true;
    try {
      await this.queue;
      const start = this.cursor;
      if (!this.session.isConnected) { throw new Error('シリアルポートに接続されていません。'); }
      return await new Promise<{ text: string; nextCursor: string; reason: string; lost: boolean }>((resolve, reject) => {
        let finished = false;
        let sent = false;
        const timer = setTimeout(() => finish('timeout'), timeoutMs);
        const cleanup = () => { clearTimeout(timer); this.session.off('data', onData); this.session.off('disconnect', onDisconnect); };
        const finish = (reason: string) => {
          if (finished) { return; }
          finished = true;
          cleanup();
          try { const result = this.read(start); resolve({ text: result.text, nextCursor: result.nextCursor, reason, lost: result.lost }); }
          catch (error) { reject(error); }
        };
        const onData = () => {
          if (!sent) { return; }
          try { const result = this.read(start); if (result.text.includes(until)) { finish('matched'); } else if (result.hasMore || result.lost) { finish('limit'); } }
          catch (error) { cleanup(); finished = true; reject(error); }
        };
        const onDisconnect = () => finish('disconnected');
        this.session.on('data', onData);
        this.session.on('disconnect', onDisconnect);
        void this.enqueue(text, 'mcp').then(() => { sent = true; onData(); }, error => { if (!finished) { finished = true; cleanup(); reject(error); } });
      });
    } finally { this.exclusive = false; }
  }
}
