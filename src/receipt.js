const ESC = 0x1b;
const encoder = new TextEncoder();

// No permitir que texto de un cliente inyecte comandos ESC/POS.
export function cleanText(value) {
  return String(value ?? '').normalize('NFC')
    .replace(/[\x00-\x1f\x7f-\x9f\u202a-\u202e\u2066-\u2069]/g, ' ')
    .replace(/\s+/g, ' ').trim();
}

function wrap(value, width) {
  const words = cleanText(value).split(' ');
  const lines = [];
  let line = '';
  for (let word of words) {
    if (line && line.length + word.length + 1 > width) {
      lines.push(line);
      line = '';
    }
    while (word.length > width) {
      if (line) { lines.push(line); line = ''; }
      lines.push(word.slice(0, width));
      word = word.slice(width);
    }
    if (word) line = line ? `${line} ${word}` : word;
  }
  if (line || !lines.length) lines.push(line);
  return lines;
}

function cents(value, name) {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) {
    throw new TypeError(`${name} debe ser un número finito mayor o igual a cero.`);
  }
  const amount = Math.round((value + Number.EPSILON) * 100);
  if (!Number.isSafeInteger(amount)) throw new RangeError(`${name} es demasiado grande.`);
  return amount;
}

export function receiptLines(receipt, { columns = 32 } = {}) {
  if (!Number.isInteger(columns) || columns < 24 || columns > 48) {
    throw new RangeError('columns debe estar entre 24 y 48.');
  }
  if (!receipt || !Array.isArray(receipt.items) || receipt.items.length === 0 || receipt.items.length > 200) {
    throw new TypeError('El comprobante debe tener entre 1 y 200 productos.');
  }
  const currency = receipt.currency ?? 'COP';
  const money = new Intl.NumberFormat('es-CO', {
    style: 'currency', currency, minimumFractionDigits: 0, maximumFractionDigits: 2,
  });
  const result = [];
  const add = (value, style = {}) => {
    for (const text of wrap(value, columns)) result.push({ text, ...style });
  };
  const pair = (left, right, style = {}) => {
    if (left.length + right.length + 1 > columns) {
      add(left, style); add(right, { ...style, align: 'right' });
    } else add(left + ' '.repeat(columns - left.length - right.length) + right, style);
  };
  // Conservar los espacios de las columnas sin permitir caracteres de control.
  const fixedPair = (left, right, style = {}) => {
    if (left.length + right.length + 1 > columns) return pair(left, right, style);
    result.push({ text: left + ' '.repeat(columns - left.length - right.length) + right, ...style });
  };
  add(receipt.business || 'COMPROBANTE', { align: 'center', bold: true });
  if (receipt.address) add(receipt.address, { align: 'center' });
  if (receipt.taxId) add(`NIT: ${receipt.taxId}`, { align: 'center' });
  if (receipt.number) add(`Comprobante: ${receipt.number}`);
  if (receipt.date) add(`Fecha: ${receipt.date}`);
  if (receipt.customer) add(`Cliente: ${receipt.customer}`);
  add('-'.repeat(columns));
  let subtotal = 0;
  for (const item of receipt.items) {
    if (!item || !cleanText(item.name)) throw new TypeError('Cada producto necesita un nombre.');
    const quantity = item.quantity ?? 1;
    if (typeof quantity !== 'number' || !Number.isFinite(quantity) || quantity <= 0 || quantity > 1e6) {
      throw new TypeError('La cantidad debe ser mayor que cero y menor o igual a 1000000.');
    }
    const unit = cents(item.price, 'El precio');
    const amount = Math.round(unit * quantity);
    subtotal += amount;
    if (!Number.isSafeInteger(amount) || !Number.isSafeInteger(subtotal)) {
      throw new RangeError('El total es demasiado grande.');
    }
    add(item.name, { bold: true });
    fixedPair(`${quantity} x ${money.format(unit / 100)}`, money.format(amount / 100));
  }
  const tax = cents(receipt.tax ?? 0, 'El impuesto');
  const discount = cents(receipt.discount ?? 0, 'El descuento');
  const total = subtotal + tax - discount;
  if (!Number.isSafeInteger(total) || total < 0) throw new RangeError('El total no es válido.');
  add('-'.repeat(columns));
  if (tax || discount) fixedPair('Subtotal', money.format(subtotal / 100));
  if (tax) fixedPair('Impuesto', money.format(tax / 100));
  if (discount) fixedPair('Descuento', money.format(discount / 100));
  fixedPair('TOTAL', money.format(total / 100), { bold: true });
  if (receipt.payment) add(`Pago: ${receipt.payment}`);
  add('');
  add(receipt.footer ?? '¡Gracias por su compra!', { align: 'center' });
  return result;
}

export function previewReceipt(receipt, options) {
  return receiptLines(receipt, options).map(({ text, align }) => {
    const columns = options?.columns ?? 32;
    const padding = Math.max(0, columns - text.length);
    return (align === 'center' ? ' '.repeat(Math.floor(padding / 2)) : align === 'right' ? ' '.repeat(padding) : '') + text;
  }).join('\n');
}

// ASCII portátil. Para conservar Unicode se recomienda el modo raster.
export function asciiText(value) {
  return value.normalize('NFKD').replace(/[\u0300-\u036f]/g, '')
    .replace(/€/g, 'EUR').replace(/[^\x20-\x7e\n]/g, '?');
}

export function encodeTextReceipt(receipt, options) {
  const lines = receiptLines(receipt, options);
  const bytes = [ESC, 64, 0x1c, 0x2e]; // Inicializar; salir de modo de caracteres chinos.
  for (const { text, align, bold } of lines) {
    bytes.push(ESC, 97, align === 'center' ? 1 : align === 'right' ? 2 : 0, ESC, 69, bold ? 1 : 0);
    bytes.push(...encoder.encode(asciiText(text)), 10);
  }
  bytes.push(ESC, 69, 0, ESC, 97, 0, 10, 10, 10);
  return new Uint8Array(bytes);
}

// RGBA a GS v 0, en bandas para no saturar la memoria de impresoras pequeñas.
export function encodeRaster(rgba, width, height, { bandHeight = 24, threshold = 170 } = {}) {
  if (!Number.isInteger(width) || width < 8 || width > 576 || width % 8 !== 0 ||
      !Number.isInteger(height) || height < 1 || height > 16384 || rgba.length !== width * height * 4) {
    throw new RangeError('Imagen raster inválida: ancho múltiplo de 8 (8–576), alto 1–16384 y datos RGBA completos.');
  }
  if (!Number.isInteger(bandHeight) || bandHeight < 1 || bandHeight > 255 ||
      !Number.isFinite(threshold) || threshold < 0 || threshold > 255) {
    throw new RangeError('Parámetros de raster inválidos.');
  }
  const stride = width / 8;
  const bands = Math.ceil(height / bandHeight);
  const output = new Uint8Array(7 + bands * 8 + stride * height + 3);
  output.set([ESC, 64, 0x1c, 0x2e, ESC, 97, 0]);
  let offset = 7;
  for (let top = 0; top < height; top += bandHeight) {
    const rows = Math.min(bandHeight, height - top);
    output.set([0x1d, 0x76, 0x30, 0, stride & 255, stride >> 8, rows & 255, rows >> 8], offset);
    offset += 8;
    for (let y = top; y < top + rows; y++) {
      for (let x = 0; x < width; x++) {
        const i = (y * width + x) * 4;
        const alpha = rgba[i + 3] / 255;
        const luminance = (0.299 * rgba[i] + 0.587 * rgba[i + 1] + 0.114 * rgba[i + 2]) * alpha + 255 * (1 - alpha);
        if (luminance < threshold) output[offset + (x >> 3)] |= 0x80 >> (x % 8);
      }
      offset += stride;
    }
  }
  output.set([10, 10, 10], offset);
  return output;
}

export async function encodeRasterReceipt(receipt, options = {}) {
  const lines = receiptLines(receipt, options);
  if (!globalThis.document) throw new Error('La impresión raster requiere un navegador con Canvas.');
  await document.fonts?.ready;
  const width = 384;
  const lineHeight = 28;
  const height = lines.length * lineHeight + 16;
  if (height > 16384) throw new RangeError('El comprobante es demasiado largo; divídalo en varios.');
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) throw new Error('Canvas 2D no está disponible.');
  ctx.fillStyle = '#fff';
  ctx.fillRect(0, 0, width, height);
  ctx.fillStyle = '#000';
  ctx.textBaseline = 'top';
  lines.forEach(({ text, align, bold }, index) => {
    ctx.font = `${bold ? 'bold ' : ''}19px monospace`;
    ctx.textAlign = align === 'center' ? 'center' : align === 'right' ? 'right' : 'left';
    const x = align === 'center' ? width / 2 : align === 'right' ? width - 4 : 4;
    ctx.fillText(text, x, 8 + index * lineHeight, width - 8);
  });
  return encodeRaster(ctx.getImageData(0, 0, width, height).data, width, height, options);
}
