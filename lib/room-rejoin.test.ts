import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { DisconnectReason } from "livekit-client";
import { afterDisconnect, afterJoinFailure, rejoinDelay, stopMessage } from "./room-rejoin.ts";

describe("coming back to the room", () => {
  it("stays out when the person left, was removed or joined elsewhere", () => {
    assert.deepEqual(afterDisconnect(DisconnectReason.CLIENT_INITIATED), { retry: false, stop: "left" });
    assert.deepEqual(afterDisconnect(DisconnectReason.PARTICIPANT_REMOVED), { retry: false, stop: "removed" });
    assert.deepEqual(afterDisconnect(DisconnectReason.DUPLICATE_IDENTITY), { retry: false, stop: "elsewhere" });
  });

  it("comes back after any loss of connection, a restarted media server included", () => {
    for (const reason of [undefined, DisconnectReason.UNKNOWN_REASON, DisconnectReason.SERVER_SHUTDOWN, DisconnectReason.STATE_MISMATCH, DisconnectReason.JOIN_FAILURE,
      DisconnectReason.SIGNAL_CLOSE, DisconnectReason.CONNECTION_TIMEOUT, DisconnectReason.ROOM_DELETED, DisconnectReason.ROOM_CLOSED]) assert.deepEqual(afterDisconnect(reason), { retry: true });
  });

  it("lets the server say that the lesson is over or the person may not enter", () => {
    assert.deepEqual(afterJoinFailure(410), { retry: false, stop: "ended" });
    for (const status of [401, 403, 404]) assert.deepEqual(afterJoinFailure(status), { retry: false, stop: "refused" });
    for (const status of [null, 429, 500, 502, 503]) assert.deepEqual(afterJoinFailure(status), { retry: true });
  });

  it("waits longer each time, up to a limit", () => {
    const delays = [0, 1, 2, 3, 4, 50].map((attempt) => rejoinDelay(attempt, 0));
    assert.deepEqual(delays, [...delays].sort((a, b) => a - b));
    assert.equal(delays.at(-1), delays.at(-2));
    assert.equal(rejoinDelay(0, 1) - rejoinDelay(0, 0), 1000);
  });

  it("explains only what the person did not do themselves", () => {
    assert.equal(stopMessage("left"), "");
    assert.equal(stopMessage("ended"), "");
    for (const stop of ["removed", "elsewhere", "refused"] as const) assert.notEqual(stopMessage(stop), "");
  });
});
