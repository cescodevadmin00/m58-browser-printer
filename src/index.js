import { encodeTextReceipt, encodeRasterReceipt } from './receipt.js';
export { receiptLines, previewReceipt, encodeTextReceipt, encodeRasterReceipt, encodeRaster } from './receipt.js';

export class PrinterError extends Error {
  constructor(code, message, cause) {
    super(message, cause ? { cause } : undefined);
    this.name = 'PrinterError';
    this.code = code;
  }
}

function connectionError(error) {
  if (error instanceof PrinterError) return error;
  const messages = {
    NotFoundError: ['CANCELLED', 'No se seleccionó una impresora. Vuelva a pulsar Conectar.'],
    SecurityError: ['PERMISSION', 'El navegador bloqueó el acceso. Use HTTPS o localhost, pulse Conectar y revise los permisos del sitio.'],
    NotAllowedError: ['PERMISSION', 'No se concedió permiso para acceder a la impresora.'],
    NetworkError: ['CONNECTION', 'No se pudo abrir la impresora. Compruebe que esté encendida, emparejada y libre de otras aplicaciones.'],
    InvalidStateError: ['BUSY', 'El puerto ya está abierto o en uso. Cierre otras pestañas o aplicaciones que usen la impresora.'],
  };
  const [code, message] = messages[error?.name] ?? ['CONNECTION', `No se pudo conectar: ${error?.message ?? error}`];
  return new PrinterError(code, message, error);
}

const wait = ms => new Promise(resolve => setTimeout(resolve, ms));

export class M58Printer extends EventTarget {
  constructor({ serial = globalThis.navigator?.serial, secureContext = globalThis.isSecureContext,
    baudRate = 9600, chunkSize = 128, chunkDelay = 20, writeTimeout = 10000, maxQueuedJobs = 20 } = {}) {
    super();
    if (!Number.isInteger(baudRate) || baudRate <= 0 ||
        !Number.isInteger(chunkSize) || chunkSize < 1 || chunkSize > 4096 ||
        !Number.isFinite(chunkDelay) || chunkDelay < 0 || chunkDelay > 1000 ||
        !Number.isFinite(writeTimeout) || writeTimeout < 1 ||
        !Number.isInteger(maxQueuedJobs) || maxQueuedJobs < 1) {
      throw new RangeError('Configuración de comunicación inválida.');
    }
    this.options = Object.freeze({ baudRate, chunkSize, chunkDelay, writeTimeout, maxQueuedJobs });
    this._serial = serial;
    this._secureContext = secureContext;
    this._port = null;
    this._state = 'disconnected';
    this._pendingJobs = 0;
    this._queue = Promise.resolve();
    this._disconnectHandler = event => {
      if (event.target === this._port || event.port === this._port) {
        this._port = null;
        this._setState('disconnected');
        this.dispatchEvent(new CustomEvent('disconnected', { detail: { unexpected: true } }));
      }
    };
    serial?.addEventListener('disconnect', this._disconnectHandler);
  }

  get state() { return this._state; }
  get connected() { return this._state === 'connected'; }
  get pendingJobs() { return this._pendingJobs; }
  get portInfo() { return this._port?.getInfo() ?? null; }

  capabilities() {
    return { secureContext: Boolean(this._secureContext), serial: Boolean(this._serial),
      supported: Boolean(this._secureContext && this._serial) };
  }

  _checkSupport() {
    if (!this._secureContext) throw new PrinterError('INSECURE_CONTEXT', 'Abra la aplicación en HTTPS o http://localhost.');
    if (!this._serial) throw new PrinterError('UNSUPPORTED', 'Este navegador no ofrece Web Serial. Pruebe Chrome o Edge de escritorio.');
  }

  _setState(state) {
    this._state = state;
    this.dispatchEvent(new CustomEvent('statechange', { detail: { state } }));
  }

  async getGrantedPorts() {
    this._checkSupport();
    return this._serial.getPorts();
  }

  // Invocar directamente desde click. Sin filtros: incluye SPP Bluetooth y puertos COM.
  async connect({ port, requestOptions, baudRate = this.options.baudRate } = {}) {
    this._checkSupport();
    if (this.state !== 'disconnected') throw new PrinterError('BUSY', 'Desconecte la sesión actual antes de conectar.');
    if (!Number.isInteger(baudRate) || baudRate <= 0) throw new RangeError('Baud rate inválido.');
    this._setState('connecting');
    let selected;
    try {
      selected = port ?? await this._serial.requestPort(requestOptions);
      this._port = selected;
      await selected.open({ baudRate, dataBits: 8, stopBits: 1, parity: 'none', flowControl: 'none', bufferSize: 4096 });
      if (this._port !== selected) throw new PrinterError('DISCONNECTED', 'Se perdió la conexión mientras se abría el puerto.');
      if (!selected.writable) throw new PrinterError('CONNECTION', 'El puerto no ofrece un canal de escritura.');
      this._setState('connected');
      return this.portInfo;
    } catch (error) {
      if (selected?.writable) {
        try { await selected.close(); } catch { /* Conservar el error original. */ }
      }
      this._port = null;
      this._setState('disconnected');
      throw connectionError(error);
    }
  }

  // La generación también entra en la cola para preservar el orden de los clics.
  printReceipt(receipt, { mode = 'raster', ...options } = {}) {
    if (mode !== 'raster' && mode !== 'text') return Promise.reject(new RangeError('mode debe ser raster o text.'));
    // Copiar ahora para que cambios posteriores en la UI no alteren un trabajo pendiente.
    let snapshot;
    try { snapshot = structuredClone(receipt); } catch (error) { return Promise.reject(error); }
    return this._enqueue(() => mode === 'text' ? encodeTextReceipt(snapshot, options) : encodeRasterReceipt(snapshot, options));
  }

  // API avanzada: únicamente bytes ESC/POS, jamás UTF-8 directo de un comprobante.
  printBytes(bytes) {
    if (!(bytes instanceof Uint8Array) || !bytes.length) return Promise.reject(new TypeError('Se necesita un Uint8Array no vacío.'));
    const copy = bytes.slice();
    return this._enqueue(() => copy);
  }

  _enqueue(createBytes) {
    if (!this.connected) return Promise.reject(new PrinterError('NOT_CONNECTED', 'Conecte la impresora antes de imprimir.'));
    if (this._pendingJobs >= this.options.maxQueuedJobs) return Promise.reject(new PrinterError('QUEUE_FULL', 'La cola está llena. Espere antes de enviar otro comprobante.'));
    const port = this._port;
    this._pendingJobs++;
    this.dispatchEvent(new CustomEvent('queuechange', { detail: { pendingJobs: this._pendingJobs } }));
    const job = this._queue.then(async () => {
      const bytes = await createBytes();
      return this._send(port, bytes);
    });
    const result = job.finally(() => {
      this._pendingJobs--;
      this.dispatchEvent(new CustomEvent('queuechange', { detail: { pendingJobs: this._pendingJobs } }));
    });
    this._queue = result.catch(() => {});
    return result;
  }

  async _send(port, bytes) {
    if (port !== this._port || !port.writable || !['connected', 'disconnecting'].includes(this.state)) {
      throw new PrinterError('DISCONNECTED', 'La impresora se desconectó antes de enviar el comprobante.');
    }
    const writer = port.writable.getWriter();
    let sent = 0;
    const { chunkSize, chunkDelay, writeTimeout } = this.options;
    try {
      while (sent < bytes.length) {
        if (port !== this._port) throw new PrinterError('DISCONNECTED', 'Se perdió la conexión durante la impresión.');
        const chunk = bytes.subarray(sent, sent + chunkSize);
        let timer;
        try {
          await Promise.race([
            writer.write(chunk),
            new Promise((_, reject) => { timer = setTimeout(() => reject(new PrinterError('WRITE_TIMEOUT', 'La impresora dejó de responder. Revise el papel antes de repetir el comprobante.')), writeTimeout); }),
          ]);
        } finally { clearTimeout(timer); }
        sent += chunk.length;
        this.dispatchEvent(new CustomEvent('progress', { detail: { bytesSent: sent, totalBytes: bytes.length } }));
        if (chunkDelay) await wait(chunkDelay);
      }
      const report = { bytesSent: sent, confirmed: false, transport: 'serial' };
      this.dispatchEvent(new CustomEvent('sent', { detail: report }));
      return report;
    } catch (cause) {
      // Nunca reintentar automáticamente: podría duplicar un comprobante parcial.
      if (this._port === port) this._setState('error');
      try { Promise.resolve(writer.abort(cause)).catch(() => {}); } catch { /* Puerto retirado. */ }
      const error = new PrinterError(cause.code ?? 'WRITE_FAILED', `${cause.message || 'Falló el envío.'} Bytes enviados: ${sent}. No se reintentó automáticamente.`, cause);
      error.bytesSent = sent;
      throw error;
    } finally { writer.releaseLock(); }
  }

  async disconnect({ forget = false } = {}) {
    if (this.state === 'connecting' || this.state === 'disconnecting') throw new PrinterError('BUSY', 'Espere a que termine la operación de conexión.');
    const port = this._port;
    if (!port) return;
    this._setState('disconnecting');
    await this._queue;
    try {
      await port.close();
    } catch (cause) {
      if (this._port === port) {
        this._setState('error');
        throw new PrinterError('CLOSE_FAILED', 'No se pudo cerrar el puerto. Cierre esta pestaña para liberarlo.', cause);
      }
    }
    this._port = null;
    this._setState('disconnected');
    this.dispatchEvent(new CustomEvent('disconnected', { detail: { unexpected: false } }));
    if (forget) {
      if (!port.forget) throw new PrinterError('FORGET_UNSUPPORTED', 'Quite el permiso desde la configuración de este sitio en el navegador.');
      await port.forget();
    }
  }

  async dispose() {
    await this.disconnect();
    this._serial?.removeEventListener('disconnect', this._disconnectHandler);
  }
}
