import { readFileSync } from "node:fs";
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { pausedSource } from "../scripts/npc-suspended-effects.mjs";
import { registerEffectStartStamp, START_STAMP_FLAG } from "../scripts/effect-start-stamp.mjs";
import { makeHooks, makeEffect, runCreation } from "./helpers/effect-precreate.mjs";

// #3090: the `startStamp` restore marker stays true on a restored paused effect. restampCreatedEffect only cleared it after its
// early returns (no pending entry, the pending TTL, a different instance), so any of those left the marker for a later cycle to
// read as "stamped". The marker is now cleared on the creating client whatever the pending entry says.
const MODULE = "pf2e-dungeon-crawl";
const real = JSON.parse(readFileSync(new URL("./fixtures/effect-scraping-clamor.json", import.meta.url), "utf8"));
const NOW = 50_000;
const actor = { uuid: "Actor.fighter" };
const source = () => {
  const s = { ...structuredClone(real), _id: "restoredeffect01" };
  s.system.duration = { unit: "rounds", value: 10, expiry: "turn-start", sustained: false };
  s.system.start = { value: 1, initiative: null };
  delete s.flags;
  return pausedSource({ source: s, remainingSeconds: 36 }, NOW);
};
const marker = (doc) => doc._source.flags?.[MODULE]?.[START_STAMP_FLAG];

let Hooks;
beforeEach(() => {
  globalThis.game = { time: { worldTime: NOW }, combat: null, user: { id: "gm1" } };
  Hooks = makeHooks();
  registerEffectStartStamp(Hooks);
});
afterEach(() => vi.useRealTimers());

const create = async (doc, userId = "gm1") => { for (const h of Hooks.handlers.createItem ?? []) await h(doc, {}, userId); };

describe("the restore marker is cleared whatever the pending entry says (#3090)", () => {
  it("baseline: the normal creation clears it in both hook orders", async () => {
    for (const order of ["A", "B"]) {
      const doc = await runCreation(source(), { parent: actor }, Hooks, { order });
      expect(marker(doc)).toBeUndefined();
    }
  });
  it("no pending entry (the preCreate half never ran in this module instance): the marker is still cleared", async () => {
    const doc = makeEffect(source(), { parent: actor });
    expect(marker(doc)).toBe(true);
    await create(doc);
    expect(marker(doc)).toBeUndefined();
  });
  it("a createItem for a different instance after the pending TTL: the marker is still cleared", async () => {
    vi.useFakeTimers();
    const data = source();
    const first = makeEffect(data, { parent: actor });
    for (const h of Hooks.handlers.preCreateItem) h(first, data, {}, "gm1");
    vi.advanceTimersByTime(11_000);
    const second = makeEffect(source(), { parent: actor });
    await create(second);
    expect(marker(second)).toBeUndefined();
  });
  it("another client's createItem never touches the marker", async () => {
    const doc = makeEffect(source(), { parent: actor });
    await create(doc, "someone-else");
    expect(marker(doc)).toBe(true);
    expect(doc.unsetFlag).not.toHaveBeenCalled();
  });
  it("an effect without the marker is not written to", async () => {
    const data = source();
    delete data.flags[MODULE][START_STAMP_FLAG];
    const doc = makeEffect(data, { parent: actor });
    await create(doc);
    expect(doc.unsetFlag).not.toHaveBeenCalled();
  });
  it("a failing unsetFlag is warned about and never throws", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const doc = makeEffect(source(), { parent: actor });
    doc.unsetFlag = vi.fn(async () => { throw new Error("denied"); });
    await expect(create(doc)).resolves.toBeUndefined();
    expect(warn).toHaveBeenCalled();
    warn.mockRestore();
  });
});
