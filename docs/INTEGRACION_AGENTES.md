# Integración M58 LL para agentes y desarrolladores

## 1. Alcance y elección del tipo de impresión

Este documento describe **la API real de la versión 0.1.0**. El hardware verificado es una M58 LL por Bluetooth Classic SPP, en Windows con Chrome. Se probaron físicamente un comprobante ASCII y otro raster con tildes y ñ. La compatibilidad de otras unidades depende de su firmware.

| Necesidad | Ruta de integración | Estado |
| --- | --- | --- |
| Comprobante con productos, cantidades y total | `printReceipt(data, { mode: 'text' })` | Comprobado físicamente; ASCII sin tildes. |
| Comprobante con tildes, ñ y caracteres Unicode | `printReceipt(data, { mode: 'raster' })` | Comprobado físicamente; recomendado. El glifo debe existir en las fuentes del navegador. |
| Texto libre, tickets de turnos o cocina | `printBytes(bytes)` con ASCII ESC/POS, o Canvas + raster | Ejemplo en §6; composición de la aplicación. |
| Logo, firma, diseño personalizado o imagen | Canvas RGBA → `encodeRaster` → `printBytes` | Usa el mismo transporte raster comprobado; cada diseño requiere comprobar legibilidad. |
| QR, EAN, Code128 u otros códigos | Generador externo → Canvas → raster | No hay generador de códigos integrado. Verificar el escaneo de la impresión. |
| QR/códigos de barras nativos del firmware | Comandos propios por `printBytes` | No implementados como API ni verificados físicamente. Consultar el manual exacto. |
| HTML/PDF | Renderizar primero a Canvas con herramientas de la aplicación | No hay conversor HTML/PDF integrado ni envío directo de esos formatos. |
| Etiquetas adhesivas con separación o marca negra | Requiere confirmar papel, sensores y firmware | No se implementa control de etiquetas ni sensores. |
| Corte automático, cajón de dinero, batería o sensor de papel | Requiere soporte específico del hardware | No implementado ni comprobado. No enviar comandos por suposición. |

La librería imprime monocromo. No usa el diálogo `window.print()`, drivers de cola de impresión ni un servicio local de impresión.

## 2. Obtener e importar

En un proyecto con bundler, instalar desde GitHub con una versión fijada:

```sh
npm install github:cescodevadmin00/m58-browser-printer#v0.1.0
```

```js
import {
  M58Printer, PrinterError,
  previewReceipt, receiptLines,
  encodeTextReceipt, encodeRasterReceipt, encodeRaster,
} from 'm58-browser-printer';
```

No se requiere publicación en el registro npm para esta instalación. Para una aplicación sin bundler, copiar **ambos** archivos `src/index.js` y `src/receipt.js`, conservar sus rutas relativas e importar `./src/index.js` desde un `<script type="module">` externo. Servir con MIME JavaScript desde HTTPS o localhost.

En React, Vue o aplicaciones con SSR, crear la instancia **en el cliente**, cuando `navigator` exista. Mantener una instancia por sesión de impresora y llamar a `dispose()` al terminar. Una instancia creada en el servidor no adquiere las capacidades del navegador al hidratarse.

## 3. Conexión, permisos y parámetros

```js
const printer = new M58Printer({
  baudRate: 9600,
  chunkSize: 128,
  chunkDelay: 20,
  writeTimeout: 10000,
  maxQueuedJobs: 20,
});

const support = printer.capabilities();
// { secureContext: boolean, serial: boolean, supported: boolean }
```

| Parámetro del constructor | Predeterminado | Unidad y validación |
| --- | --- | --- |
| `baudRate` | `9600` | Entero positivo; el sistema debe admitirlo y debe coincidir con la configuración del dispositivo. |
| `chunkSize` | `128` | Bytes por escritura; entero de 1 a 4096. |
| `chunkDelay` | `20` | Milisegundos después de cada bloque; número finito de 0 a 1000. |
| `writeTimeout` | `10000` | Milisegundos por operación `writer.write`; número finito mayor o igual a 1. No es un timeout de conexión ni del trabajo completo. |
| `maxQueuedJobs` | `20` | Entero positivo; incluye el trabajo activo. |
| `serial` | `navigator.serial` | Inyección de transporte para pruebas; en producción usar el predeterminado. |
| `secureContext` | `globalThis.isSecureContext` | Inyección para pruebas; en producción no falsear la comprobación del navegador. |

`connect()` abre con **8 bits de datos, 1 bit de parada, paridad `none`, flujo `none`, buffer de 4096 bytes**. Estos parámetros, salvo los baudios, no son configurables mediante esta API. El modelo usa papel de **58 mm**, ancho imprimible **384 puntos** (48 bytes por fila raster, aproximadamente 48 mm a 8 puntos/mm).

```js
// Cargar/importar la librería antes del clic, no mediante una petición lenta dentro del clic.
connectButton.addEventListener('click', async () => {
  try {
    // La llamada debe ocurrir directamente durante la activación del usuario.
    await printer.connect({ baudRate: 9600 });
    // Habilitar Imprimir solo después de que esta promesa termine.
  } catch (error) {
    showError(error.message);
  }
});
```

`connect({ port?, baudRate?, requestOptions? })` admite un `SerialPort` previamente autorizado o las opciones estándar de `navigator.serial.requestPort()`. Omitir `requestOptions` para mostrar Bluetooth SPP y puertos COM. No filtrar solo por USB en una conexión Bluetooth.

Antes de conectar:

1. Encender la impresora con papel y emparejarla en el sistema operativo. No hay PIN universal documentado por esta librería.
2. Abrir la aplicación en **HTTPS o localhost**. Un HTTP de LAN como `http://192.168.x.x` no ofrece el mismo contexto seguro.
3. Comprobar `printer.capabilities().supported`; ofrecer instrucciones si es falso.
4. El usuario elige la impresora en el selector nativo. En el equipo probado se llamó **BlueTooth Printer** y se mapeó al COM saliente **COM8**. Estos valores son locales, no identificadores universales ni argumentos de `connect()`.
5. Cerrar otras pestañas o programas que tengan abierto el puerto.

Los permisos se asocian al origen, incluido el puerto HTTP. No se pueden almacenar permisos reales en `localStorage` ni concederlos con una bandera de la aplicación. `getInfo()` no garantiza nombre, dirección Bluetooth ni número COM; `bluetoothServiceClassId` identifica el servicio, no una impresora única.

Reconectar a un puerto ya autorizado requiere que la aplicación presente una selección explícita si existen varios:

```js
const ports = await printer.getGrantedPorts();
// Mostrar ports al usuario; no asumir que ports[0] es la M58 LL.
// Después de elegir un objeto SerialPort:
await printer.connect({ port: selectedPort });

await printer.disconnect();               // conserva el permiso
// O, mientras la sesión aún está conectada:
await printer.disconnect({ forget: true }); // cierra y revoca ese permiso
```

La revocación con `forget` necesita la sesión/puerto actual. Después de desconectar sin `forget`, eliminar el permiso desde la configuración del navegador o seleccionar y conectar de nuevo ese puerto.

Si se integra en un iframe, coordinar `Permissions-Policy` del documento superior y `allow="serial"` del iframe, conforme al origen permitido. La demo usa una página principal con `Permissions-Policy: serial=(self)`.

## 4. Contrato de datos del comprobante

```js
const data = {
  business: 'Café Ñandú',
  address: 'Calle de ejemplo 123',
  taxId: 'NIT-DE-EJEMPLO',
  number: 'DEMO-0001',
  date: new Date().toLocaleString('es-CO'),
  customer: 'María Muñoz',
  currency: 'COP',
  items: [
    { name: 'Café colombiano', quantity: 2, price: 3500 },
    { name: 'Pan de queso', quantity: 1, price: 2500 },
  ],
  tax: 0,
  discount: 0,
  payment: 'Efectivo',
  footer: '¡Gracias por su compra!',
};
```

| Campo | Tipo de entrada recomendado | Reglas y valor predeterminado |
| --- | --- | --- |
| `items` | Array de objetos | Obligatorio; entre 1 y 200 productos. |
| `items[].name` | `string` | Obligatorio; no vacío después de limpiar espacios/controles. Se divide para ajustarse al ancho. |
| `items[].price` | `number` | Obligatorio; precio unitario finito y no negativo, en unidades de moneda, no en centavos. |
| `items[].quantity` | `number` | Predeterminado `1`; finito, mayor que 0 y menor o igual a 1 000 000; admite fracciones. |
| `business` | `string` | Opcional; predeterminado `COMPROBANTE`; centrado y en negrita. |
| `address`, `taxId` | `string` | Opcionales; centrados; `taxId` recibe el prefijo `NIT:`. |
| `number`, `date`, `customer` | `string` | Opcionales; solo se imprimen los valores recibidos, sin generación automática. |
| `currency` | `string` | Predeterminado `COP`; código de moneda válido para `Intl.NumberFormat`, por ejemplo `USD` o `EUR`. Locale fijo `es-CO`. |
| `tax`, `discount` | `number` | Predeterminado `0`; importes finitos no negativos, no porcentajes. |
| `payment` | `string` | Opcional; etiqueta informativa, sin procesar pagos ni calcular cambio. |
| `footer` | `string` | Predeterminado `¡Gracias por su compra!`; `''` permite dejar el mensaje vacío. |

`price`, `quantity`, `tax` y `discount` deben ser números, no valores como `"3.500"`. Convertir y validar los formularios antes del envío. No enviar funciones ni elementos DOM como parte de `data`: el comprobante se copia mediante `structuredClone` cuando se encola.

Cálculo: precio redondeado a centavos → importe de cada producto redondeado a centavos → subtotal → `subtotal + tax - discount`. Se rechazan importes fuera del rango seguro y totales negativos. El ejemplo tiene subtotal y total **9500 COP**. No se incluyen impuestos automáticamente a partir de tasas, ni descuentos por producto, saldo, vuelto o validez fiscal.

Los campos de texto se normalizan y se retiran caracteres de control ESC/POS. No usar saltos de línea embebidos para diseñar el ticket: se convierten en espacios. Para una composición libre ver §6.

## 5. Modos y opciones de impresión

```js
const preview = previewReceipt(data, { columns: 32 }); // no imprime
const report = await printer.printReceipt(data, {
  mode: 'raster',
  columns: 32,
  bandHeight: 24,
  threshold: 170,
});
// { bytesSent: number, transport: 'serial', confirmed: false }
```

| Opción | Predeterminado | Uso |
| --- | --- | --- |
| `mode` | `'raster'` | Solo `'raster'` o `'text'`. No existen modos `'qr'`, `'html'`, `'pdf'` ni `'image'`. |
| `columns` | `32` | Entero de 24 a 48, para dividir y distribuir el contenido. En la fuente nativa predeterminada de esta M58 usar **32**: elegir 48 no reduce la fuente ni ensancha el papel. |
| `bandHeight` | `24` | Solo raster; filas por comando, entero de 1 a 255. Mantener el valor predeterminado para el buffer de la M58. |
| `threshold` | `170` | Solo raster; luminancia menor que el umbral produce negro. Número finito de 0 a 255. Más alto convierte más grises en negro. |

**Texto:** inicializa con `ESC @`, sale del modo Kanji con `FS .`, aplica alineación y negrita, envía ASCII y termina con tres saltos de línea. `María Muñoz` se convierte en `Maria Munoz`. Los caracteres sin equivalente se convierten en `?`; `€` se sustituye por `EUR`. No configurar un code page arbitrario ni pasar UTF-8 directamente al firmware.

**Raster:** Canvas de 384 puntos de ancho, fuente `19px monospace`, 28 puntos de alto por línea, margen superior/inferior de 8 puntos, blanco y negro por umbral. El alto calculado debe ser como máximo 16384 puntos; comprobantes demasiado largos deben dividirse. Se envía con `GS v 0` en bandas y tres saltos de línea finales. `columns` no modifica estos tamaños ni el ancho de imagen. No hay opciones públicas `fontSize`, `dpi`, `paperWidth`, `cut` o `copies`.

Para varias copias, enviar trabajos separados mediante la cola y etiquetar las copias desde la aplicación. Si un envío falla, detener ese flujo y comprobar el papel antes de repetirlo.

## 6. Composiciones personalizadas

### Imagen, logo, texto Unicode libre o diseño propio

Este ejemplo usa únicamente exportaciones existentes. El Canvas debe medir como máximo **384 puntos de ancho** para esta impresora; su ancho debe ser múltiplo de 8.

```js
import { encodeRaster } from 'm58-browser-printer';

async function printCanvas(printer, canvas) {
  if (canvas.width < 8 || canvas.width > 384 || canvas.width % 8 !== 0 ||
      canvas.height < 1 || canvas.height > 16384) {
    throw new RangeError('Canvas fuera del área de impresión de la M58 LL.');
  }
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) throw new Error('Canvas 2D no disponible.');
  const rgba = ctx.getImageData(0, 0, canvas.width, canvas.height).data;
  return printer.printBytes(encodeRaster(rgba, canvas.width, canvas.height, {
    bandHeight: 24,
    threshold: 170,
  }));
}

await document.fonts.ready;
const canvas = document.createElement('canvas');
canvas.width = 384;
canvas.height = 160;
const ctx = canvas.getContext('2d');
ctx.fillStyle = '#fff';
ctx.fillRect(0, 0, canvas.width, canvas.height);
ctx.fillStyle = '#000';
ctx.font = 'bold 28px monospace';
ctx.fillText('TURNO 042', 16, 48, 352);
ctx.font = '20px monospace';
ctx.fillText('María Muñoz', 16, 100, 352);
// Ejecutar cuando el usuario solicite imprimir y printer.connected sea true.
await printCanvas(printer, canvas);
```

La función genérica `encodeRaster(rgba, width, height, options)` permite anchos de 8 a 576; el agente debe **limitar a 384 para la M58 LL**. `rgba` contiene exactamente `width * height * 4` valores RGBA. La transparencia se compone sobre blanco. El codificador prepara bytes; solo `printBytes` los envía. No sustituye un generador QR ni un lector de imágenes.

Para un logo, cargar la imagen y esperar `image.decode()` antes de `drawImage`. Usar el mismo origen o CORS correcto para poder leer los píxeles. Ajustar el contraste y dibujar con proporción conservada; una foto a color se reducirá a blanco/negro sin tramado fotográfico.

Para **QR o códigos de barras**, elegir un generador mantenido en la aplicación que produzca Canvas. Usar módulos de tamaño entero, fondo blanco y el margen de silencio exigido por el formato; no estirar de forma desigual ni recortar. Componer el código dentro de los 384 puntos y llamar a `printCanvas`. Validar los datos del código y **comprobar con un lector que el papel impreso escanea** antes de afirmar compatibilidad. No están incluidas dependencias para generar estos símbolos.

### Texto ASCII libre

Para tickets sin el esquema de productos, preparar líneas ASCII de hasta 32 caracteres, sin controles, y enviarlas en un único trabajo. Aquí se usa `TextEncoder` solo **después de validar que la entrada es ASCII**:

```js
function asciiTicket(lines) {
  if (!Array.isArray(lines) || lines.length === 0 ||
      lines.some(line => typeof line !== 'string' || !/^[\x20-\x7e]{0,32}$/.test(line))) {
    throw new TypeError('Se requieren líneas ASCII de hasta 32 caracteres.');
  }
  const content = new TextEncoder().encode(lines.join('\n') + '\n\n\n');
  const bytes = new Uint8Array(7 + content.length);
  bytes.set([0x1b, 0x40, 0x1c, 0x2e, 0x1b, 0x61, 0]);
  bytes.set(content, 7);
  return bytes;
}

await printer.printBytes(asciiTicket(['TURNO 042', 'Caja 1', 'Gracias']));
```

No intercalar varios `printBytes` para un mismo ticket si otras acciones pueden imprimir entre ellos. Construir primero todos los bytes y encolar una sola vez. No enviar texto arbitrario de clientes a `printBytes` sin validación.

## 7. Eventos, fallos y entrega

| Evento | Campos de `event.detail` |
| --- | --- |
| `statechange` | `state`: `disconnected`, `connecting`, `connected`, `disconnecting` o `error`. |
| `queuechange` | `pendingJobs`: cantidad de trabajos activos/pendientes. |
| `progress` | `bytesSent`, `totalBytes`: progreso de envío, por trabajo. |
| `sent` | `bytesSent`, `transport: 'serial'`, `confirmed: false`. |
| `disconnected` | `unexpected`: desconexión imprevista o cierre solicitado. |

Las promesas de los métodos son la fuente de errores. Capturarlas siempre. `PrinterError.code` puede ser:

| Código | Acción de la aplicación |
| --- | --- |
| `CANCELLED` | Permitir volver a pulsar Conectar; el usuario no seleccionó dispositivo. |
| `INSECURE_CONTEXT`, `UNSUPPORTED`, `PERMISSION` | Corregir origen, navegador o política/permisos antes de intentar otra vez. |
| `BUSY`, `CONNECTION` | Revisar si otra sesión usa el puerto; verificar encendido, emparejado y puerto saliente. |
| `NOT_CONNECTED`, `DISCONNECTED` | Solicitar reconexión explícita al dispositivo correcto. |
| `QUEUE_FULL` | Esperar a que termine la cola antes de aceptar más trabajos. |
| `WRITE_FAILED`, `WRITE_TIMEOUT` | Mostrar `error.bytesSent`; revisar el papel y desconectar antes de repetir manualmente. El bloque que falló podría haber llegado parcialmente. |
| `CLOSE_FAILED` | Seguir el mensaje: puede ser necesario cerrar la pestaña para liberar el puerto. |
| `FORGET_UNSUPPORTED` | Quitar el permiso desde los ajustes del sitio. |

Datos inválidos pueden producir `TypeError` o `RangeError` sin `code`. La aplicación también debe capturarlos.

No reintentar trabajos automáticamente, no cambiar a otro puerto por índice y no presentar `sent` como confirmación de impresión física. El timeout cuenta una escritura, no mide el estado del papel. La librería no implementa lectura de estado ni detección de fin físico de impresión.

## 8. Referencias y verificación de una integración

- [Demo y ejecución local](../README.md#ejecutar-la-prueba).
- [Implementación de conexión y cola](../src/index.js) y [codificadores reales](../src/receipt.js).
- [Chrome: Bluetooth SPP mediante Web Serial](https://developer.chrome.com/blog/serial-over-bluetooth/).
- [Chrome: permisos, apertura y escritura](https://developer.chrome.com/docs/capabilities/serial/).
- [Epson: referencia ESC/POS](https://download4.epson.biz/sec_pubs/pos/reference_en/escpos/commands.html). Esta referencia describe el protocolo Epson; no acredita todas las funciones de un firmware M58 LL. `GS v 0` se mantiene aquí por la compatibilidad verificada en esta unidad.

Para aceptar la integración: probar cancelación del selector, conexión autorizada, el comprobante de texto, el raster con `María Muñoz`, importes correctos, desconexión y reconexión. Los diseños con QR o códigos de barras requieren además lectura del código impreso. Registrar el navegador, sistema, modelo/firmware y resultado en papel. Las pruebas automatizadas no sustituyen esa confirmación física.
