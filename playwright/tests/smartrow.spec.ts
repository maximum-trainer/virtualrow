import { test, expect } from '../fixtures/crash-watch';
import { openDevices, closeDevices } from '../utils/devices';

// Drive the real SmartRow client through its Bluetooth boundary. The pulley
// is already at 125 m when Start Workout is pressed.
test('a direct SmartRow row drives the HUD and shows the relative force curve', async ({ page }) => {
  await page.addInitScript(() => {
    const device = new EventTarget();
    const data = Object.assign(new EventTarget(), {
      startNotifications: async () => {}, stopNotifications: async () => {},
      value: new DataView(new ArrayBuffer(0)),
    });
    let commands = '';
    const write = {
      async writeValue(bytes: Uint8Array) {
        commands = (commands + String.fromCharCode(...bytes)).slice(-4);
        if (commands.endsWith('\rV@\r')) {
          document.body.dataset['pulleyStarts'] = String(Number(document.body.dataset['pulleyStarts'] ?? 0) + 1);
        }
      },
      stopNotifications: async () => {},
    };
    const gatt = {
      connected: false,
      async connect() { this.connected = true; return this; },
      disconnect() { this.connected = false; device.dispatchEvent(new Event('gattserverdisconnected')); },
      async getPrimaryService(uuid: string) {
        if (!uuid.startsWith('00001234')) throw new Error('Expected the direct SmartRow service');
        return { getCharacteristic: async (id: string) => id.startsWith('00001236') ? data : write };
      },
    };
    Object.defineProperty(navigator, 'bluetooth', { value: {
      requestDevice: async () => Object.assign(device, { name: 'SmartRow 12', gatt }),
    } });
    Object.defineProperty(navigator, 'clipboard', { value: {
      writeText: async (text: string) => { document.body.dataset['copied'] = text; },
    } });
    window.addEventListener('test-drop', () => gatt.disconnect());
    window.addEventListener('test-pulley', (event) => {
      for (const packet of (event as CustomEvent<string[]>).detail) {
        data.value = new DataView(new TextEncoder().encode(packet).buffer);
        data.dispatchEvent(new Event('characteristicvaluechanged'));
      }
    });
  });
  const send = (frames: string[]) => page.evaluate((detail) => {
    window.dispatchEvent(new CustomEvent('test-pulley', { detail }));
  }, frames);

  await page.goto('./');
  // #1627 — the machine is chosen and paired in the devices pop-up; the Row
  // screen's chip says how it stands.
  const start = page.locator('.btn-start-workout');
  const chip = page.getByTestId('device-status-chip-rower');
  await openDevices(page);
  await page.getByTestId('device-type-smartrow').click({ timeout: 15000 });
  await expect(chip).toContainText('SmartRow: Not connected');
  await page.getByRole('button', { name: 'Connect SmartRow', exact: true }).click();
  await expect(chip).toContainText('SmartRow: Connected');
  await expect(page.locator('body')).toHaveAttribute('data-pulley-starts', '1');
  await page.getByTestId('device-type-ftms').click();
  await expect(chip).toContainText('FTMS: Not connected');
  await page.getByTestId('device-type-smartrow').click();
  await expect(chip).toContainText('SmartRow: Connected');
  // Open Debug after pairing so the trace must include earlier notifications.
  await send(['\u0006']);
  await expect(page.getByRole('button', { name: 'Reset counters' })).toBeEnabled();
  await send(['\u0006', '\r\n', 'UNREADABLE-PAYLOAD']);
  await closeDevices(page);
  await page.getByRole('button', { name: '🐛 Debug' }).click();
  const trace = page.getByTestId('smartrow-diagnostics');
  await expect(trace).toContainText('Packets 4', { timeout: 2500 });
  await expect(trace).toContainText('0x06 ×2', { timeout: 1500 });
  await expect(trace).toContainText('Packet 4 · 18 bytes · 0x55');
  await expect(trace).not.toContainText('UNREADABLE');
  await expect(trace).toContainText('Automatic reset sent');
  await expect(trace).toContainText('Waiting for measurements');
  await send(['f0012500241', 'c0012518001800', 'x00125!$*/4;@E', 'y00125HJMPOKIC', 'z00125@;74-(#!']);
  await expect(trace).toContainText('Packets 9');
  await expect(trace).toContainText('c Power ×1');
  await expect(trace).toContainText('z Curve 3/3 ×1');
  await expect(trace).toContainText('First complete force curve');
  await expect(trace).toContainText('First measurement');
  await expect(trace).not.toContainText('c0012518001800');
  await page.getByRole('button', { name: 'Copy SmartRow log' }).click();
  await expect(page.locator('body')).toHaveAttribute('data-copied', /Packets 9[\s\S]*c Power ×1[\s\S]*Automatic reset sent/);
  await page.getByRole('button', { name: '✕', exact: true }).click();
  await openDevices(page);
  await expect(page.getByTestId('devices-dialog')).toContainText('180 W');
  await closeDevices(page);
  // No heart-rate strap: Start opens the pop-up, whose Start row needs only the rower.
  await start.click();
  await page.getByTestId('devices-dialog-start').click();
  await page.waitForURL(/\/row\/?$/, { timeout: 15000 });
  await expect(page.locator('body')).toHaveAttribute('data-pulley-starts', '1');
  await send(['f0012500241', 'c0012518001800']);
  await expect(page.getByTestId('start-callout')).toHaveAttribute('data-phase', 'armed');
  await expect(page.getByTestId('force-curve-panel')).toBeHidden();
  await send(['f0013700241', 'd001372400030', 'e00137205207']);
  await send(['c0013718701870', 'x00137!$*/4;@E', 'y00137HJMPOKIC', 'z00137@;74-(#!']);
  const card = (name: string) => page.locator('.stroke-headline-item').filter({ hasText: name }).locator('.stroke-headline-value');
  await expect(card('Power')).toHaveText('187', { timeout: 15000 });
  await expect(card('Meters').first()).toHaveText('12');
  // #1631 FR7 — the strokes overlay draws the curve; no separate panel beside it.
  await expect(page.getByTestId('stroke-panel-curve')).toBeVisible();
  await expect(page.getByTestId('force-curve-panel')).toBeHidden();

  await page.evaluate(() => window.dispatchEvent(new Event('test-drop')));
  const reconnect = page.getByRole('button', { name: 'Reconnect SmartRow' });
  await expect(reconnect).toBeVisible();
  await reconnect.dispatchEvent('click');
  await expect(reconnect).toBeHidden();
  await expect(page.locator('body')).toHaveAttribute('data-pulley-starts', '2');
  await send(['f0014000241', 'c0014019001900']);
  await expect(card('Power')).toHaveText('190');
  await expect(card('Meters').first()).toHaveText('15');
});
