import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { compareSnapshots, qualityLine, takeSnapshot } from "./call-quality.ts";

const pair = [
  { id: "T", type: "transport", selectedCandidatePairId: "P" },
  { id: "P", type: "candidate-pair", localCandidateId: "L", currentRoundTripTime: 0.042 },
  { id: "L", type: "local-candidate", candidateType: "srflx", protocol: "udp" },
];
const audio = (over: object) => ({ id: "A", type: "inbound-rtp", kind: "audio", packetsLost: 0, packetsReceived: 0, concealedSamples: 0, silentConcealedSamples: 0, totalSamplesReceived: 0, jitterBufferDelay: 0, jitterBufferEmittedCount: 0, ...over });

describe("call quality", () => {
  it("counts only what happened between the two moments", () => {
    const before = takeSnapshot([...pair, audio({ packetsLost: 100, packetsReceived: 1000, totalSamplesReceived: 48000, concealedSamples: 9000 })]);
    const after = takeSnapshot([...pair, audio({ packetsLost: 110, packetsReceived: 1190, totalSamplesReceived: 96000, concealedSamples: 11400, silentConcealedSamples: 1440, jitterBufferDelay: 4800, jitterBufferEmittedCount: 48000 })]);
    const report = compareSnapshots(before, after);
    assert.equal(report?.loss, 5);
    assert.equal(report?.madeUp, 2); // (2400 − 1440 of silence) / 48000
    assert.equal(report?.buffer, 100);
    assert.equal(report?.rtt, 42);
    assert.equal(report?.path, "udp srflx");
  });

  it("starts from zero for a track that appeared in between and says nothing when nothing came", () => {
    const empty = takeSnapshot(pair);
    assert.equal(compareSnapshots(empty, empty), null);
    assert.equal(compareSnapshots(empty, takeSnapshot([audio({ packetsLost: 1, packetsReceived: 99 })]))?.loss, 1);
    assert.equal(compareSnapshots(takeSnapshot([audio({ packetsReceived: 500, packetsLost: 9 })]), takeSnapshot([audio({ packetsReceived: 600, packetsLost: 5 })]))?.loss, 0);
  });

  it("reads a relayed path, the worst upload loss and what limits the camera", () => {
    const snapshot = takeSnapshot([
      { id: "P", type: "candidate-pair", nominated: true, state: "succeeded", localCandidateId: "L" },
      { id: "L", type: "local-candidate", candidateType: "relay", protocol: "udp", relayProtocol: "tcp" },
      { id: "R1", type: "remote-inbound-rtp", fractionLost: 0.01 }, { id: "R2", type: "remote-inbound-rtp", fractionLost: 0.2 },
      { id: "O1", type: "outbound-rtp", kind: "video", qualityLimitationReason: "bandwidth" }, { id: "O2", type: "outbound-rtp", kind: "video", qualityLimitationReason: "cpu" },
    ]);
    assert.equal(snapshot.path, "tcp relay");
    assert.equal(snapshot.upLoss, 20);
    assert.equal(snapshot.limited, "bandwidth");
  });

  it("writes a log line whatever the browser sends", () => {
    assert.equal(qualityLine({ room: "8356c6fa-3536", path: "udp host", rtt: 42, loss: 1.25, madeUp: 0, buffer: 80, freezes: 1, frozen: 700, upLoss: 0, limited: "" }),
      "room 8356c6fa udp host rtt 42ms loss 1.3% made-up 0% buffer 80ms freezes 1/700ms up-loss 0% limited no");
    const forged = qualityLine({ room: "x\n[client-error] y", path: { a: 1 }, rtt: "1", loss: Number.NaN, freezes: -5 });
    assert.ok(!/[\n[\]]/.test(forged));
    assert.match(forged, /rtt \? loss \?/);
  });
});
