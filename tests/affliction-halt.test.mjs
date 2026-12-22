import { describe, it, expect, vi } from "vitest";
import { readFileSync } from "node:fs";
import { descriptionHash } from "../scripts/npc-prose-table.mjs";
import { loadAfflictionTable, onAfflictionTurn, findAfflictions, MODULE_ID } from "../scripts/afflictions.mjs";
import { progressionHalted, lightFactsForActor, validateHaltedBy } from "../scripts/affliction-halt.mjs";

// #3562: Vargouille's Kiss can't progress in sunlight or in a 3rd-rank or higher light. Live shape: a Foundry 14 scene with
// `environment.globalLight.enabled` / `environment.darknessLevel`, ambient light documents with `config { bright, dim, luminosity }` and the module's
// `flags[MODULE].light { magical, rank }`, token documents with x/y/width/height.
const raw = JSON.parse(readFileSync(new URL("../data/npc-afflictions.json", import.meta.url), "utf8"));
const table = loadAfflictionTable(raw, { hashOf: descriptionHash });
const kiss = table.entries.get("vargouilles-kiss");

const G = 100;
const light = (id, x, y, flags = {}, over = {}) => ({ id, x, y, hidden: false, config: { bright: 20, dim: 40, luminosity: 0.5, ...over }, flags: { [MODULE_ID]: flags } }); // the live flag shape (light-adapter moduleFlags): { magical, rank } directly under the module id
const scene = ({ global = false, darkness = 0, lights = [] } = {}) => ({
  grid: { size: G, distance: 5 }, environment: { darknessLevel: darkness, globalLight: { enabled: global, darkness: { min: 0, max: 1 } } },
  lights: { contents: lights }, tokens: { contents: [] }, regions: { contents: [] },
});
const tok = (sc, gx = 5, gy = 5) => ({ id: "tk", x: gx * G, y: gy * G, width: 1, height: 1, elevation: 0, parent: sc });
const factsFor = (sc, gx, gy) => lightFactsForActor({ token: tok(sc, gx, gy) }, sc);

describe("progressionHalted (#3562)", () => {
  it("sunlight needs sunlit; a magical light needs its rank at least minRank; nothing listed or no facts is false", () => {
    expect(progressionHalted(kiss, { sunlit: true, magicalRank: null })).toBe(true);
    expect(progressionHalted(kiss, { sunlit: false, magicalRank: 3 })).toBe(true);
    expect(progressionHalted(kiss, { sunlit: false, magicalRank: 4 })).toBe(true);
    expect(progressionHalted(kiss, { sunlit: false, magicalRank: 2 })).toBe(false);
    expect(progressionHalted(kiss, { sunlit: false, magicalRank: 0 })).toBe(false);
    expect(progressionHalted(kiss, { sunlit: false, magicalRank: null })).toBe(false);
    expect(progressionHalted(kiss, null)).toBe(false);
    expect(progressionHalted(table.entries.get("filth-fever-dc14"), { sunlit: true, magicalRank: 9 })).toBe(false);
  });
  it("validateHaltedBy: kinds and rank", () => {
    expect(validateHaltedBy(kiss.haltedBy)).toBeNull();
    expect(validateHaltedBy([])).toMatch(/non-empty/);
    expect(validateHaltedBy([{ kind: "x" }])).toMatch(/kinds/);
    expect(validateHaltedBy([{ kind: "magicalLight", minRank: 0 }])).toMatch(/minRank/);
  });
});

describe("lightFactsForActor (#3562)", () => {
  it("a scene with global illumination on and bright darkness is sunlit; without global illumination it never is, however bright", () => {
    expect(factsFor(scene({ global: true, darkness: 0 }), 5, 5).sunlit).toBe(true);
    expect(factsFor(scene({ global: false, darkness: 0 }), 5, 5).sunlit).toBe(false);
    expect(factsFor(scene({ global: true, darkness: 0.9 }), 5, 5).sunlit).toBe(false);
  });
  it("a rank 3 magical ambient light covering the token gives rank 3; rank 2 gives 2; a plain light, none; out of range, none", () => {
    expect(factsFor(scene({ lights: [light("a", 5 * G + 50, 5 * G + 50, { magical: true, rank: 3 })] }), 5, 5).magicalRank).toBe(3);
    expect(factsFor(scene({ lights: [light("a", 5 * G + 50, 5 * G + 50, { magical: true, rank: 2 })] }), 5, 5).magicalRank).toBe(2);
    expect(factsFor(scene({ lights: [light("a", 5 * G + 50, 5 * G + 50, {})] }), 5, 5).magicalRank).toBeNull();
    expect(factsFor(scene({ lights: [light("a", 40 * G, 40 * G, { magical: true, rank: 3 })] }), 5, 5).magicalRank).toBeNull();
  });
  it("a magical light with no rank counts as rank 0, never 3", () => {
    expect(factsFor(scene({ lights: [light("a", 5 * G + 50, 5 * G + 50, { magical: true })] }), 5, 5).magicalRank).toBe(0);
  });
  it("magical darkness is not a light effect: no rank is reported", () => {
    const dark = light("d", 5 * G + 50, 5 * G + 50, { magical: true, rank: 4 }, { luminosity: -0.5 });
    expect(factsFor(scene({ lights: [dark] }), 5, 5).magicalRank).toBeNull();
  });
  it("it does not depend on the lightAffectsVisibility setting", () => {
    globalThis.game = { settings: { get: () => false } };
    try {
      expect(factsFor(scene({ global: true }), 5, 5).sunlit).toBe(true);
    } finally {
      delete globalThis.game;
    }
  });
  it("an unreadable scene or token gives null, never a throw", () => {
    expect(lightFactsForActor({ token: null }, scene())).toBeNull();
    expect(lightFactsForActor({ token: { ...tok(scene()), parent: null } }, null)).toBeNull();
    expect(lightFactsForActor(null, null)).toBeNull();
  });
});

function fakeMarker(record) {
  const m = {
    id: "m1", type: "effect", name: "m", flags: { [MODULE_ID]: { affliction: structuredClone(record) } }, system: {},
    update: vi.fn(async (u) => {
      for (const [k, v] of Object.entries(u)) {
        if (k === "name") m.name = v;
        else if (k.startsWith("flags.")) m.flags[MODULE_ID].affliction = structuredClone(v);
      }
    }),
  };
  return m;
}
const stage = (n, over = {}) => ({
  slug: "vargouilles-kiss", name: "Vargouille's Kiss", sourceTokenId: "s", exposedAtRound: 1, pending: false, stage: n, stageStartedAt: 1000, lastSaveAt: 1000, afflictedAt: 1000,
  appliedConditions: [], nextSaveBonus: 0, ...over,
});
function turnWith({ degree, facts, record = stage(2), now = 1000 + 7200, deps = {} }) {
  const marker = fakeMarker(record);
  const actor = { name: "Victim", items: [marker], get itemTypes() { return { effect: actor.items }; }, deleteEmbeddedDocuments: vi.fn(async (_t, ids) => { actor.items = actor.items.filter((i) => !ids.includes(i.id)); }) };
  const combatant = { name: "Victim", actor, token: { id: "tk" } };
  const log = { applied: [], removed: [], posts: [] };
  const d = {
    table, hashOf: descriptionHash, worldTime: () => now, round: () => 1, lightFacts: () => facts,
    rollSave: vi.fn(async () => degree),
    applyCondition: vi.fn(async (_t, c) => { log.applied.push(c.slug); return true; }), removeCondition: vi.fn(async (_t, s) => { log.removed.push(s); }),
    applyDamage: vi.fn(async () => {}), post: vi.fn(async (h) => { log.posts.push(h); }), whisper: vi.fn(async () => {}), killTarget: vi.fn(async () => "defeated"), ...deps,
  };
  return { marker, actor, combatant, d, log, run: () => onAfflictionTurn({}, combatant, d) };
}
const recOf = (m) => m.flags[MODULE_ID].affliction;

describe("the halt rule inside onAfflictionTurn (#3562)", () => {
  it("a failed save at a halting position keeps the stage and restarts the stage timer", async () => {
    const t = turnWith({ degree: "failure", facts: { sunlit: true, magicalRank: null } });
    await t.run();
    expect(t.d.rollSave).toHaveBeenCalledTimes(1);
    expect(recOf(t.marker)).toMatchObject({ stage: 2, lastSaveAt: 1000 + 7200 });
    expect(t.log.applied).toEqual([]);
    expect(t.log.posts.join()).toMatch(/cannot progress/);
    // the restarted timer: not due again until another two hours
    t.d.worldTime = () => 1000 + 7200 + 7199;
    t.d.rollSave.mockClear();
    await t.run();
    expect(t.d.rollSave).not.toHaveBeenCalled();
  });
  it("a critical failure at a halting position also keeps the stage", async () => {
    const t = turnWith({ degree: "criticalFailure", facts: { sunlit: false, magicalRank: 3 } });
    await t.run();
    expect(recOf(t.marker).stage).toBe(2);
  });
  it("a success at a halting position still lowers the stage", async () => {
    const t = turnWith({ degree: "success", facts: { sunlit: true, magicalRank: null }, record: stage(3, { appliedConditions: [{ slug: "stupefied", value: 1 }] }) });
    await t.run();
    expect(recOf(t.marker).stage).toBe(2);
    expect(t.log.removed).toEqual(["stupefied"]);
  });
  it("a rank 2 light, no light and unreadable light data do not halt: the failed save advances", async () => {
    for (const facts of [{ sunlit: false, magicalRank: 2 }, { sunlit: false, magicalRank: null }, null]) {
      const t = turnWith({ degree: "failure", facts });
      await t.run();
      expect(recOf(t.marker).stage, JSON.stringify(facts)).toBe(3);
    }
  });
  it("a throwing light read does not halt and never stops the save", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const t = turnWith({ degree: "failure", facts: null, deps: { lightFacts: () => { throw new Error("no scene"); } } });
    await t.run();
    expect(recOf(t.marker).stage).toBe(3);
    warn.mockRestore();
  });
  it("an affliction without haltedBy never reads the light", async () => {
    const lightFacts = vi.fn(() => ({ sunlit: true, magicalRank: 9 }));
    const t = turnWith({
      degree: "failure", facts: null, deps: { lightFacts },
      record: { ...stage(1), slug: "filth-fever-dc14", name: "Filth Fever", lastSaveAt: 0, stageDuration: 3600 },
    });
    await t.run();
    expect(lightFacts).not.toHaveBeenCalled();
    expect(recOf(t.marker).stage).toBe(2);
  });
  it("stage 5 is death through the outcome", async () => {
    const t = turnWith({ degree: "failure", facts: { sunlit: false, magicalRank: null }, record: stage(4, { lastSaveAt: 0 }) });
    await t.run();
    expect(recOf(t.marker).stage).toBe(5);
    expect(t.d.killTarget).toHaveBeenCalledTimes(1);
    expect(findAfflictions(t.actor)).toHaveLength(1);
  });
});
