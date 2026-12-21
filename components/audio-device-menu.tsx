"use client";

import { useEffect, useId, useRef } from "react";
import type { Room } from "livekit-client";
import type { AudioDeviceChoice } from "@/hooks/use-audio-devices";
import { SYSTEM_DEVICE } from "@/lib/audio-devices";
import { barLevel } from "@/lib/mic-level";
import { openMeter } from "@/lib/mic-meter";

// The system's own list: on phones it opens as a wheel or a sheet, and long device names fit.
export function AudioDeviceSelect({ label, choice }: { label: string; choice: AudioDeviceChoice }) {
  const id = useId();
  return <div>
    <label htmlFor={id} className="block text-xs text-muted-foreground">{label}</label>
    <select id={id} value={choice.current} disabled={!choice.devices.length} onChange={(event) => choice.choose(event.target.value)} className="mt-1 h-9 w-full truncate rounded-lg border border-input bg-card px-2 text-sm text-foreground outline-none focus-visible:border-primary disabled:opacity-60">
      <option value={SYSTEM_DEVICE}>Как в системе</option>
      {choice.devices.map((item) => <option key={item.id} value={item.id}>{item.label}</option>)}
      {/* Before the browser gives the names the saved device may not be in the list */}
      {choice.current !== SYSTEM_DEVICE && !choice.devices.some((item) => item.id === choice.current) && <option value={choice.current}>Выбранное раньше</option>}
    </select>
  </div>;
}

// Runs only while the menu is open.
function MicLevel({ room }: { room: Room }) {
  const bar = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    const meter = openMeter(room);
    let shown = 0;
    const timer = window.setInterval(() => {
      const level = barLevel(meter.read() ?? 0);
      shown = Math.max(level, shown * 0.8);
      if (bar.current) bar.current.style.transform = `scaleX(${shown.toFixed(3)})`;
    }, 80);
    return () => { window.clearInterval(timer); meter.close(); };
  }, [room]);
  return <span aria-hidden className="mt-2 block h-1.5 overflow-hidden rounded-full bg-[var(--control)]"><span ref={bar} data-mic-level className="block h-full origin-left rounded-full bg-[var(--teal-text)]" style={{ transform: "scaleX(0)" }} /></span>;
}

export function AudioDeviceMenu({ room, microphoneOn, microphone, speakers }: { room: Room; microphoneOn: boolean; microphone: AudioDeviceChoice; speakers: AudioDeviceChoice | null }) {
  return <div className="space-y-3 px-3 py-2">
    <div>
      <AudioDeviceSelect label="Микрофон" choice={microphone} />
      {microphoneOn ? <MicLevel room={room} /> : <p className="mt-1 text-xs text-muted-foreground">{microphone.devices.length ? "Включите микрофон, чтобы увидеть уровень звука" : "Список появится, когда вы включите микрофон"}</p>}
    </div>
    {speakers && <AudioDeviceSelect label="Динамики" choice={speakers} />}
  </div>;
}
