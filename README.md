# M58 LL desde el navegador

Librería JavaScript sin dependencias de ejecución para imprimir comprobantes ESC/POS en una M58 LL mediante **Web Serial**. Incluye una aplicación local para solicitar permisos, conectar, imprimir y diagnosticar fallos.

Repositorio público: [cescodevadmin00/m58-browser-printer](https://github.com/cescodevadmin00/m58-browser-printer). Licencia [MIT](LICENSE).

**Para agentes y desarrolladores:** [guía de integración completa](docs/INTEGRACION_AGENTES.md), con parámetros, contrato de datos, modos de impresión, Canvas, QR/códigos de barras como imagen y manejo de errores. Las [instrucciones AGENTS.md](AGENTS.md) sirven como entrada para agentes de programación.

## Instalar en una aplicación

```sh
npm install github:cescodevadmin00/m58-browser-printer#v0.1.0
```

```js
import { M58Printer } from 'm58-browser-printer';
```

La instalación procede del repositorio GitHub; no requiere publicación en el registro npm. También puedes copiar ambos archivos de `src/` como se explica más abajo.

## Ejecutar la prueba

Con Node.js 20 o superior:

```powershell
npm.cmd start
```

Abrir **http://localhost:8787** en Chrome o Edge de escritorio. `npm.cmd` evita el bloqueo de `npm.ps1` por la política de scripts de PowerShell. La demo y la librería no requieren instalar paquetes para ejecutarse.

1. Encender la impresora, colocar papel térmico y emparejarla desde Bluetooth de Windows.
2. Pulsar **Conectar y dar permiso**. Elegir la impresora Bluetooth o su puerto COM **saliente**. En el equipo de desarrollo corresponde a **BlueTooth Printer / COM8**; el número puede cambiar en otros equipos.
3. Pulsar **Imprimir prueba de texto** para comprobar el transporte y los comandos básicos.
4. Pulsar **Imprimir comprobante** con el modo **Imagen** para probar tildes, ñ y caracteres Unicode.
5. Pulsar **Desconectar** para liberar el puerto, o **Desconectar y quitar permiso** para revocar la autorización de ese puerto.

No abrir el puerto simultáneamente desde otra pestaña, aplicación o script. Un puerto entrante de Bluetooth no sirve para iniciar la conexión a la impresora.

El servidor escucha únicamente en `127.0.0.1` y sirve archivos de la demo y de la librería. No es un puente de impresión: **los datos viajan directamente del navegador a la impresora**. Para usar otro puerto HTTP: `$env:PORT = '8788'` antes de iniciar. Los permisos del navegador están asociados al origen, incluido el puerto HTTP: `localhost` y `127.0.0.1` tienen permisos distintos.

## Integración

Copiar **los dos archivos de `src/`** a la aplicación y servirlos como módulos JavaScript desde HTTPS o localhost.

```html
<button id="connect">Conectar impresora</button>
<button id="print">Imprimir</button>
<script type="module" src="./mi-impresora.js"></script>
```

```js
// mi-impresora.js
import { M58Printer } from './src/index.js';

const printer = new M58Printer({ baudRate: 9600 });

document.querySelector('#connect').addEventListener('click', async () => {
  try {
    // Invocar desde el clic; no abrir permisos automáticamente al cargar la página.
    await printer.connect();
    console.log('Conectada', printer.portInfo);
  } catch (error) {
    console.error(error.code, error.message);
  }
});

document.querySelector('#print').addEventListener('click', async () => {
  try {
    const report = await printer.printReceipt({
      business: 'Mi negocio',
      taxId: '900123456',
      number: '0001',
      date: new Date().toLocaleString('es-CO'),
      customer: 'María Muñoz',
      currency: 'COP',
      items: [
        { name: 'Café colombiano', quantity: 2, price: 3500 },
        { name: 'Pan de queso', quantity: 1, price: 2500 },
      ],
      payment: 'Efectivo',
      footer: '¡Gracias por su compra!',
    }, { mode: 'raster' });
    console.log(`Enviados ${report.bytesSent} bytes; revisar el papel.`);
  } catch (error) {
    console.error(error.code, error.message);
  }
});
```

Los precios son valores numéricos en la moneda indicada. `tax` y `discount` son **importes**, no porcentajes, y se suman o restan al subtotal. El total se calcula en centavos y cada línea se redondea al centavo. `date` es un texto proporcionado por la aplicación; la librería no asigna números de comprobante, impuestos ni validez fiscal.

## Métodos y eventos

| API | Uso |
| --- | --- |
| `capabilities()` | Devuelve `supported`, `serial` y `secureContext`. |
| `connect({ baudRate?, requestOptions? })` | Solicita permiso y abre el puerto seleccionado. Debe llamarse desde una interacción. |
| `getGrantedPorts()` | Lista únicamente los puertos ya autorizados para el sitio; no conecta. |
| `connect({ port, baudRate? })` | Abre un puerto autorizado seleccionado explícitamente por la aplicación. |
| `printReceipt(data, { mode: 'raster' })` | Genera un comprobante Unicode mediante Canvas y lo envía en bandas GS v 0 de 384 puntos. Modo predeterminado. |
| `printReceipt(data, { mode: 'text' })` | Texto ESC/POS ASCII de 32 columnas: translitera tildes y ñ; otros caracteres sin equivalente se convierten en `?`. |
| `printBytes(uint8Array)` | Envía comandos ESC/POS avanzados mediante la misma cola. No usar UTF-8 directamente como texto de impresora. |
| `disconnect({ forget?: true })` | Espera los trabajos ya aceptados y libera el puerto. `forget` elimina su permiso cuando el navegador lo permite. |
| `dispose()` | Desconecta y retira el listener de desconexiones de esta instancia. |
| `state`, `connected`, `pendingJobs`, `portInfo` | Consulta el estado y la cola. |

También se exportan `receiptLines`, `previewReceipt`, `encodeTextReceipt`, `encodeRasterReceipt` y `encodeRaster` para preparar datos sin enviarlos.

```js
printer.addEventListener('statechange', ({ detail }) => console.log(detail.state));
printer.addEventListener('progress', ({ detail }) => {
  console.log(detail.bytesSent, detail.totalBytes);
});
printer.addEventListener('disconnected', ({ detail }) => console.log(detail.unexpected));
printer.addEventListener('queuechange', ({ detail }) => console.log(detail.pendingJobs));
printer.addEventListener('sent', ({ detail }) => console.log(detail));
```

Estados: `disconnected`, `connecting`, `connected`, `disconnecting`, `error`. Los errores de las operaciones se reciben al rechazar su promesa; usar `try/catch`. `PrinterError.code` distingue, entre otros, `CANCELLED`, `PERMISSION`, `BUSY`, `CONNECTION`, `NOT_CONNECTED`, `DISCONNECTED`, `WRITE_FAILED` y `WRITE_TIMEOUT`.

La configuración predeterminada es **9600, 8N1, sin control de flujo**, bloques de 128 bytes y 20 ms entre bloques. Se envían hasta 20 trabajos en cola, completos y en orden. `chunkSize`, `chunkDelay`, `writeTimeout` y `maxQueuedJobs` pueden ajustarse en el constructor. Para una variante con otro baud rate, consultar su autotest. La librería no cambia persistentemente la configuración de la impresora.

`confirmed: false` significa que Web Serial recibió los bytes, **no que un sensor haya confirmado una impresión física**. No se consulta el estado del papel ni la batería. No se hacen reintentos automáticos ante errores: podrían duplicar un comprobante. Tras un fallo de escritura, revisar el papel y desconectar antes de reconectar.

## Compatibilidad y permisos

- **Objetivo probado del desarrollo:** Windows con Bluetooth Classic SPP. Chrome documenta compatibilidad SPP mediante Web Serial desde su versión 117 de escritorio.
- La aplicación comprueba `navigator.serial` en ejecución. Usar un navegador que lo exponga; no se presupone compatibilidad universal en Safari, Firefox, móviles o navegadores integrados.
- Bluetooth SPP usa **Web Serial**, no la API Web Bluetooth para dispositivos BLE. No necesita UUID GATT ni un filtro USB inventado.
- La selección inicial requiere un clic y un contexto seguro: **HTTPS o localhost**. No abrir `demo/index.html` directamente como archivo.
- Para una aplicación embebida, también se debe permitir `serial` en la política de permisos y en el iframe correspondiente. La demo está pensada para abrirse como página principal.
- Una variante USB que exponga un puerto serie también puede seleccionarse. **USB de clase impresora sin puerto serie, BLE GATT, red y puentes nativos no están implementados.** No hace falta cambiar drivers para la conexión Bluetooth comprobada.
- Imagen conserva las tildes por rasterización. Requiere Canvas y soporte `GS v 0` del firmware; si la variante no lo admite, probar el modo texto. El ancho predeterminado es 384 puntos / papel de 58 mm. No se envían comandos de corte: esta impresora portátil puede requerir rasgado manual.

Fuentes técnicas: [Web Serial y Bluetooth SPP en Chrome](https://developer.chrome.com/blog/serial-over-bluetooth/), [apertura y escritura de puertos](https://developer.chrome.com/docs/capabilities/serial/), [especificación Web Serial](https://serial.spec.whatwg.org/).

## Verificación

```powershell
npm.cmd install
npm.cmd test
npm.cmd run test:browser
```

Las pruebas de navegador usan Google Chrome instalado mediante Playwright. Comprueban la interfaz y el raster con un transporte simulado; **no conceden permisos ni prueban la impresora física**.

El 28 de noviembre de 2026 se verificó la M58 LL real por Bluetooth en Windows:

- Diagnóstico nativo: COM8 a 9600 baudios, 285 bytes ESC/POS. El usuario confirmó una impresión correcta y legible.
- Demo en Chrome: el usuario concedió el permiso, conectó y confirmó que **la prueba de texto y el comprobante en modo Imagen imprimieron correctamente, incluidas las tildes**.
- Pruebas automatizadas: 19 pruebas de librería y 5 pruebas en Chrome aprobadas. Las simulaciones de transporte complementan la prueba manual de hardware.

Estos resultados corresponden a esta unidad y su firmware; otras variantes deben comprobarse con la demo.

Para repetir únicamente el diagnóstico nativo en Windows, primero desconectar el navegador:

```powershell
powershell.exe -NoProfile -ExecutionPolicy Bypass -File scripts/test-printer.ps1 -Port COM8
```

Este comando **imprime un comprobante real** y sirve para distinguir problemas del hardware de los permisos del navegador. No es necesario para usar la librería.
