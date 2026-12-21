"use client";

import { useEffect } from "react";
import { ConnectionQuality, ParticipantEvent, type Room } from "livekit-client";
import { toast } from "sonner";

const WEAK_FOR = 20_000;
const AGAIN_AFTER = 5 * 60_000;
const ID = "weak-link";
let lastShown = -Infinity; // for the page, not for one mount

// The member's own connection has been poor for a while with the camera on: offers to turn the camera off, so that the
// voice gets through. Not more often than once in five minutes.
export function useWeakLinkHint(room: Room, cameraOn: boolean, turnCameraOff: () => void): void {
  useEffect(() => {
    if (!cameraOn) { toast.dismiss(ID); return; }
    const me = room.localParticipant;
    let timer: number | null = null;
    const stop = () => { if (timer !== null) window.clearTimeout(timer); timer = null; };
    const show = () => {
      timer = null;
      if (performance.now() - lastShown < AGAIN_AFTER) return;
      lastShown = performance.now();
      toast("У вас слабая связь", { id: ID, duration: 15000, description: "Без камеры голос будет слышно лучше.", action: { label: "Выключить камеру", onClick: turnCameraOff } });
    };
    const check = () => {
      if (me.connectionQuality !== ConnectionQuality.Poor) { stop(); return; }
      timer ??= window.setTimeout(show, WEAK_FOR);
    };
    check();
    me.on(ParticipantEvent.ConnectionQualityChanged, check);
    return () => { stop(); me.off(ParticipantEvent.ConnectionQualityChanged, check); };
  }, [room, cameraOn, turnCameraOff]);
}
