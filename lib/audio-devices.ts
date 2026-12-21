// Which microphone and which speakers this browser uses in a lesson. «default» follows the system's own choice.

export type AudioKind = "audioinput" | "audiooutput";
export type SavedDevice = { id: string; label: string };
export type SavedDevices = Record<AudioKind, SavedDevice>;
type Device = { kind: string; deviceId: string; label: string };

export const AUDIO_DEVICES_KEY = "confa:audio-devices:v1";
export const SYSTEM_DEVICE = "default";
const system = (): SavedDevice => ({ id: SYSTEM_DEVICE, label: "" });
export const DEFAULT_DEVICES: SavedDevices = { audioinput: system(), audiooutput: system() };

export function parseDevices(raw: string | null): SavedDevices {
  let value: unknown = null;
  try { value = raw ? JSON.parse(raw) : null; } catch { /* Damaged: the system's choice */ }
  const one = (kind: AudioKind): SavedDevice => {
    const item = (value as Partial<Record<AudioKind, Partial<SavedDevice>>> | null)?.[kind];
    return item && typeof item.id === "string" && item.id && typeof item.label === "string" ? { id: item.id, label: item.label } : system();
  };
  return { audioinput: one("audioinput"), audiooutput: one("audiooutput") };
}

// The devices to choose from. Without the permission for the microphone the browser gives no names: nothing to show.
// Chrome's own «default» and «communications» repeat real devices.
export function listDevices(devices: readonly Device[], kind: AudioKind): SavedDevice[] {
  return devices
    .filter((item) => item.kind === kind && item.label && item.deviceId && item.deviceId !== SYSTEM_DEVICE && item.deviceId !== "communications")
    .map((item) => ({ id: item.deviceId, label: item.label }));
}

// What to use now: the saved device, the same one under a new id (Safari changes them), or the system's while it is
// unplugged. With no list yet the saved id is taken on trust: the browser falls back by itself.
export function resolveDevice(saved: SavedDevice, available: readonly SavedDevice[]): string {
  if (saved.id === SYSTEM_DEVICE || !available.length) return saved.id;
  if (available.some((item) => item.id === saved.id)) return saved.id;
  return available.find((item) => saved.label && item.label === saved.label)?.id ?? SYSTEM_DEVICE;
}
