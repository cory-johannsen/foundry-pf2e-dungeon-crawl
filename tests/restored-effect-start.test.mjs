import { readFileSync } from "node:fs";
import { describe, it, expect, beforeEach } from "vitest";
import { pausedSource } from "../scripts/npc-suspended-effects.mjs";
import { registerEffectStartStamp, START_STAMP_FLAG } from "../scripts/effect-start-stamp.mjs";
import { makeHooks, runCreation } from "./helpers/effect-precreate.mjs";

// #2671: a restored (paused) effect keeps its paused remaining time through pf2e's _preCreate start overwrite, in both hook orders.
const MODULE = "pf2e-dungeon-crawl";
const real = JSON.parse(readFileSync(new URL("./fixtures/effect-scraping-clamor.json", import.meta.url), "utf8"));
const NOW = 50_000;
const actor = { uuid: "Actor.fighter" };
const dur = (o) => ({ ...structuredClone(real), _id: "restoredeffect01", system: { ...structuredClone(real.system), duration: { unit: "rounds", value: 10, expiry: "turn-start", sustained: false }, ...o } });
// live shape: system.start { value, initiative } with initiative a number or null; flags absent (native) or a module flags object
const snap = (source, remainingSeconds = 36) => ({ source, remainingSeconds });
const native = () => { const s = dur({ start: { value: 1, initiative: null } }); delete s.flags; return s; };
const withInit = () => { const s = dur({ start: { value: 1, initiative: 12 } }); s.flags = { [MODULE]: { x: 1 } }; return s; };
const wantValue = NOW - (60 - 36); // 10 rounds = 60 s, 36 s left

let Hooks;
beforeEach(() => {
  globalThis.game = { time: { worldTime: NOW }, combat: null, user: { id: "gm1" } };
  Hooks = makeHooks();
  registerEffectStartStamp(Hooks);
});

for (const order of ["A", "B"]) {
  describe(`hook order ${order}`, () => {
    it("a native effect (no module flag, null initiative) keeps its paused remaining time", async () => {
      const data = pausedSource(snap(native()), NOW);
      expect(data.system.start.value).toBe(wantValue);
      const doc = await runCreation(data, { parent: actor }, Hooks, { order });
      expect(doc._source.system.start).toEqual({ value: wantValue, initiative: null });
    });
    it("a module effect with a finite initiative keeps both the paused time and its initiative", async () => {
      const data = pausedSource(snap(withInit()), NOW);
      const doc = await runCreation(data, { parent: actor }, Hooks, { order });
      expect(doc._source.system.start).toEqual({ value: wantValue, initiative: 12 });
    });
    it("a viewed combat's initiative does not leak into a restored native effect's null initiative", async () => {
      globalThis.game.combat = { combatant: { initiative: 30 } };
      const data = pausedSource(snap(native()), NOW);
      const doc = await runCreation(data, { parent: actor }, Hooks, { order });
      expect(doc._source.system.start).toEqual({ value: wantValue, initiative: null });
    });
    it("the restore marker is removed after the stamp, so a copy is not stamped again", async () => {
      const data = pausedSource(snap(native()), NOW);
      const doc = await runCreation(data, { parent: actor }, Hooks, { order });
      expect(doc.unsetFlag).toHaveBeenCalledWith(MODULE, START_STAMP_FLAG);
      expect(doc._source.flags?.[MODULE]?.[START_STAMP_FLAG]).toBeUndefined();
    });
    it("an unmarked native effect is untouched (pf2e's own start stays)", async () => {
      const data = native();
      const doc = await runCreation(data, { parent: actor }, Hooks, { order });
      expect(doc._source.system.start).toEqual({ value: NOW, initiative: null });
    });
    it("a module effect with a null initiative and no marker is untouched", async () => {
      const data = withInit(); data.system.start = { value: NOW, initiative: null };
      const doc = await runCreation(data, { parent: actor }, Hooks, { order });
      expect(doc._source.system.start).toEqual({ value: NOW, initiative: null });
    });
    it("an ordinary module effect with a finite initiative is stamped as before", async () => {
      const data = withInit(); data.system.start = { value: NOW, initiative: 12 };
      const doc = await runCreation(data, { parent: actor }, Hooks, { order });
      expect(doc._source.system.start.initiative).toBe(12);
    });
  });
}

describe("pausedSource marker", () => {
  it("pausedSource and the stamp agree on the marker key", () => {
    expect(START_STAMP_FLAG).toBe("startStamp");
  });
  it("adds the restore marker, keeps existing flags, never mutates the snapshot", () => {
    const s = snap(withInit());
    const before = JSON.stringify(s);
    const data = pausedSource(s, NOW);
    expect(data.flags[MODULE]).toMatchObject({ x: 1, [START_STAMP_FLAG]: true });
    expect(JSON.stringify(s)).toBe(before);
  });
  it("an effect with nothing paused (no finite duration) comes back without the marker", () => {
    const src = native(); src.system.duration = { unit: "unlimited", value: -1, expiry: null };
    expect(pausedSource(snap(src, null), NOW).flags?.[MODULE]?.[START_STAMP_FLAG]).toBeUndefined();
  });
});
