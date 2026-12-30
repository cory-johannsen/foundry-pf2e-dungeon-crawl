import { describe, it, expect } from "vitest";
import { readFileSync, readdirSync } from "node:fs";
import {
  buildCandidateList,
  buildManeuverCandidates,
  buildDebuffSpellCandidates,
  initAgentTurnState,
} from "../scripts/agent-candidates.mjs";
import { troopImmune, filterTroopImmune, dropTroopImmune } from "../scripts/troop-segments.mjs";
import { readCombatSource } from "./helpers/combat-source.mjs";

// #2231: troops are typically immune to non-damaging effects that target a single creature
// (Charm, Demoralize). The AI never offers them against a troop. Candidates come from the REAL builders.

const PACKS = process.env.PF2E_DATA_PACKS_DIR ?? `${process.env.HOME}/pf2e-data/packs/pf2e`;
const pack = (rel) => JSON.parse(readFileSync(`${PACKS}/${rel}`, "utf8"));

const troopActor = (id = "ant") => ({
  id, type: "npc",
  system: { traits: { value: ["animal", "troop"] }, attributes: { hp: { value: 120, max: 120, thresholds: [{ hp: 120, segments: 4 }, { hp: 80, segments: 3 }, { hp: 40, segments: 2 }] } } },
});
const plainActor = (id = "pc") => ({ id, type: "character", system: { traits: { value: ["human"] }, attributes: { hp: { value: 30, max: 30 } } } });

const opponents = [
  { id: "cT", name: "Giant Ant Army", distanceSquares: 2, hasLineOfSight: true },
  { id: "cP", name: "Fighter", distanceSquares: 2, hasLineOfSight: true },
];
const actorOf = { cT: troopActor(), cP: plainActor() };
// a Combat's combatants: an EmbeddedCollection iterates its documents
const combat = { combatants: new Set(Object.entries(actorOf).map(([id, actor]) => ({ id, actor }))) };

const fear = pack("spells/spells/rank-1/fear.json"); // a real single-target save spell with conditions (the debuff shape)

const debuff = { id: fear._id, slug: "fear", label: fear.name, cost: 2, rangeSquares: 6, save: fear.system.defense.save.statistic, entryId: "e1", conditionsByOutcome: { success: [{ slug: "frightened", value: 1 }] } };
const maneuverVocabulary = [
  { type: "maneuver", slug: "demoralize", targetId: "cT", skill: "intimidation" },
  { type: "maneuver", slug: "demoralize", targetId: "cP", skill: "intimidation" },
  { type: "maneuver", slug: "trip", targetId: "cT", skill: "athletics" },
];
const maneuverPicks = maneuverVocabulary.map(({ type, slug, targetId }) => ({ type, slug, targetId }));

function realList() {
  return buildCandidateList({
    opponents,
    readyActions: [{ slug: "mandibles", label: "Mandibles", reachSquares: 3, rangeSquares: 1, attackModifier: 5 }].filter(() => false),
    readyDebuffSpells: [debuff],
    turnState: initAgentTurnState(),
    maneuverVocabulary,
    maneuverPicks,
  });
}

describe("the candidates come from the real builders", () => {
  it("carries a Demoralize and a Debuff candidate per opponent, keyed by combatant id", () => {
    const list = realList();
    expect(list.filter((c) => c.type === "maneuver" && c.slug === "demoralize").map((c) => c.targetId)).toEqual(["cT", "cP"]);
    expect(list.filter((c) => c.type === "castDebuff").map((c) => c.targetId)).toEqual(["cT", "cP"]);
    expect(list.some((c) => c.type === "maneuver" && c.slug === "trip")).toBe(true);
  });
});

describe("troopImmune", () => {
  const demoralize = { type: "maneuver", slug: "demoralize", targetId: "cT" };
  const castDebuff = { type: "castDebuff", targetId: "cT", slug: "fear" };
  it("is true for Demoralize and a single-target non-damaging spell against a troop", () => {
    expect(troopImmune(demoralize, troopActor())).toBe(true);
    expect(troopImmune(castDebuff, troopActor())).toBe(true);
  });
  it("is false for the same candidates against a non-troop", () => {
    expect(troopImmune(demoralize, plainActor())).toBe(false);
    expect(troopImmune(castDebuff, plainActor())).toBe(false);
  });
  it("is false for damaging, area, multi-target and movement candidates against a troop", () => {
    for (const c of [
      { type: "strike", targetId: "cT" },
      { type: "cast", targetId: "cT" },
      { type: "castAttack", targetId: "cT" },
      { type: "castArea", affectedIds: ["cT"] },
      { type: "castTargetCount", targetIds: ["cT", "a", "b", "c", "d"] },
      { type: "castChain", targetId: "cT", chainedIds: ["x"] },
      { type: "multiStrike", targetId: "cT" },
      { type: "breathWeapon" },
      { type: "stride", targetId: "cT" },
      { type: "seek" },
      { type: "endTurn" },
    ]) expect(troopImmune(c, troopActor()), c.type).toBe(false);
  });
  it("#4276: every maneuver (Trip too) is filtered; the unclassified kinds are still left to the GM (not filtered)", () => {
    expect(troopImmune({ type: "maneuver", slug: "trip", targetId: "cT" }, troopActor())).toBe(true);
    expect(troopImmune({ type: "npcStrike", slug: "grasping-mandibles", targetId: "cT" }, troopActor())).toBe(false);
  });
  it("#3488: a single-target npcAbility (a save-based, no-damage ability) is filtered; an area one is not", () => {
    // was left to the GM under #2231; the live Suspend Soul offer against a troop (v0.134.467) made it part of the rule
    expect(troopImmune({ type: "npcAbility", slug: "grasping-mandibles", targetId: "cT" }, troopActor())).toBe(true);
    expect(troopImmune({ type: "npcAbility", slug: "grasping-mandibles", targetId: null, affectedIds: ["cT"] }, troopActor())).toBe(false);
  });
  it("fails open for an unresolvable target or an empty candidate", () => {
    expect(troopImmune(demoralize, null)).toBe(false);
    expect(troopImmune(demoralize, undefined)).toBe(false);
    expect(troopImmune(null, troopActor())).toBe(false);
  });
});

describe("filterTroopImmune / dropTroopImmune", () => {
  it("removes the immune pairs from the real candidate list and keeps the rest", () => {
    const list = realList();
    const out = dropTroopImmune(list, combat);
    const key = (c) => `${c.type}:${c.slug ?? ""}:${c.targetId ?? ""}`;
    expect(out.map(key)).toEqual(list.filter((c) => !(c.targetId === "cT" && (c.type === "castDebuff" || c.type === "maneuver"))).map(key));
    expect(out.some((c) => c.type === "maneuver" && c.slug === "demoralize" && c.targetId === "cT")).toBe(false);
    expect(out.some((c) => c.type === "castDebuff" && c.targetId === "cT")).toBe(false);
    expect(out.some((c) => c.type === "maneuver" && c.slug === "demoralize" && c.targetId === "cP")).toBe(true);
    expect(out.some((c) => c.type === "castDebuff" && c.targetId === "cP")).toBe(true);
    expect(out.some((c) => c.type === "maneuver" && c.slug === "trip" && c.targetId === "cT")).toBe(false); // #4276
    expect(out.at(-1).type).toBe("endTurn");
  });
  it("does not mutate its input and returns the same array when nothing is removed", () => {
    const list = realList();
    const copy = structuredClone(list);
    dropTroopImmune(list, combat);
    expect(list).toEqual(copy);
    const none = [{ type: "endTurn" }];
    expect(dropTroopImmune(none, combat)).toBe(none);
    expect(filterTroopImmune(none, () => troopActor())).toBe(none);
  });
  it("keeps a candidate whose target actor cannot be resolved (fail open)", () => {
    const list = [{ type: "maneuver", slug: "demoralize", targetId: "gone" }];
    expect(dropTroopImmune(list, combat)).toEqual(list);
    expect(dropTroopImmune(list, null)).toEqual(list);
    expect(dropTroopImmune(list, { combatants: null })).toEqual(list);
  });
  it("accepts combatants as a plain Array as well as an iterable collection", () => {
    const list = [{ type: "maneuver", slug: "demoralize", targetId: "cT" }];
    expect(dropTroopImmune(list, { combatants: [{ id: "cT", actor: troopActor() }] })).toEqual([]);
  });
  it("treats a segment actor of a real troop (traits and thresholds as live) as a troop", () => {
    const segment = { ...troopActor("seg2"), otherSegments: [troopActor("seg1")] };
    expect(troopImmune({ type: "maneuver", slug: "demoralize", targetId: "x" }, segment)).toBe(true);
  });
  it("never throws on a hostile combat or actor", () => {
    const list = [{ type: "maneuver", slug: "demoralize", targetId: "cT" }];
    const boom = { combatants: { [Symbol.iterator]() { throw new Error("x"); } } };
    expect(dropTroopImmune(list, boom)).toEqual(list);
  });
});

describe("every real pack troop is immune and the AI is not offered Demoralize or a Debuff against it", () => {
  it("filters the real candidates for each pack troop actor and keeps a non-troop pack creature's", () => {
    let n = 0;
    for (const dir of readdirSync(PACKS)) {
      let files;
      try { files = readdirSync(`${PACKS}/${dir}`).filter((f) => f.endsWith(".json")); } catch { continue; }
      for (const f of files) {
        let d;
        try { d = pack(`${dir}/${f}`); } catch { continue; }
        if (d?.type !== "npc" || !d.system?.traits?.value?.includes("troop")) continue;
        n += 1;
        const max = d.system.attributes.hp.max;
        const live = { id: d._id, type: "npc", system: { traits: { value: [...d.system.traits.value] }, attributes: { hp: { value: max, max, thresholds: [{ hp: max, segments: 4 }, { hp: Math.floor((max * 2) / 3), segments: 3 }, { hp: Math.floor(max / 3), segments: 2 }] } } } };
        const c = { combatants: [{ id: "cT", actor: live }, { id: "cP", actor: plainActor() }] };
        const out = dropTroopImmune(realList(), c);
        expect(out.some((x) => x.targetId === "cT" && (x.type === "castDebuff" || x.slug === "demoralize")), `${dir}/${f}`).toBe(false);
        expect(out.some((x) => x.targetId === "cP" && x.type === "castDebuff")).toBe(true);
      }
    }
    expect(n).toBeGreaterThanOrEqual(90);
  });
});

describe("wiring in the candidate pipeline (#2231)", () => {
  const src = readCombatSource();
  it("applies dropTroopImmune to the assembled list in buildPendingAgentTurn, once", () => {
    expect(src).toMatch(/import \{ dropTroopImmune(, [A-Za-z]+)* \} from "\.\/troop-segments\.mjs";/); // #2530 added imports on the same line
    expect(src.match(/dropTroopImmune\(/g)).toHaveLength(1);
    const at = src.indexOf("dropTroopImmune(");
    const start = src.lastIndexOf("async function buildPendingAgentTurn");
    expect(start).toBeGreaterThan(-1);
    expect(at).toBeGreaterThan(start);
    const stmt = src.slice(src.lastIndexOf("withLightFacts(", at), src.indexOf("lightFacts)", at));
    expect(stmt).toMatch(/^withLightFacts\(dropTroopImmune\(dropRageRestricted\(/); // a later wrapper (#2011 bondedCandidateFilter) may enclose the whole call
    expect(stmt.endsWith("), combat), ")).toBe(true); // dropTroopImmune(<the whole list>, combat)
  });
});
