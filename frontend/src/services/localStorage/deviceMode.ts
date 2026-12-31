export type DeviceMode = "trusted" | "shared";

const MODE_PREFIX = "hg.device_mode.";
const PENDING_KEY = "hg.device_mode.pending";

function isValidMode(v: unknown): v is DeviceMode {
  return v === "trusted" || v === "shared";
}

export function getDeviceMode(uid?: string): DeviceMode {
  try {
    if (typeof localStorage === "undefined") return "shared";
    if (uid) {
      const uidVal = localStorage.getItem(`${MODE_PREFIX}${uid}`);
      return isValidMode(uidVal) ? uidVal : "shared";
    }
    const pendingVal = localStorage.getItem(PENDING_KEY);
    if (isValidMode(pendingVal)) return pendingVal;
  } catch {
    /* Fail closed to shared mode when storage is restricted */
  }
  return "shared";
}

export function setDeviceMode(mode: DeviceMode, uid?: string): void {
  try {
    if (typeof localStorage === "undefined") return;
    if (uid) {
      localStorage.setItem(`${MODE_PREFIX}${uid}`, mode);
      localStorage.removeItem(PENDING_KEY);
    } else {
      localStorage.setItem(PENDING_KEY, mode);
    }
  } catch {
    /* Ignore restricted storage */
  }
}

export function adoptPendingDeviceMode(uid: string): DeviceMode {
  try {
    if (typeof localStorage === "undefined") return "shared";
    const pending = localStorage.getItem(PENDING_KEY);
    if (isValidMode(pending)) {
      localStorage.setItem(`${MODE_PREFIX}${uid}`, pending);
      localStorage.removeItem(PENDING_KEY);
      return pending;
    }
  } catch {
    /* Fall back safely */
  }
  return getDeviceMode(uid);
}

export function clearPendingDeviceMode(): void {
  try {
    if (typeof localStorage === "undefined") return;
    localStorage.removeItem(PENDING_KEY);
  } catch {
    /* Ignore */
  }
}

export function clearDeviceModeForUser(uid: string): void {
  try {
    if (typeof localStorage === "undefined") return;
    localStorage.removeItem(`${MODE_PREFIX}${uid}`);
    localStorage.removeItem(PENDING_KEY);
  } catch {
    /* Ignore */
  }
}
