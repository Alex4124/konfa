"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { LocalAudioTrack, RoomEvent, Track, type LocalTrackPublication, type Room } from "livekit-client";
import { toast } from "sonner";
import { browserProcessing, NOISE_FILTER_NAME, noiseFilterStep } from "@/lib/noise-filter";
import { createNoiseFilter } from "@/lib/noise-processor";

export type NoiseFilterStatus = "on" | "off" | "unsupported" | "failed";

// What the room asks of the browser the next time it opens the microphone.
function expectBrowser(room: Room, filtered: boolean) {
  return room.options.audioCaptureDefaults = { ...room.options.audioCaptureDefaults, ...browserProcessing(filtered) };
}

// Keeps the published microphone's noise filter in line with the participant's choice. The filter goes on once LiveKit
// has published the track (LiveKit gives the track its audio context there) and again after a republish; muting, the
// teacher's «Выключить звук» included, keeps it. When it fails or stalls the raw microphone goes out, the participant is
// told once, and only their click tries again on this page.
// While the filter works the browser does not suppress noise itself. Chrome decides that when it opens the microphone, so
// the room is told beforehand what to ask for, and a track opened otherwise is opened again.
export function useNoiseFilter(room: Room, wanted: boolean, supported: boolean): { status: NoiseFilterStatus; retry: () => void } {
  const [failed, setFailed] = useState(false);
  const queue = useRef<Promise<void>>(Promise.resolve());
  const wantedRef = useRef(wanted);
  const failedRef = useRef(false);

  const sync = useCallback(() => {
    const enqueue = (task: () => Promise<void>) => { queue.current = queue.current.catch(() => {}).then(task); };
    const expect = () => expectBrowser(room, wantedRef.current && supported && !failedRef.current);
    const matchBrowser = async (track: LocalAudioTrack) => {
      const options = expect();
      // Compared with what was asked for, not with what the browser did: one that ignores it would be asked for nothing.
      if (track.constraints.noiseSuppression === options.noiseSuppression || !navigator.mediaDevices.getSupportedConstraints().noiseSuppression) return;
      // A copy: LiveKit writes the device into the options it is given.
      // The device may have just gone: then the system's one.
      await track.restartTrack({ ...options }).catch(() => track.restartTrack({ ...options, deviceId: "default" })).catch(() => {});
    };
    expect();
    enqueue(async () => {
      const track = room.localParticipant.getTrackPublication(Track.Source.Microphone)?.track;
      if (!(track instanceof LocalAudioTrack)) return;
      const current = track.getProcessor();
      const attached = !current ? "none" : current.name === NOISE_FILTER_NAME ? "ours" : "other";
      const step = noiseFilterStep({ wanted: wantedRef.current, available: supported && !failedRef.current, attached });
      if (step === "remove") await track.stopProcessor();
      if (step !== "apply") { if (attached !== "other") await matchBrowser(track); return; }
      const fail = (text: string) => {
        failedRef.current = true;
        setFailed(true);
        toast.error(text, { id: "noise-filter" });
      };
      const filter = createNoiseFilter({
        // The filter stopped mid-lesson: take it off this track (if it is still there) so the voice goes out raw.
        onStalled: () => {
          if (track.getProcessor() !== filter) return;
          fail("Шумоподавление остановилось — микрофон работает без него");
          enqueue(async () => { if (track.getProcessor() === filter) await track.stopProcessor(); await matchBrowser(track); });
        },
      });
      try { await track.setProcessor(filter); }
      catch {
        await track.stopProcessor().catch(() => {});
        fail("Не удалось включить шумоподавление — микрофон работает без него");
      }
      await matchBrowser(track);
    });
  }, [room, supported]);

  useEffect(() => {
    wantedRef.current = wanted;
    sync();
  }, [wanted, sync]);

  useEffect(() => {
    const published = (publication: LocalTrackPublication) => {
      if (publication.source === Track.Source.Microphone) sync();
    };
    // LiveKit moves to the system's microphone by itself when the current one is gone, and forgets what to ask for.
    const moved = (kind: MediaDeviceKind) => { if (kind === "audioinput") sync(); };
    room.on(RoomEvent.LocalTrackPublished, published);
    room.on(RoomEvent.ActiveDeviceChanged, moved);
    return () => {
      room.off(RoomEvent.LocalTrackPublished, published);
      room.off(RoomEvent.ActiveDeviceChanged, moved);
    };
  }, [room, sync]);

  const retry = useCallback(() => {
    failedRef.current = false;
    setFailed(false);
    toast.dismiss("noise-filter");
    sync();
  }, [sync]);

  const status: NoiseFilterStatus = !supported ? "unsupported" : !wanted ? "off" : failed ? "failed" : "on";
  return { status, retry };
}
