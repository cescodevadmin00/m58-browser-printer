import { test, expect } from '@playwright/test';

test('Chrome real expone Web Serial en localhost sin conectar automáticamente', async ({ page }) => {
  const errors = []; page.on('pageerror', error => errors.push(error.message));
  await page.goto('/');
  await expect(page.locator('#compatibility')).toContainText('Web Serial disponible');
  await expect(page.locator('#connect')).toBeEnabled();
  await expect(page.locator('#print')).toBeDisabled();
  expect(errors).toEqual([]);
});

// Estos tests verifican la UI y Canvas. No eluden ni prueban permisos reales.
async function fakeSerial(page, { cancel = false } = {}) {
  await page.addInitScript(({ cancel }) => {
    const mock = window.__printer = { requests: 0, opens: 0, writes: [], cancel, forgotten: false };
    const port = {
      getInfo: () => ({ bluetoothServiceClassId: '00001101-0000-1000-8000-00805f9b34fb' }),
      async open() { mock.opens++; this.writable = new WritableStream({ write: bytes => { mock.writes.push(Array.from(bytes)); } }); },
      async close() { this.writable = null; },
      async forget() { mock.forgotten = true; },
    };
    const serial = new EventTarget();
    serial.requestPort = async () => { mock.requests++; if (mock.cancel) throw new DOMException('Cancelado', 'NotFoundError'); return port; };
    serial.getPorts = async () => mock.forgotten ? [] : [port];
    Object.defineProperty(navigator, 'serial', { value: serial, configurable: true });
  }, { cancel });
}

test('sin permiso no imprime; conecta, imprime texto y raster, desconecta y olvida', async ({ page }) => {
  await fakeSerial(page);
  const errors = []; page.on('pageerror', error => errors.push(error.message));
  await page.goto('/');
  await expect(page.locator('#preview')).toContainText('María Muñoz');
  await expect(page.locator('#print')).toBeDisabled();
  expect(await page.evaluate(() => window.__printer.requests)).toBe(0);
  await page.locator('#connect').click();
  await expect(page.locator('#status')).toHaveText('Conectada');
  await page.locator('#test').click();
  await expect(page.locator('#result')).toContainText('Enviados');
  expect(await page.evaluate(() => new TextDecoder().decode(new Uint8Array(window.__printer.writes.flat())))).toContain('PRUEBA NAVEGADOR');
  await page.evaluate(() => { window.__printer.writes = []; });
  await page.locator('#print').click();
  await expect(page.locator('#result')).toContainText('Enviados', { timeout: 15000 });
  const raster = await page.evaluate(() => window.__printer.writes.flat());
  expect(raster.slice(7, 15)).toEqual([29, 118, 48, 0, 48, 0, 24, 0]);
  expect(raster.length).toBeGreaterThan(10000);
  await page.locator('#forget').click();
  await expect(page.locator('#status')).toHaveText('Sin conexión');
  await expect(page.locator('#print')).toBeDisabled();
  expect(await page.evaluate(() => window.__printer.forgotten)).toBe(true);
  expect(errors).toEqual([]);
});

test('cancelación deja reintentar; entradas con HTML se muestran como texto', async ({ page }) => {
  await fakeSerial(page, { cancel: true }); await page.goto('/');
  await page.locator('#connect').click();
  await expect(page.locator('#result')).toContainText('CANCELLED');
  await expect(page.locator('#connect')).toBeEnabled();
  await page.locator('#business').fill('<img src=x onerror=alert(1)>');
  await expect(page.locator('#preview')).toContainText('<img');
  expect(await page.locator('#preview img').count()).toBe(0);
});

test('permiso previo requiere selección explícita; permite reconectar sin selector', async ({ page }) => {
  await fakeSerial(page); await page.goto('/');
  await expect(page.locator('#granted option')).toHaveCount(2);
  await expect(page.locator('#reconnect')).toBeDisabled();
  await page.locator('#granted').selectOption('0');
  await page.locator('#reconnect').click();
  await expect(page.locator('#status')).toHaveText('Conectada');
  expect(await page.evaluate(() => window.__printer.requests)).toBe(0);
  await page.locator('#disconnect').click();
  await expect(page.locator('#status')).toHaveText('Sin conexión');
});

test('sin Web Serial muestra instrucciones; móvil mantiene controles visibles', async ({ page }) => {
  await page.addInitScript(() => Object.defineProperty(navigator, 'serial', { value: undefined }));
  await page.setViewportSize({ width: 390, height: 844 }); await page.goto('/');
  await expect(page.locator('#compatibility')).toContainText('no está disponible');
  await expect(page.locator('#connect')).toBeDisabled();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
});
