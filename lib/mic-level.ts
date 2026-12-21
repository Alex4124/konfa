// How loud the microphone is, and whether it gives nothing at all.

export const SILENCE_SECONDS = 8;
// A live microphone always has some noise; a muted headset or a blocked device gives exact zeros.
const NOTHING = 1e-5;

export function peakOf(samples: Float32Array): number {
  let peak = 0;
  for (const value of samples) { const size = Math.abs(value); if (size > peak) peak = size; }
  return peak;
}

// 0…1 for the bar: −50 dB and quieter is empty, −6 dB is full.
export function barLevel(peak: number): number {
  if (peak <= 0) return 0;
  return Math.min(1, Math.max(0, (20 * Math.log10(peak) + 50) / 44));
}

// Fed once a second. peak null: nothing to judge by (the microphone is off, or nobody measures it).
export function createSilenceWatch(): (peak: number | null) => boolean {
  let silent = 0;
  let told = false;
  return (peak) => {
    if (peak === null) { silent = 0; told = false; return false; }
    if (peak > NOTHING) { silent = 0; told = false; return false; }
    silent += 1;
    if (told || silent < SILENCE_SECONDS) return false;
    told = true;
    return true;
  };
}
