import { describe, it, expect, vi, beforeEach } from "vitest";
import { readFileSync } from "node:fs";
import { castAreaSpellAndApplySaves, castDualAreaAndApply } from "../scripts/dungeon-combat.mjs";
import { buildAreaSpellCandidates, buildTierScalingAreaSpellCandidates, buildAutoHitAreaSpellCandidates, buildBreathWeaponCandidates, buildDualNatureSpellCandidates, affectedSegmentsOf } from "../scripts/agent-candidates.mjs";
import { fanOutByTokenIds, segmentTokenIdsInRange, dualAreaTargets } from "../scripts/troop-area-fanout.mjs";
import { segmentViews } from "../scripts/troop-segments.mjs";

// #4383: the AI area-spell route. A placement records the caught segment tokens of a troop (`segmentTokenIds`), the candidate carries them as `affectedSegments`, and the cast gets
// one target per caught segment: one Reflex save each, damage applied once per segment against the troop's ONE hit point pool (each application hits the troop once).
const G = 100;
const DEG = ["criticalFailure", "failure", "success", "criticalSuccess"];

function npcActor(name, outcome) {
  const roll = vi.fn(async () => {
    game.messages.contents.push({ flags: { pf2e: { context: { outcome } } } });
    return { degreeOfSuccess: DEG.indexOf(outcome) };
  });
  return {
    name, type: "npc", items: [], created: [],
    system: { attributes: { hp: { value: 100, max: 100, thresholds: [{ hp: 100, segments: 3 }, { hp: 66, segments: 2 }, { hp: 33, segments: 1 }] } }, traits: { size: { value: "med" }, value: ["troop"] } },
    saves: { reflex: { roll } },
    applyDamage: vi.fn(async () => {}),
    createEmbeddedDocuments: vi.fn(async () => []),
  };
}
// a live-shaped two-segment troop: own token + one more scene token of the troop, CombatantPF2e#tokens = [own, ...scene tokens], each segment its own actor and its own save.
function makeTroop(outcomes = ["failure", "failure"]) {
  const own = npcActor("Troop", outcomes[0]);
  const second = npcActor("Troop", outcomes[1]);
  own.otherSegments = [second]; second.otherSegments = [own];
  const t1 = { id: "t1", x: 4 * G, y: 0, width: 1, height: 1, actor: own, flags: { pf2e: { troop: { id: "tr", linked: false } } } };
  const t2 = { id: "t2", x: 4 * G, y: 2 * G, width: 1, height: 1, actor: second, flags: { pf2e: { troop: { id: "tr", linked: false } } } };
  const c = { id: "troop", name: "Troop", isDefeated: false, token: t1, actor: own, flags: { pf2e: { troop: "tr" } } };
  Object.defineProperty(c, "tokens", { get: () => [t1, t1, t2] });
  return { c, own, second, t1, t2 };
}
function caster(combat) {
  const actor = { name: "Caster", type: "npc", items: [], system: { attributes: { hp: { value: 10 } }, traits: { size: { value: "med" } } } };
  actor.spellcasting = { contents: [{ id: "en", statistic: { dc: { value: 20 } }, cast: async () => {}, spells: { contents: [{ id: "sp", name: "Fireball", system: { area: { type: "burst", value: 20 }, damage: { d1: { type: "fire", formula: "4d6" } }, time: { value: "2" }, traits: { value: [] }, description: { value: "" } }, rollDamage: async () => ({ total: 10, alter: async () => ({ total: 5 }) }) }] }, tradition: "arcane" }] };
  return { id: "cas", name: "Caster", isDefeated: false, token: { id: "tcas", x: 0, y: 0, width: 1, height: 1, actor }, actor, combat };
}

beforeEach(() => {
  globalThis.foundry = { utils: { escapeHTML: (s) => s } };
  globalThis.game = { i18n: { format: (k) => k }, user: { isGM: true, flags: { pf2e: { settings: {} } }, update: async () => {} }, messages: { contents: [] }, modules: { get: () => ({ version: "0" }) }, packs: { get: () => undefined } };
  globalThis.ChatMessage = { create: async () => {}, getWhisperRecipients: () => [], getSpeaker: () => ({}) };
  globalThis.CONST = { WALL_MOVEMENT_TYPES: { NONE: 0, NORMAL: 20 }, WALL_DOOR_TYPES: { NONE: 0, DOOR: 1, SECRET: 2 }, WALL_DOOR_STATES: { CLOSED: 0, OPEN: 1, LOCKED: 2 } };
  globalThis.CONFIG = { PF2E: { actionTraits: {} }, Dice: { rolls: [class DamageRoll { constructor(f) { this.formula = f; this.total = 10; } async evaluate() { return this; } async alter() { return this; } async toMessage() {} }] } };
  globalThis.fromUuid = vi.fn(async () => null);
  vi.spyOn(console, "warn").mockImplementation(() => {});
  vi.spyOn(console, "debug").mockImplementation(() => {});
  vi.spyOn(console, "error").mockImplementation(() => {});
});

describe("the AI area-spell route saves once per caught troop segment (#4383)", () => {
  const cast = async (targets, c) => {
    const combat = { combatants: [c.c], scene: { id: "s", grid: { size: G, distance: 5 }, tokens: [c.t1, c.t2], walls: { contents: [] } }, getFlag: () => undefined };
    return castAreaSpellAndApplySaves(caster(combat), targets, "sp", "en", "reflex", { centerType: "caster" });
  };
  it("two caught segments: one Reflex save on each segment's own actor, two outcomes", async () => {
    const c = makeTroop(["failure", "success"]);
    const targets = fanOutByTokenIds([c.c], { troop: ["t1", "t2"] }, segmentViews);
    const out = await cast(targets, c);
    expect(c.own.saves.reflex.roll).toHaveBeenCalledTimes(1);
    expect(c.second.saves.reflex.roll).toHaveBeenCalledTimes(1);
    expect(out.map((o) => o.outcome)).toEqual(["failure", "success"]);
  });
  it("damage is applied once per caught segment, every application on the troop's own actor (one pool)", async () => {
    const c = makeTroop(["failure", "failure"]);
    await cast(fanOutByTokenIds([c.c], { troop: ["t1", "t2"] }, segmentViews), c);
    expect(c.own.applyDamage).toHaveBeenCalledTimes(2);
    expect(c.second.applyDamage).not.toHaveBeenCalled();
  });
  it("without the record (one target) it is one save and one application, as before", async () => {
    const c = makeTroop(["failure", "failure"]);
    await cast([c.c], c);
    expect(c.own.saves.reflex.roll).toHaveBeenCalledTimes(1);
    expect(c.second.saves.reflex.roll).not.toHaveBeenCalled();
    expect(c.own.applyDamage).toHaveBeenCalledTimes(1);
  });
  it("only the caught segment: a record naming one segment gives one save", async () => {
    const c = makeTroop(["failure", "failure"]);
    await cast(fanOutByTokenIds([c.c], { troop: ["t2"] }, segmentViews), c);
    expect(c.own.saves.reflex.roll).not.toHaveBeenCalled();
    expect(c.second.saves.reflex.roll).toHaveBeenCalledTimes(1);
  });
});

describe("the candidate carries the caught segments (#4383)", () => {
  it("affectedSegmentsOf: only entries that name segment tokens, nothing for a plain placement", () => {
    expect(affectedSegmentsOf([{ id: "a", name: "A" }, { id: "troop", name: "T", segmentTokenIds: ["t1", "t2"] }])).toEqual({ affectedSegments: { troop: ["t1", "t2"] } });
    expect(affectedSegmentsOf([{ id: "a", name: "A" }])).toEqual({});
    expect(affectedSegmentsOf(undefined)).toEqual({});
    expect(affectedSegmentsOf([{ id: "t", segmentTokenIds: [] }])).toEqual({});
  });
  it("buildAreaSpellCandidates puts affectedSegments on a castArea candidate, and leaves it off without a troop", () => {
    const spell = (affected) => ({ id: "sp", entryId: "en", slug: "fireball", label: "Fireball", cost: 2, save: "reflex", basic: true, placements: [{ centerType: "caster", centerId: null, affected, affectedAllies: [] }] });
    const [withTroop] = buildAreaSpellCandidates({ readyAreaSpells: [spell([{ id: "troop", name: "T", segmentTokenIds: ["t1", "t2"] }])], actionsRemaining: 3 });
    expect(withTroop.affectedSegments).toEqual({ troop: ["t1", "t2"] });
    const [plain] = buildAreaSpellCandidates({ readyAreaSpells: [spell([{ id: "a", name: "A" }])], actionsRemaining: 3 });
    expect("affectedSegments" in plain).toBe(false);
  });
  it("the tier-scaling, auto-hit-tier and breath candidates carry affectedSegments too, and none without a troop", () => {
    const placements = (affected) => [{ centerType: "caster", centerId: null, affected, affectedAllies: [] }];
    const troop = [{ id: "troop", name: "T", segmentTokenIds: ["t1", "t2"] }];
    const plain = [{ id: "a", name: "A" }];
    const tier = (affected) => ({ id: "sp", entryId: "en", slug: "burn", label: "Burn", cost: 2, save: "reflex", basic: true, placements: placements(affected) });
    const breath = (affected) => ({ id: "b", itemId: "b", slug: "breath", label: "Breath", cost: 2, save: "reflex", dc: 20, damageFormula: "4d6", damageType: "fire", rechargeFormula: "1d4", placements: placements(affected) });
    const kinds = [
      (a) => buildTierScalingAreaSpellCandidates({ readyTierScalingAreaSpells: [tier(a)], actionsRemaining: 3 })[0],
      (a) => buildAutoHitAreaSpellCandidates({ readyAutoHitAreaSpells: [tier(a)], actionsRemaining: 3 })[0],
      (a) => buildBreathWeaponCandidates({ readyBreathWeapons: [breath(a)], actionsRemaining: 3 })[0],
    ];
    for (const build of kinds) {
      expect(build(troop).affectedSegments).toEqual({ troop: ["t1", "t2"] });
      expect("affectedSegments" in build(plain)).toBe(false);
    }
  });
  it("the four AI area routes (castArea, castAreaTier, castAutoHitAreaTier, breathWeapon) fan their targets out from the candidate's record (source pin)", () => {
    const src = readFileSync(new URL("../scripts/combat-agent-loop.mjs", import.meta.url), "utf8");
    expect((src.match(/fanOutByTokenIds\(withBondedGuardians\(/g) ?? []).length).toBe(4);
    expect((src.match(/candidate\.affectedSegments, segmentViews\)/g) ?? []).length).toBe(5); // the four routes + the castDualArea harm side (#4393)
  });
});

describe("the 3-action Harm/Heal area (castDualArea) saves once per caught segment (#4393)", () => {
  const dualSpell = (harmTargets) => ({ id: "sp1", slug: "harm", label: "Harm", entryId: "en", harmfulTrait: "living", save: "reflex", basic: true, singleTargetTiers: [], areaTier: { cost: 3, harmTargets, healTargets: [] } });
  it("the candidate carries the caught segments of a troop on the harm side, and nothing without one", () => {
    const [c] = buildDualNatureSpellCandidates({ readyDualNatureSpells: [dualSpell([{ id: "troop", name: "T", segmentTokenIds: ["t1", "t2"] }])], actionsRemaining: 3 });
    expect(c.affectedSegments).toEqual({ troop: ["t1", "t2"] });
    const [plain] = buildDualNatureSpellCandidates({ readyDualNatureSpells: [dualSpell([{ id: "a", name: "A" }])], actionsRemaining: 3 });
    expect("affectedSegments" in plain).toBe(false);
  });
  it("the executor saves per harm-target view: one Reflex save on each segment's own actor", async () => {
    const c = makeTroop(["failure", "success"]);
    const combat = { combatants: [c.c], scene: { id: "s", grid: { size: G, distance: 5 }, tokens: [c.t1, c.t2], walls: { contents: [] } }, getFlag: () => undefined };
    const out = await castDualAreaAndApply(caster(combat), fanOutByTokenIds([c.c], { troop: ["t1", "t2"] }, segmentViews), [], "sp", "en", "reflex");
    expect(c.own.saves.reflex.roll).toHaveBeenCalledTimes(1);
    expect(c.second.saves.reflex.roll).toHaveBeenCalledTimes(1);
    expect(out.map((o) => o.outcome)).toEqual(["failure", "success"]);
  });
  it("segmentTokenIdsInRange: the troop's segments within the radius, in token order, whatever the lead token's distance; none for a non-troop", () => {
    const c = makeTroop();
    const dist = (_o, t) => (t.id === "t1" ? 9 : 3); // the lead segment is out of range, the other is in
    expect(segmentTokenIdsInRange(c.c, { id: "o" }, 4, dist, (x) => [c.t1, c.t2])).toEqual(["t2"]);
    expect(segmentTokenIdsInRange(c.c, { id: "o" }, 4, (_o, t) => (t.id === "t1" ? 4 : 5), () => [c.t1, c.t2])).toEqual(["t1"]); // the radius itself is in range
    expect(segmentTokenIdsInRange({ id: "solo", token: { id: "x" } }, { id: "o" }, 4, dist, (x) => [x.token])).toEqual([]);
  });
  it("the dual-area dispatch fans the harm side out from the candidate's record, and the builder records the in-range segments (source pins)", () => {
    const loop = readFileSync(new URL("../scripts/combat-agent-loop.mjs", import.meta.url), "utf8");
    expect(loop).toMatch(/const harmTargets = fanOutByTokenIds\(allNearby\.filter\(\(c\) =>\s*candidate\.harmIds\.includes\(c\.id\),\s*\), candidate\.affectedSegments, segmentViews\)/);
    const turn = readFileSync(new URL("../scripts/combat-agent-turn.mjs", import.meta.url), "utf8");
    expect(turn).toContain("dualAreaTargets({"); // the builder calls the helper the behavioural tests below drive
  });
  it("dualAreaTargets: a troop in range by any segment is a harm target naming its in-range segments; the same troop on the heal side is ONE entry with no segments", () => {
    const c = makeTroop();
    const troop = { ...c.c, name: "Troop" };
    const solo = { id: "solo", name: "Solo", token: { id: "x", x: 0, y: 0 } };
    const far = { id: "far", name: "Far", token: { id: "y", x: 0, y: 0 } };
    const dist = (_o, t) => ({ t1: 9, t2: 3, x: 2, y: 20 }[t.id]);
    const args = { nearby: [troop, solo, far], origin: { id: "o" }, radiusSquares: 4, dist, tokensOf: (x) => (x === troop ? [c.t1, c.t2] : [x.token]), canHeal: () => true };
    const harm = dualAreaTargets({ ...args, polarity: () => "harm" });
    expect(harm.harmTargets).toEqual([{ id: "troop", name: "Troop", segmentTokenIds: ["t2"] }, { id: "solo", name: "Solo" }]); // the lead segment is 9 out; the other 3 in
    expect(harm.healTargets).toEqual([]);
    const heal = dualAreaTargets({ ...args, polarity: () => "heal" });
    expect(heal.healTargets).toEqual([{ id: "troop", name: "Troop" }, { id: "solo", name: "Solo" }]);
    expect(heal.harmTargets).toEqual([]);
    expect(dualAreaTargets({ ...args, polarity: () => "heal", canHeal: (x) => x.id !== "troop" }).healTargets).toEqual([{ id: "solo", name: "Solo" }]);
  });
});
