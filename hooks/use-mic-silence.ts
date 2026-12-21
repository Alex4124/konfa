"use client";

import { useEffect } from "react";
import type { Room } from "livekit-client";
import { toast } from "sonner";
import { createSilenceWatch } from "@/lib/mic-level";
import { microphoneTrack, rawPeak } from "@/lib/mic-meter";

// The microphone is on, but nothing at all comes from it. Watched through the noise filter, which hears the raw
// microphone anyway: without the filter there is no warning, rather than one more audio context for the whole lesson.
export function useMicSilence(room: Room, on: boolean) {
  useEffect(() => {
    if (!on) return;
    const silent = createSilenceWatch();
    const timer = window.setInterval(() => {
      if (silent(rawPeak(microphoneTrack(room)))) toast.warning("Вас не слышно: от микрофона не идёт звук. Проверьте, что он не выключен на гарнитуре и выбран верно", { id: "mic-silent", duration: 15_000 });
    }, 1000);
    return () => { window.clearInterval(timer); toast.dismiss("mic-silent"); };
  }, [room, on]);
}
