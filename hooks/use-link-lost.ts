"use client";

import { useEffect, useState } from "react";
import { ConnectionState } from "livekit-client";

const SIGNAL_WAIT = 3000;

// The room is cut off and somebody is working on it: LiveKit (Reconnecting) or the page that joins again (away). Losing
// only the signal channel counts after a moment: LiveKit reports the sound and the video as lost some 15 s later, but a
// blink of the channel, which nobody hears, is not worth a message.
export function useLinkLost(connection: ConnectionState, away: boolean): boolean {
  const signalLost = connection === ConnectionState.SignalReconnecting;
  const [long, setLong] = useState(false);
  useEffect(() => {
    if (!signalLost) return;
    const timer = window.setTimeout(() => setLong(true), SIGNAL_WAIT);
    return () => { window.clearTimeout(timer); setLong(false); };
  }, [signalLost]);
  return away || connection === ConnectionState.Reconnecting || (signalLost && long);
}
