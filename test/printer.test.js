import test from 'node:test';
import assert from 'node:assert/strict';
import { M58Printer } from '../src/index.js';

function setup({ openError, writeError, write, options = {} } = {}) {
  const writes = [];
  const port = {
    opens: 0, closes: 0, forgotten: false,
    getInfo: () => ({ bluetoothServiceClassId: '00001101-0000-1000-8000-00805f9b34fb' }),
    async open(settings) {
      this.opens++; this.settings = settings;
      if (openError) throw openError;
      this.writable = new WritableStream({ write: async bytes => {
        if (writeError) throw writeError;
        writes.push([...bytes]);
        await write?.(bytes);
      } });
    },
    async close() { this.closes++; assert.equal(this.writable?.locked, false); this.writable = null; },
    async forget() { this.forgotten = true; },
  };
  const serial = new EventTarget();
  serial.requests = 0;
  serial.requestPort = async () => { serial.requests++; return port; };
  serial.getPorts = async () => [port];
  const printer = new M58Printer({ serial, secureContext: true, chunkDelay: 0, chunkSize: 2, ...options });
  return { port, serial, printer, writes };
}

test('pide permiso solo al conectar; permisos guardados no abren el puerto', async () => {
  const { printer, serial, port, writes } = setup();
  assert.equal(printer.state, 'disconnected');
  assert.equal((await printer.getGrantedPorts()).length, 1);
  assert.equal(serial.requests, 0); assert.equal(port.opens, 0);
  await printer.connect();
  assert.equal(serial.requests, 1); assert.equal(port.settings.baudRate, 9600);
  assert.equal(printer.connected, true); assert.equal(writes.length, 0);
  await printer.disconnect({ forget: true });
  assert.equal(port.forgotten, true); assert.equal(printer.state, 'disconnected');
});

test('conecta un puerto autorizado sin abrir otro selector y puede reconectar', async () => {
  const { printer, serial, port } = setup();
  await printer.connect({ port, baudRate: 4800 });
  assert.equal(serial.requests, 0); assert.equal(port.settings.baudRate, 4800);
  await assert.rejects(printer.connect(), { code: 'BUSY' });
  await printer.disconnect(); await printer.connect({ port }); await printer.disconnect();
  assert.equal(port.opens, 2); assert.equal(port.closes, 2);
});

test('informa cancelación y libera el estado para intentar nuevamente', async () => {
  const { printer, serial, port } = setup();
  serial.requestPort = async () => { throw new DOMException('cancel', 'NotFoundError'); };
  await assert.rejects(printer.connect(), { code: 'CANCELLED' });
  assert.equal(printer.state, 'disconnected');
  await printer.connect({ port }); await printer.disconnect();
});

test('falla explícitamente si falta HTTPS o Web Serial', async () => {
  await assert.rejects(new M58Printer({ serial: undefined, secureContext: true }).connect(), { code: 'UNSUPPORTED' });
  await assert.rejects(new M58Printer({ secureContext: false }).connect(), { code: 'INSECURE_CONTEXT' });
  await assert.rejects(setup().printer.printBytes(new Uint8Array([1])), { code: 'NOT_CONNECTED' });
});

test('puerto ocupado: conserva la causa y permite volver a intentar', async () => {
  const { printer } = setup({ openError: new DOMException('Busy', 'NetworkError') });
  await assert.rejects(printer.connect(), error => error.code === 'CONNECTION' && error.cause.name === 'NetworkError');
  assert.equal(printer.state, 'disconnected');
});

test('serializa comprobantes completos, copia bytes y libera el writer antes de cerrar', async () => {
  const { printer, writes } = setup();
  await printer.connect();
  const bytes = new Uint8Array([1, 2, 3]);
  const first = printer.printBytes(bytes); bytes.fill(9);
  const second = printer.printBytes(new Uint8Array([4, 5, 6]));
  const closing = printer.disconnect();
  const reports = await Promise.all([first, second]);
  await closing;
  assert.deepEqual(writes.flat(), [1, 2, 3, 4, 5, 6]);
  assert.ok(reports.every(report => report.bytesSent === 3 && report.confirmed === false));
  assert.equal(printer.pendingJobs, 0); assert.equal(printer.state, 'disconnected');
});

test('no reintenta errores de escritura ni envía el siguiente comprobante', async () => {
  let attempts = 0;
  const { printer, port } = setup({ write: () => { attempts++; throw new Error('Bluetooth perdido'); } });
  await printer.connect();
  const jobs = await Promise.allSettled([printer.printBytes(new Uint8Array([1, 2, 3])), printer.printBytes(new Uint8Array([4, 5]))]);
  assert.ok(jobs.every(job => job.status === 'rejected'));
  assert.equal(jobs[0].reason.code, 'WRITE_FAILED'); assert.equal(attempts, 1);
  assert.equal(printer.state, 'error'); assert.equal(port.writable.locked, false);
  await printer.disconnect();
});

test('desconexión Bluetooth invalida trabajos pendientes sin seleccionar otro puerto', async () => {
  const { printer, port, serial, writes } = setup();
  await printer.connect();
  const job = printer.printBytes(new Uint8Array([1, 2, 3]));
  const event = new Event('disconnect'); Object.defineProperty(event, 'port', { value: port }); serial.dispatchEvent(event);
  await assert.rejects(job, { code: 'DISCONNECTED' });
  assert.equal(writes.length, 0); assert.equal(printer.connected, false);
});

test('un trabajo inválido no bloquea la cola y el modo se valida', async () => {
  const { printer, writes } = setup();
  await printer.connect();
  await assert.rejects(printer.printReceipt({ items: [] }, { mode: 'text' }));
  await assert.rejects(printer.printReceipt({}, { mode: 'ble' }), /mode/);
  await printer.printBytes(new Uint8Array([42]));
  assert.deepEqual(writes.flat(), [42]);
  await printer.disconnect();
});

test('limita trabajos pendientes para evitar saturar la impresora', async () => {
  const { printer } = setup({ options: { maxQueuedJobs: 1 } });
  await printer.connect();
  const first = printer.printBytes(new Uint8Array([1]));
  await assert.rejects(printer.printBytes(new Uint8Array([2])), { code: 'QUEUE_FULL' });
  await first; await printer.disconnect();
});

test('timeout de escritura falla una vez sin duplicar el comprobante', async () => {
  const { printer } = setup({ write: () => new Promise(() => {}), options: { writeTimeout: 20 } });
  await printer.connect();
  await assert.rejects(printer.printBytes(new Uint8Array([1, 2])), error => error.code === 'WRITE_TIMEOUT' && error.bytesSent === 0);
  assert.equal(printer.state, 'error'); assert.equal(printer.pendingJobs, 0);
});
