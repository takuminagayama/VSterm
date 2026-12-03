import { EventEmitter } from 'node:events';
import { StringDecoder } from 'node:string_decoder';
import { SerialPort } from 'serialport';

export interface SerialOptions {
  path: string;
  baudRate: number;
  dataBits: 5 | 6 | 7 | 8;
  stopBits: 1 | 2;
  parity: 'none' | 'even' | 'odd' | 'mark' | 'space';
  rtscts: boolean;
  xon: boolean;
  xoff: boolean;
}

/** Owns one port and incrementally decodes UTF-8. */
export class SerialSession extends EventEmitter {
  private port: SerialPort | undefined;
  private decoder = new StringDecoder('utf8');
  private options: SerialOptions | undefined;

  static list() { return SerialPort.list(); }
  get isConnected(): boolean { return this.port?.isOpen ?? false; }
  get status() { return { connected: this.isConnected, options: this.isConnected ? this.options : undefined }; }

  async connect(options: SerialOptions): Promise<void> {
    if (this.port) { throw new Error('既に接続中または接続処理中です。'); }
    this.decoder = new StringDecoder('utf8');
    const port = new SerialPort({ ...options, autoOpen: false });
    this.port = port;
    port.on('data', (data: Buffer) => {
      const text = this.decoder.write(data);
      if (text) { this.emit('data', text); }
    });
    port.on('error', (error: Error) => this.emit('serialError', error));
    port.on('close', (error?: Error) => {
      if (this.port !== port) { return; }
      const remaining = this.decoder.end();
      if (remaining) { this.emit('data', remaining); }
      this.port = undefined;
      this.options = undefined;
      this.emit('disconnect', error);
    });
    try {
      await new Promise<void>((resolve, reject) => port.open(error => error ? reject(error) : resolve()));
      this.options = options;
    } catch (error) {
      if (this.port === port) { this.port = undefined; }
      throw error;
    }
  }

  async write(text: string): Promise<void> {
    const port = this.port;
    if (!port?.isOpen) { throw new Error('シリアルポートに接続されていません。'); }
    await new Promise<void>((resolve, reject) => port.write(Buffer.from(text, 'utf8'), error => error ? reject(error) : resolve()));
  }

  async disconnect(): Promise<void> {
    const port = this.port;
    if (!port) { return; }
    if (!port.isOpen) { throw new Error('接続処理中は切断できません。'); }
    await new Promise<void>((resolve, reject) => port.close(error => error ? reject(error) : resolve()));
  }
}
