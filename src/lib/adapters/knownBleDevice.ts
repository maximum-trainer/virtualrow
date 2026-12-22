/**
 * #1627 FR5 — fast reconnect to a device this browser has already paired.
 *
 * After a connect, the adapter remembers the device's id. Where the browser
 * offers `navigator.bluetooth.getDevices()` (the devices this origin already
 * has permission for), the devices pop-up asks for that device again without
 * the picker. Where it does not, nothing is found and one Connect press opens
 * the picker as before: the picker is never opened without a gesture.
 */
export type KnownBleRole = 'pm5' | 'ftms' | 'hr';

const storageKey = (role: KnownBleRole): string => `virtualrow:ble-device:${role}`;

interface KnownDevicesSource {
  getDevices?: () => Promise<BluetoothDevice[]>;
}

export function rememberBleDevice(role: KnownBleRole, device: { readonly id?: string } | null | undefined): void {
  const id = device?.id;
  if (!id || typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(storageKey(role), id);
  } catch {
    // Private mode: the next visit uses the picker.
  }
}

export function rememberedBleDeviceId(role: KnownBleRole): string | null {
  if (typeof window === 'undefined') return null;
  try {
    return window.localStorage.getItem(storageKey(role));
  } catch {
    return null;
  }
}

/** True where the browser can hand back a permitted device without a picker. */
export function canReconnectWithoutPicker(
  bluetooth: KnownDevicesSource | undefined = typeof navigator === 'undefined' ? undefined : navigator.bluetooth,
): boolean {
  return typeof bluetooth?.getDevices === 'function';
}

/** The remembered device for a role, if the browser still has it; never a picker. */
export function findKnownBleDevice(
  role: KnownBleRole,
  bluetooth: KnownDevicesSource | undefined = typeof navigator === 'undefined' ? undefined : navigator.bluetooth,
): Promise<BluetoothDevice | null> {
  const id = rememberedBleDeviceId(role);
  const getDevices = bluetooth?.getDevices;
  if (!id || !bluetooth || typeof getDevices !== 'function') return Promise.resolve(null);
  return getDevices
    .call(bluetooth)
    .then((devices) => devices.find((d) => d.id === id) ?? null)
    .catch(() => null);
}
