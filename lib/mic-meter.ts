"use client";

import { LocalAudioTrack, Track, type Room } from "livekit-client";
import { peakOf } from "@/lib/mic-level";

export function microphoneTrack(room: Room): LocalAudioTrack | null {
  const track = room.localParticipant.getTrackPublication(Track.Source.Microphone)?.track;
  return track instanceof LocalAudioTrack ? track : null;
}

// The raw microphone's level as the noise filter hears it; null without a running filter or with the microphone off.
export function rawPeak(track: LocalAudioTrack | null): number | null {
  if (!track || track.isMuted) return null;
  const filter = track.getProcessor() as { inputPeak?: () => number | null } | undefined;
  return filter?.inputPeak?.() ?? null;
}

// A level reader for the open menu. Without the filter it listens to the track itself, until close().
export function openMeter(room: Room): { read: () => number | null; close: () => void } {
  let own: { track: MediaStreamTrack; context: AudioContext; analyser: AnalyserNode; samples: Float32Array<ArrayBuffer> } | null = null;
  const drop = () => { void own?.context.close().catch(() => {}); own = null; };
  return {
    read: () => {
      const track = microphoneTrack(room);
      if (!track || track.isMuted) { drop(); return null; }
      if (track.getProcessor()) { drop(); return rawPeak(track); }
      const source = track.mediaStreamTrack;
      if (own?.track !== source) {
        drop();
        const context = new AudioContext();
        const analyser = context.createAnalyser();
        context.createMediaStreamSource(new MediaStream([source])).connect(analyser);
        own = { track: source, context, analyser, samples: new Float32Array(analyser.fftSize) };
      }
      own.analyser.getFloatTimeDomainData(own.samples);
      return peakOf(own.samples);
    },
    close: drop,
  };
}
