import { describe, it, expect, vi, afterEach } from "vitest";
import { recordGrab, onGrabRecorded, grabRecordOf } from "../scripts/dungeon-strike-riders.mjs";

function fakeCombat() {
  const flags = {};
  return {
    round: 2,
    getFlag: (_m, key) => flags[key],
    setFlag: async (_m, key, value) => { flags[key] = value; },
  };
}
const grabber = { id: "g1", name: "Ogre" };
const target = { id: "t1", name: "Ally", actor: { uuid: "Actor.t1" } };

describe("onGrabRecorded (#1030)", () => {
  const unsubs = [];
  afterEach(() => {
    while (unsubs.length) unsubs.pop()();
    vi.restoreAllMocks();
  });

  it("runs observers after the record is stored, with (combat, grabber, target)", async () => {
    const combat = fakeCombat();
    let seenRecord = null;
    const observer = vi.fn(async (c, g) => { seenRecord = grabRecordOf(c, g.id); });
    unsubs.push(onGrabRecorded(observer));
    await recordGrab(combat, grabber, target);
    expect(observer).toHaveBeenCalledWith(combat, grabber, target);
    expect(seenRecord).toMatchObject({ targetId: "t1" });
  });

  it("an observer that throws is logged and does not break recordGrab or later observers", async () => {
    const combat = fakeCombat();
    const err = vi.spyOn(console, "error").mockImplementation(() => {});
    const later = vi.fn();
    unsubs.push(onGrabRecorded(async () => { throw new Error("boom"); }));
    unsubs.push(onGrabRecorded(later));
    await expect(recordGrab(combat, grabber, target)).resolves.toBeUndefined();
    expect(later).toHaveBeenCalledTimes(1);
    expect(err.mock.calls.flat().join(" ")).toContain("#1030");
    expect(grabRecordOf(combat, "g1")).toMatchObject({ targetId: "t1" });
  });

  it("unsubscribe stops further calls", async () => {
    const combat = fakeCombat();
    const observer = vi.fn();
    const off = onGrabRecorded(observer);
    await recordGrab(combat, grabber, target);
    off();
    await recordGrab(combat, grabber, target);
    expect(observer).toHaveBeenCalledTimes(1);
  });

  it("does not run observers when nothing was recorded", async () => {
    const observer = vi.fn();
    unsubs.push(onGrabRecorded(observer));
    await recordGrab(null, grabber, target);
    await recordGrab(fakeCombat(), { name: "no id" }, target);
    expect(observer).not.toHaveBeenCalled();
  });
});
