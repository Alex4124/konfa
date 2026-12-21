// How the call sounded and looked for this participant over the last minute, from the browser's WebRTC statistics. One
// short line a minute goes to the server log ([call-quality]): lost packets, how much of the sound the browser had to
// make up, delay, video freezes and the kind of connection. No names, no addresses.

type Stat = Record<string, unknown> & { id: string; type: string };
type Counters = Record<string, number>;
export type QualitySnapshot = { counters: Record<string, Counters>; path: string; rtt: number | null; upLoss: number | null; limited: string };

export type QualityReport = {
  path: string; // "udp host", "udp relay", "tcp prflx": the way this side is connected
  rtt: number | null; // ms
  loss: number | null; // % of the sound's packets that never came
  madeUp: number | null; // % of the sound the browser had to invent: what is heard as breaks and gurgling
  buffer: number | null; // ms the sound waits in the browser to be played evenly
  freezes: number; // video stops
  frozen: number; // their length, ms
  upLoss: number | null; // % lost on the way to the server, the worst track
  limited: string; // what holds the camera's quality back: "bandwidth", "cpu" or ""
};

const COUNTED = ["packetsLost", "packetsReceived", "concealedSamples", "silentConcealedSamples", "totalSamplesReceived", "jitterBufferDelay", "jitterBufferEmittedCount", "freezeCount", "totalFreezesDuration"];
const number = (value: unknown): number | null => typeof value === "number" && Number.isFinite(value) ? value : null;

// stats: the reports of every track, sent and received; the same transport repeats in each of them.
export function takeSnapshot(stats: Iterable<Stat>): QualitySnapshot {
  const all = new Map<string, Stat>();
  for (const item of stats) all.set(item.id, item);
  const snapshot: QualitySnapshot = { counters: {}, path: "", rtt: null, upLoss: null, limited: "" };
  for (const item of all.values()) {
    if (item.type === "inbound-rtp") {
      const counters: Counters = {};
      for (const key of COUNTED) { const value = number(item[key]); if (value !== null) counters[key] = value; }
      snapshot.counters[`${item.kind === "audio" ? "audio" : "video"}:${item.id}`] = counters;
    } else if (item.type === "remote-inbound-rtp") {
      const lost = number(item.fractionLost);
      if (lost !== null) snapshot.upLoss = Math.max(snapshot.upLoss ?? 0, lost * 100);
    } else if (item.type === "outbound-rtp" && item.kind === "video") {
      const reason = item.qualityLimitationReason;
      if ((reason === "bandwidth" || reason === "cpu") && snapshot.limited !== "bandwidth") snapshot.limited = reason;
    }
  }
  const pair = selectedPair(all);
  if (pair) {
    const local = all.get(String(pair.localCandidateId));
    const rtt = number(pair.currentRoundTripTime);
    if (rtt !== null) snapshot.rtt = rtt * 1000;
    if (local) snapshot.path = `${local.candidateType === "relay" ? String(local.relayProtocol || local.protocol) : String(local.protocol)} ${String(local.candidateType)}`;
  }
  return snapshot;
}

// Chrome and Safari name the pair in the transport report; Firefox marks the pair itself.
function selectedPair(all: Map<string, Stat>): Stat | undefined {
  for (const item of all.values()) if (item.type === "transport" && item.selectedCandidatePairId) { const pair = all.get(String(item.selectedCandidatePairId)); if (pair) return pair; }
  for (const item of all.values()) if (item.type === "candidate-pair" && (item.selected === true || (item.nominated === true && item.state === "succeeded"))) return item;
  return undefined;
}

// What happened between two snapshots. null: nothing was received, so there is nothing to judge.
export function compareSnapshots(before: QualitySnapshot, after: QualitySnapshot): QualityReport | null {
  const sum = (kind: "audio" | "video", key: string) => {
    let total = 0;
    for (const [id, counters] of Object.entries(after.counters)) if (id.startsWith(kind)) total += Math.max(0, (counters[key] ?? 0) - (before.counters[id]?.[key] ?? 0));
    return total;
  };
  const packets = sum("audio", "packetsReceived"), lost = sum("audio", "packetsLost");
  if (!packets && !sum("video", "packetsReceived")) return null;
  const samples = sum("audio", "totalSamplesReceived"), played = sum("audio", "jitterBufferEmittedCount");
  // Silence filled in during a pause is not heard, so it does not count.
  const invented = Math.max(0, sum("audio", "concealedSamples") - sum("audio", "silentConcealedSamples"));
  const tenth = (value: number) => Math.round(value * 10) / 10;
  return {
    path: after.path, rtt: after.rtt === null ? null : Math.round(after.rtt),
    loss: packets + lost ? tenth(100 * lost / (packets + lost)) : null,
    madeUp: samples ? tenth(100 * invented / samples) : null,
    buffer: played ? Math.round(1000 * sum("audio", "jitterBufferDelay") / played) : null,
    freezes: sum("video", "freezeCount"), frozen: Math.round(1000 * sum("video", "totalFreezesDuration")),
    upLoss: after.upLoss === null ? null : tenth(after.upLoss), limited: after.limited,
  };
}

// The line for the server log. Everything comes from a browser, so every field is checked.
export function qualityLine(data: Record<string, unknown>): string {
  const amount = (key: string, unit: string) => { const value = number(data[key]); return value === null ? "?" : `${Math.round(Math.min(Math.max(value, 0), 1e6) * 10) / 10}${unit}`; };
  const word = (key: string, max: number) => typeof data[key] === "string" ? (data[key] as string).replace(/[^a-z0-9 -]/gi, "").slice(0, max) : "";
  return `room ${word("room", 8) || "?"} ${word("path", 20) || "?"} rtt ${amount("rtt", "ms")} loss ${amount("loss", "%")} made-up ${amount("madeUp", "%")} buffer ${amount("buffer", "ms")} freezes ${amount("freezes", "")}/${amount("frozen", "ms")} up-loss ${amount("upLoss", "%")} limited ${word("limited", 10) || "no"}`;
}
