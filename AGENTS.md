# Instrucciones para agentes

## Integrar la impresora en otra aplicación

Lee primero **[docs/INTEGRACION_AGENTES.md](docs/INTEGRACION_AGENTES.md)**. Contiene el contrato de datos, todos los parámetros admitidos, ejemplos de conexión e impresión y los límites de esta implementación.

- Implementación: `src/index.js` gestiona Web Serial y la cola; `src/receipt.js` genera texto y raster ESC/POS.
- Objetivo comprobado: M58 LL, papel de 58 mm, 384 puntos, Bluetooth Classic SPP en Windows con Chrome. Conexión predeterminada: 9600 baudios, 8N1, sin control de flujo.
- Solicita permiso con `printer.connect()` desde un clic. No sustituyas Web Serial por Web Bluetooth BLE ni inventes UUID GATT, VID/PID, PIN o un puerto COM universal.
- Usa `printReceipt(data, { mode: 'raster' })` para conservar tildes y ñ. Usa `mode: 'text'` para ASCII rápido. Para imágenes propias, `encodeRaster` + `printBytes`.
- La librería no exporta `printQR`, `printBarcode`, `printImage`, `printHTML` ni `printText`. Para composiciones personalizadas usa los ejemplos de la guía; no documentes métodos inexistentes.
- QR y códigos de barras pueden dibujarse en Canvas con un generador externo y enviarse como raster. No afirmes que los comandos nativos de QR, códigos de barras, corte o apertura de cajón fueron verificados en esta M58 LL.
- Conserva la cola, el envío por bloques y la ausencia de reintentos automáticos: un fallo podría haber dejado un comprobante parcial. `confirmed: false` no confirma papel impreso.

## Trabajar en este repositorio

- Mantén los módulos del navegador sin dependencias de ejecución. Node se usa para servir la demo y para pruebas.
- Documenta en español y conserva los ejemplos alineados con las exportaciones reales.
- Para cambios de comportamiento ejecuta `npm test` y `npm run test:browser` con Chrome instalado. En PowerShell usa `npm.cmd` si se bloquea `npm.ps1`.
- Las pruebas de navegador simulan el transporte, salvo la comprobación de disponibilidad de Web Serial. No prueban el hardware ni conceden permisos reales.
- Las pruebas físicas consumen papel. Ejecútalas cuando el usuario solicite o autorice una impresión; identifica la impresora seleccionada y registra el resultado observado, sin inferirlo de los bytes enviados.
- No subas `node_modules`, perfiles del navegador, registros, resultados de pruebas, credenciales ni datos reales de clientes.
