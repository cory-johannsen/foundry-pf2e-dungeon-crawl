import { describe, it, expect, vi } from "vitest";
import { readFileSync } from "node:fs";
import { descriptionHash } from "../scripts/npc-prose-table.mjs";
import { loadAfflictionTable, applyExposure, enterStage, findAfflictions, MODULE_ID } from "../scripts/afflictions.mjs";
import { mergingFlagStore } from "./helpers/merging-flag-store.mjs";

// #2137: the affliction marker is written with `marker.update({"flags.<m>.affliction": record})`, which MERGES in Foundry: keys the
// stage entry deletes from the record (onsetUntil, onsetStage, lockedCondition) must be removed with -= markers.
const raw = JSON.parse(readFileSync(new URL("../data/npc-afflictions.json", import.meta.url), "utf8"));
const table = loadAfflictionTable(raw, { hashOf: descriptionHash });

function fakeEffect(data) {
  const store = mergingFlagStore(data.flags ?? {});
  const e = {
    id: `e${Math.random().toString(36).slice(2, 8)}`, name: data.name, type: "effect", system: structuredClone(data.system ?? {}),
    get flags() { return store.flags; },
    update: vi.fn(async (u) => {
      const flagUpdates = Object.fromEntries(Object.entries(u).filter(([k]) => k.startsWith("flags.")));
      await store.update(flagUpdates);
      if (u.name) e.name = u.name;
    }),
  };
  return e;
}
function setup() {
  const actor = {
    name: "Victim", uuid: "Actor.v", items: [], system: { attributes: { immunities: [] } },
    get itemTypes() { return { effect: actor.items.filter((i) => i.type === "effect") }; },
    createEmbeddedDocuments: vi.fn(async (_t, docs) => { const made = docs.map(fakeEffect); actor.items.push(...made); return made; }),
    deleteEmbeddedDocuments: vi.fn(async () => {}),
  };
  const target = { name: "Victim", actor, token: { id: "t1" } };
  const deps = {
    table, hashOf: descriptionHash, worldTime: () => 1000, round: () => 2,
    rollSave: vi.fn(async () => "failure"),
    applyCondition: vi.fn(async () => true), removeCondition: vi.fn(async () => {}), applyDamage: vi.fn(async () => {}),
    post: vi.fn(async () => {}), whisper: vi.fn(async () => {}), killTarget: vi.fn(async () => "defeated"),
  };
  return { actor, target, deps };
}
const rec = (actor) => findAfflictions(actor)[0].flags[MODULE_ID].affliction;
/** An exposed (pending) marker with an onset, as createMarker writes it. */
async function exposed() {
  const { actor, target, deps } = setup();
  const def = [...table.entries.values()].find((d) => d.stages.length >= 2 && d.onset > 0) ?? [...table.entries.values()][0];
  const [marker] = await actor.createEmbeddedDocuments("Item", [{ name: def.name, type: "effect", flags: { [MODULE_ID]: { affliction: { slug: def.slug ?? [...table.entries.keys()].find((k) => table.entries.get(k) === def), pending: true, stage: 0, onsetUntil: 1500, onsetStage: 1, lockedCondition: "fatigued", appliedConditions: [], nextSaveBonus: 0 } } } }]);
  return { actor, target, deps, marker, def };
}

describe("an affliction stage change drops its stale keys on a merging flag store (#2137)", () => {
  it("entering a stage removes onsetUntil and onsetStage", async () => {
    const { actor, target, deps, marker } = await exposed();
    expect(rec(actor).onsetUntil).toBe(1500);
    await enterStage(target, marker, 1, deps);
    const r = rec(actor);
    expect(r.stage).toBe(1);
    expect(r).not.toHaveProperty("onsetUntil");
    expect(r).not.toHaveProperty("onsetStage");
  });
  it("a stage that locks no condition removes a stale lockedCondition; one that locks keeps it", async () => {
    const { actor, target, deps, marker, def } = await exposed();
    const unlocked = def.stages.findIndex((s) => !s.lockedCondition);
    expect(unlocked).toBeGreaterThanOrEqual(0);
    await enterStage(target, marker, unlocked + 1, deps);
    expect(rec(actor)).not.toHaveProperty("lockedCondition");
    const lockedIdx = def.stages.findIndex((s) => s.lockedCondition);
    if (lockedIdx >= 0) {
      await enterStage(target, marker, lockedIdx + 1, deps);
      expect(rec(actor).lockedCondition).toBe(def.stages[lockedIdx].lockedCondition);
    }
  });
  it("other record keys survive the write", async () => {
    const { actor, target, deps, marker } = await exposed();
    await enterStage(target, marker, 1, deps);
    const r = rec(actor);
    expect(r.nextSaveBonus).toBe(0);
    expect(r.afflictedAt).toBe(1000);
    expect(Array.isArray(r.appliedConditions)).toBe(true);
  });
});
