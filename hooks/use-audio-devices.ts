"use client";

import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { RoomEvent, type Room } from "livekit-client";
import { toast } from "sonner";
import { AUDIO_DEVICES_KEY, DEFAULT_DEVICES, listDevices, parseDevices, resolveDevice, SYSTEM_DEVICE, type AudioKind, type SavedDevice, type SavedDevices } from "@/lib/audio-devices";

// The choice is kept per browser and shared by the pre-join page and the room; in memory when storage is blocked.
const listeners = new Set<() => void>();
let saved: SavedDevices | null = null;

function read(): SavedDevices {
  if (saved) return saved;
  if (typeof window === "undefined") return DEFAULT_DEVICES;
  let raw: string | null = null;
  try { raw = window.localStorage.getItem(AUDIO_DEVICES_KEY); } catch { /* Blocked storage: the system's devices */ }
  return saved = parseDevices(raw);
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

function choose(kind: AudioKind, device: SavedDevice) {
  saved = { ...read(), [kind]: device };
  try { window.localStorage.setItem(AUDIO_DEVICES_KEY, JSON.stringify(saved)); } catch { /* Quota or blocked storage: keep in memory */ }
  for (const listener of [...listeners]) listener();
}

export type AudioDeviceChoice = { devices: SavedDevice[]; current: string; choose: (id: string) => void };

const never = () => () => {};
// Safari and all browsers on an iPhone send the sound where the system says.
const canChooseSpeakers = () => "setSinkId" in HTMLMediaElement.prototype;

// room: names of the devices appear once the microphone is allowed, so the list is read again when it is published.
export function useAudioDevices(room?: Room): { microphone: AudioDeviceChoice; speakers: AudioDeviceChoice | null } {
  const choice = useSyncExternalStore(subscribe, read, () => DEFAULT_DEVICES);
  const speakersSupported = useSyncExternalStore(never, canChooseSpeakers, () => false);
  const [found, setFound] = useState<MediaDeviceInfo[]>([]);
  useEffect(() => {
    const media = navigator.mediaDevices;
    if (!media?.enumerateDevices) return;
    let active = true;
    const refresh = () => { void media.enumerateDevices().then((list) => { if (active) setFound(list); }, () => {}); };
    refresh();
    media.addEventListener?.("devicechange", refresh);
    room?.on(RoomEvent.LocalTrackPublished, refresh);
    return () => {
      active = false;
      media.removeEventListener?.("devicechange", refresh);
      room?.off(RoomEvent.LocalTrackPublished, refresh);
    };
  }, [room]);
  return useMemo(() => {
    const of = (kind: AudioKind): AudioDeviceChoice => {
      const devices = listDevices(found, kind);
      return {
        devices, current: resolveDevice(choice[kind], devices),
        choose: (id) => choose(kind, devices.find((item) => item.id === id) ?? { id: SYSTEM_DEVICE, label: "" }),
      };
    };
    return { microphone: of("audioinput"), speakers: speakersSupported ? of("audiooutput") : null };
  }, [found, choice, speakersSupported]);
}

// The next time the room opens the microphone it takes exactly this one.
function insistOnMicrophone(room: Room, id: string) {
  room.options.audioCaptureDefaults = { ...room.options.audioCaptureDefaults, deviceId: { exact: id } };
}

// Gives the room the chosen device: before the microphone is on it becomes the one to open, later the track moves to it.
export function useRoomAudioDevice(room: Room, kind: AudioKind, choice: AudioDeviceChoice | null) {
  const applied = useRef<string>(SYSTEM_DEVICE);
  const current = choice?.current ?? SYSTEM_DEVICE;
  // Chrome takes a mere wish for the system's microphone when another one is replaced mid-lesson, so a device that is
  // there is demanded. One not seen yet (no names before the permission) is only wished for: it may be unplugged.
  const present = current !== SYSTEM_DEVICE && Boolean(choice?.devices.some((item) => item.id === current));
  useEffect(() => {
    if (applied.current === current) {
      if (present && kind === "audioinput") insistOnMicrophone(room, current);
      return;
    }
    applied.current = current;
    room.switchActiveDevice(kind, current, present).catch(() => {
      if (applied.current !== current) return;
      toast.error(kind === "audioinput" ? "Не удалось переключить микрофон" : "Не удалось переключить динамики", { id: `device-${kind}` });
      if (current !== SYSTEM_DEVICE) choose(kind, { id: SYSTEM_DEVICE, label: "" });
    });
  }, [room, kind, current, present]);
}
