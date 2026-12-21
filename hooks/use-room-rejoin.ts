"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { DisconnectReason } from "livekit-client";
import { afterDisconnect, afterJoinFailure, rejoinDelay, type RejoinStep, type RejoinStop } from "@/lib/room-rejoin";

type Options<T> = {
  // Joins again as the same member; throws an error with `status` when the server refused.
  join: () => Promise<T>;
  onJoined: (result: T) => void;
  onStop: (stop: RejoinStop) => void;
};

// Joins again after LiveKit has given the connection up: after a pause that grows, and at once when the network is back
// or the page is shown again (a phone that was locked). `away` is true from the loss until the room is connected.
export function useRoomRejoin<T>(options: Options<T>) {
  const [away, setAway] = useState(false);
  const latest = useRef(options);
  useEffect(() => { latest.current = options; });
  const attempt = useRef(0);
  const timer = useRef<number | null>(null);
  const joining = useRef(false);
  const gone = useRef(false); // the page has closed

  const cancel = useCallback(() => {
    if (timer.current !== null) window.clearTimeout(timer.current);
    timer.current = null;
  }, []);

  const tryNow = useCallback(async function run() {
    cancel();
    if (joining.current || gone.current) return;
    joining.current = true;
    let step: RejoinStep | null = null;
    try {
      const result = await latest.current.join();
      if (!gone.current) latest.current.onJoined(result);
    } catch (cause) {
      step = afterJoinFailure((cause as { status?: number }).status ?? null);
    } finally { joining.current = false; }
    if (!step || gone.current) return;
    if (step.retry) timer.current = window.setTimeout(() => void run(), rejoinDelay(attempt.current++, Math.random()));
    else { setAway(false); latest.current.onStop(step.stop); }
  }, [cancel]);

  // LiveKit also reports a failed connection attempt here, so one handler covers both.
  const onDisconnected = useCallback((reason?: DisconnectReason) => {
    if (gone.current) return;
    const step = afterDisconnect(reason);
    if (!step.retry) { cancel(); setAway(false); latest.current.onStop(step.stop); return; }
    setAway(true);
    cancel();
    timer.current = window.setTimeout(() => void tryNow(), rejoinDelay(attempt.current++, Math.random()));
  }, [cancel, tryNow]);

  const onConnected = useCallback(() => {
    cancel();
    attempt.current = 0;
    setAway(false);
  }, [cancel]);

  useEffect(() => {
    gone.current = false;
    // Only when an attempt is waiting for its turn.
    const hurry = () => { if (timer.current !== null && !document.hidden) void tryNow(); };
    window.addEventListener("online", hurry);
    document.addEventListener("visibilitychange", hurry);
    return () => {
      gone.current = true;
      cancel();
      window.removeEventListener("online", hurry);
      document.removeEventListener("visibilitychange", hurry);
    };
  }, [cancel, tryNow]);

  return { away, onDisconnected, onConnected };
}
