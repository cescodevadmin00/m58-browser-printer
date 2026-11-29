import { M58Printer, previewReceipt } from '/src/index.js';

const $ = id => document.getElementById(id);
const printer = new M58Printer();
const labels = { disconnected: 'Sin conexión', connecting: 'Conectando…', connected: 'Conectada', disconnecting: 'Desconectando…', error: 'Revisar conexión' };
let ports = [];
let working = false;
const log = message => {
  const entries = $('log').textContent.split('\n').filter(Boolean);
  entries.push(`[${new Date().toLocaleTimeString('es-CO')}] ${message}`);
  $('log').textContent = entries.slice(-100).join('\n');
  $('log').scrollTop = $('log').scrollHeight;
};

function updateControls() {
  const { supported } = printer.capabilities();
  const idle = printer.state === 'disconnected';
  const active = printer.connected && !working && printer.pendingJobs === 0;
  $('status').textContent = labels[printer.state];
  $('status').className = `badge ${printer.state}`;
  $('connect').disabled = !supported || !idle || working;
  $('baud').disabled = !idle || working;
  $('disconnect').disabled = !['connected', 'error'].includes(printer.state) || working || printer.pendingJobs > 0;
  $('forget').disabled = $('disconnect').disabled;
  $('print').disabled = !active;
  $('test').disabled = !active;
  $('reconnect').disabled = !supported || !idle || working || $('granted').value === '';
  $('refresh').disabled = !supported || working;
}

function receipt() {
  const items = Array.from($('items').children, row => ({
    name: row.querySelector('[data-field="name"]').value,
    quantity: row.querySelector('[data-field="quantity"]').valueAsNumber,
    price: row.querySelector('[data-field="price"]').valueAsNumber,
  }));
  return { business: $('business').value, number: $('number').value,
    customer: $('customer').value, currency: $('currency').value,
    date: new Date().toLocaleString('es-CO'), items, footer: $('footer').value };
}

function updatePreview() {
  try { $('preview').textContent = previewReceipt(receipt()); }
  catch (error) { $('preview').textContent = error.message; }
}

function addItem(name = 'Nuevo producto', quantity = 1, price = 0) {
  const row = document.createElement('tr');
  for (const [field, value, type, label] of [
    ['name', name, 'text', 'Nombre del producto'], ['quantity', quantity, 'number', 'Cantidad'], ['price', price, 'number', 'Precio unitario'],
  ]) {
    const cell = document.createElement('td');
    const input = document.createElement('input');
    input.dataset.field = field; input.type = type; input.value = value;
    input.setAttribute('aria-label', label);
    if (type === 'number') { input.min = field === 'quantity' ? '0.001' : '0'; input.step = field === 'quantity' ? '0.001' : '0.01'; }
    else input.maxLength = 200;
    input.addEventListener('input', updatePreview);
    cell.append(input); row.append(cell);
  }
  const cell = document.createElement('td');
  const remove = document.createElement('button');
  remove.textContent = '×'; remove.setAttribute('aria-label', 'Quitar producto');
  remove.addEventListener('click', () => { row.remove(); updatePreview(); });
  cell.append(remove); row.append(cell); $('items').append(row); updatePreview();
}

async function run(action) {
  working = true; updateControls();
  try { await action(); }
  catch (error) {
    const message = `${error.code ? `${error.code}: ` : ''}${error.message}`;
    log(message); $('result').textContent = message;
  } finally { working = false; updateControls(); }
}

async function refreshPorts() {
  ports = await printer.getGrantedPorts();
  $('granted').replaceChildren();
  const empty = document.createElement('option'); empty.value = ''; empty.textContent = 'Selecciona un puerto autorizado'; $('granted').append(empty);
  ports.forEach((port, index) => {
    const info = port.getInfo();
    const kind = info.bluetoothServiceClassId ? 'Bluetooth SPP' : info.usbVendorId ? `USB ${info.usbVendorId.toString(16)}:${info.usbProductId?.toString(16) ?? '?'}` : 'Serie / COM';
    const option = document.createElement('option'); option.value = String(index); option.textContent = `Puerto autorizado ${index + 1} · ${kind}`; $('granted').append(option);
  });
  log(`${ports.length} puerto(s) con permiso para este sitio.`); updateControls();
}

printer.addEventListener('statechange', event => { log(`Estado: ${labels[event.detail.state]}`); updateControls(); });
printer.addEventListener('queuechange', updateControls);
printer.addEventListener('disconnected', event => {
  if (event.detail.unexpected) {
    log('Se perdió la conexión. Comprueba alimentación y Bluetooth.');
    $('result').textContent = 'Impresora desconectada. Revisa el papel antes de repetir un envío.';
  }
});
printer.addEventListener('progress', event => { $('progress').value = event.detail.bytesSent / event.detail.totalBytes; });

$('connect').addEventListener('click', () => run(async () => {
  // Llamada directa: conserva la activación del clic para el permiso nativo.
  await printer.connect({ baudRate: Number($('baud').value) });
  log(`Puerto abierto: ${JSON.stringify(printer.portInfo)}`);
  $('result').textContent = 'Conectada. Ya puedes enviar una prueba.';
  await refreshPorts();
}));
$('disconnect').addEventListener('click', () => run(async () => { await printer.disconnect(); $('result').textContent = 'Puerto liberado.'; }));
$('forget').addEventListener('click', () => run(async () => { await printer.disconnect({ forget: true }); await refreshPorts(); $('result').textContent = 'Desconectada. Se quitó el permiso del puerto.'; }));
$('refresh').addEventListener('click', () => run(refreshPorts));
$('granted').addEventListener('change', updateControls);
$('reconnect').addEventListener('click', () => run(async () => {
  const port = ports[Number($('granted').value)];
  if (!port) throw new Error('Selecciona un puerto autorizado.');
  await printer.connect({ port, baudRate: Number($('baud').value) });
  $('result').textContent = 'Puerto autorizado conectado. Listo para imprimir.';
}));

async function print(data, mode) {
  $('progress').value = 0; $('result').textContent = 'Enviando comprobante…';
  const report = await printer.printReceipt(data, { mode });
  const message = `Enviados ${report.bytesSent} bytes. Confirma en el papel que salió completo.`;
  log(`${mode}: ${message}`); $('result').textContent = message;
}
$('print').addEventListener('click', () => run(() => print(receipt(), $('mode').value)));
$('test').addEventListener('click', () => run(() => print({ business: 'M58 LL - PRUEBA NAVEGADOR',
  date: new Date().toLocaleString('es-CO'), currency: 'COP', items: [{ name: 'Conexion Web Serial', quantity: 1, price: 1000 }],
  footer: 'Si puede leer esto, el envio desde el navegador funciona.' }, 'text')));
$('add').addEventListener('click', () => addItem());
$('clear').addEventListener('click', () => { $('log').textContent = ''; });
for (const id of ['business', 'number', 'customer', 'currency', 'footer']) $(id).addEventListener('input', updatePreview);

addItem('Café colombiano', 2, 3500);
addItem('Pan de queso', 1, 2500);
const support = printer.capabilities();
$('compatibility').textContent = support.supported ? 'Web Serial disponible. Usa el selector del navegador para autorizar únicamente la impresora.' :
  !support.secureContext ? 'Se requiere HTTPS o http://localhost para solicitar permisos.' : 'Web Serial no está disponible en este navegador. Abre esta página en Chrome o Edge de escritorio.';
$('compatibility').classList.toggle('warning', !support.supported);
log('Aplicación lista. No se han enviado datos a la impresora.');
updateControls();
if (support.supported) refreshPorts().catch(error => log(error.message));
