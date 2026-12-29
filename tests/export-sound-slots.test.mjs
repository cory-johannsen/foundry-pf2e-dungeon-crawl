// #4174 Task 2: the slot-key list exported for the sounds repo carries keys only.
import { spawnSync } from "node:child_process";
import { describe, it, expect } from "vitest";
import { SLOT_DEFAULTS } from "../scripts/sound-slots.mjs";
import { slotList } from "../tools/export-sound-slots.mjs";

describe("export-sound-slots", () => {
  it("slotList is the sorted keys of SLOT_DEFAULTS, keys only (no path separators)", () => {
    const list = slotList();
    expect(list).toEqual(Object.keys(SLOT_DEFAULTS).sort());
    expect(list.length).toBeGreaterThan(90);
    for (const k of list) expect(k).toMatch(/^[A-Za-z0-9.-]+$/);
  });
  it("the CLI prints { version: 1, slots } as JSON equal to slotList()", () => {
    const r = spawnSync(process.execPath, ["tools/export-sound-slots.mjs"], { encoding: "utf8" });
    expect(r.status).toBe(0);
    expect(JSON.parse(r.stdout)).toEqual({ version: 1, slots: slotList() });
    expect(r.stdout).not.toMatch(/\.ogg|\.wav|modules\//);
  });
});
