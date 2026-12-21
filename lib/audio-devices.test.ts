import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { DEFAULT_DEVICES, listDevices, parseDevices, resolveDevice } from "./audio-devices.ts";

describe("parseDevices", () => {
  it("reads what was saved and ignores damage", () => {
    const saved = { audioinput: { id: "a", label: "Гарнитура" }, audiooutput: { id: "b", label: "Колонки" } };
    assert.deepEqual(parseDevices(JSON.stringify(saved)), saved);
    for (const raw of [null, "", "{", "5", "null", "[]", '{"audioinput":{"id":5}}', '{"audioinput":{"id":"","label":""}}']) assert.deepEqual(parseDevices(raw), DEFAULT_DEVICES);
  });
});

describe("listDevices", () => {
  it("keeps real named devices of the kind", () => {
    const devices = [
      { kind: "audioinput", deviceId: "default", label: "По умолчанию — Гарнитура" },
      { kind: "audioinput", deviceId: "communications", label: "Связь — Гарнитура" },
      { kind: "audioinput", deviceId: "a", label: "Гарнитура" },
      { kind: "audiooutput", deviceId: "b", label: "Колонки" },
      { kind: "videoinput", deviceId: "c", label: "Камера" },
    ];
    assert.deepEqual(listDevices(devices, "audioinput"), [{ id: "a", label: "Гарнитура" }]);
    assert.deepEqual(listDevices([{ kind: "audioinput", deviceId: "", label: "" }], "audioinput"), []);
  });
});

describe("resolveDevice", () => {
  const list = [{ id: "a", label: "Гарнитура" }, { id: "b", label: "Встроенный" }];
  it("uses the saved device while it is there", () => {
    assert.equal(resolveDevice({ id: "a", label: "Гарнитура" }, list), "a");
    assert.equal(resolveDevice({ id: "a", label: "Гарнитура" }, []), "a");
    assert.equal(resolveDevice({ id: "default", label: "" }, list), "default");
  });
  it("finds it under a new id, or falls back to the system's", () => {
    assert.equal(resolveDevice({ id: "old", label: "Гарнитура" }, list), "a");
    assert.equal(resolveDevice({ id: "old", label: "Другой" }, list), "default");
    assert.equal(resolveDevice({ id: "old", label: "" }, list), "default");
  });
});
