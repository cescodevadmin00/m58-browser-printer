import test from 'node:test';
import assert from 'node:assert/strict';
import { cleanText, receiptLines, previewReceipt, encodeTextReceipt, encodeRaster } from '../src/receipt.js';

const receipt = { business: 'Tienda Ñandú', number: '001', currency: 'USD', items: [
  { name: 'Café', quantity: 3, price: 0.1 }, { name: 'Pan', quantity: 1, price: 0.2 },
] };

test('totales monetarios redondeados en centavos y filas de 32 columnas', () => {
  const lines = receiptLines(receipt);
  assert.match(lines.find(line => line.text.startsWith('TOTAL')).text, /0,5/);
  assert.ok(lines.every(line => line.text.length <= 32));
  assert.ok(previewReceipt(receipt).includes('Ñandú'));
});

test('impuesto y descuento son importes adicionales; rechaza totales negativos', () => {
  const lines = receiptLines({ ...receipt, tax: 0.25, discount: 0.1 });
  assert.match(lines.find(line => line.text.startsWith('TOTAL')).text, /0,65/);
  assert.throws(() => receiptLines({ ...receipt, discount: 1 }), /total/i);
});

test('rechaza datos que producirían comprobantes incorrectos', () => {
  for (const items of [[], [{ name: '' }], [{ name: 'X', price: NaN }], [{ name: 'X', price: -1 }],
    [{ name: 'X', price: 1, quantity: 0 }], [{ name: 'X', price: 1, quantity: Infinity }],
    [{ name: 'X', price: Number.MAX_SAFE_INTEGER }]]) {
    assert.throws(() => receiptLines({ items }));
  }
});

test('divide nombres largos sin perder contenido ni superar el papel', () => {
  const name = 'ABCDEFGHIJ'.repeat(10);
  const lines = receiptLines({ items: [{ name, price: 1 }] });
  assert.equal(lines.filter(x => x.bold && /^[A-J]+$/.test(x.text)).map(x => x.text).join(''), name);
  assert.ok(lines.every(x => x.text.length <= 32));
});

test('texto de usuario no inyecta controles de impresora', () => {
  assert.equal(cleanText('Ana\x1b\x00\nMaría\u202e'), 'Ana María');
  const bytes = encodeTextReceipt({ items: [{ name: 'X\x1dV\0', price: 1 }] });
  assert.equal(bytes.includes(0x1d), false);
});

test('modo ASCII translitera tildes sin enviar UTF-8 al firmware', () => {
  const bytes = encodeTextReceipt(receipt);
  const text = new TextDecoder().decode(bytes);
  assert.ok(text.includes('Nandu'));
  assert.ok(text.includes('Cafe'));
  assert.ok([...bytes].every(byte => byte < 128));
  assert.deepEqual([...bytes.slice(0, 4)], [27, 64, 28, 46]);
  assert.deepEqual([...bytes.slice(-3)], [10, 10, 10]);
});

test('raster: píxel negro a la izquierda ocupa el bit alto; transparencia imprime blanco', () => {
  const pixels = new Uint8ClampedArray(8 * 2 * 4).fill(255);
  pixels.set([0, 0, 0, 255], 0);
  pixels.set([0, 0, 0, 0], 4);
  pixels.set([0, 0, 0, 255], (8 + 7) * 4);
  const bytes = encodeRaster(pixels, 8, 2, { bandHeight: 1 });
  assert.deepEqual([...bytes.slice(7, 16)], [29, 118, 48, 0, 1, 0, 1, 0, 128]);
  assert.deepEqual([...bytes.slice(16, 25)], [29, 118, 48, 0, 1, 0, 1, 0, 1]);
  assert.deepEqual([...bytes.slice(25)], [10, 10, 10]);
});

test('raster conserva banda final incompleta y valida dimensiones', () => {
  const bytes = encodeRaster(new Uint8Array(384 * 25 * 4), 384, 25);
  const lastHeader = 7 + 8 + 48 * 24;
  assert.deepEqual([...bytes.slice(lastHeader, lastHeader + 8)], [29, 118, 48, 0, 48, 0, 1, 0]);
  assert.throws(() => encodeRaster(new Uint8Array(4), 7, 1));
  assert.throws(() => encodeRaster(new Uint8Array(32), 8, 1, { bandHeight: 0 }));
});
