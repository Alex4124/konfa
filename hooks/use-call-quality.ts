"use client";

import { useEffect } from "react";
import { ConnectionState, type Room } from "livekit-client";
import { compareSnapshots, takeSnapshot, type QualitySnapshot } from "@/lib/call-quality";

const EVERY = 60_000;

async function snapshot(room: Room): Promise<QualitySnapshot> {
  const tracks = [room.localParticipant, ...room.remoteParticipants.values()].flatMap((person) => [...person.trackPublications.values()]).flatMap((publication) => publication.track ?? []);
  const reports = await Promise.all(tracks.map((track) => track.getRTCStatsReport().catch(() => undefined)));
  return takeSnapshot(reports.flatMap((report) => report ? [...(report as unknown as Map<string, { id: string; type: string }>).values()] : []));
}

// Sends one line a minute about how the call goes to the server log, while there is someone to hear or see. A hidden
// page is skipped: the browser stops its video, and that is not a bad connection.
export function useCallQuality(room: Room, roomId: string): void {
  useEffect(() => {
    let before: QualitySnapshot | null = null;
    let stopped = false;
    const measure = async () => {
      if (room.state !== ConnectionState.Connected || document.hidden) { before = null; return; }
      const now = await snapshot(room);
      const report = before && compareSnapshots(before, now);
      before = now;
      if (!report || stopped) return;
      await fetch("/api/call-quality", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ room: roomId, ...report }), keepalive: true });
    };
    const timer = window.setInterval(() => { measure().catch(() => { /* Only a measurement */ }); }, EVERY);
    return () => { stopped = true; window.clearInterval(timer); };
  }, [room, roomId]);
}
