import { describe, it, expect } from "vitest";
import { buildNpcAbilityVocabulary, buildNpcAbilityCandidates, buildCandidateList, initAgentTurnState } from "../scripts/agent-candidates.mjs";
import { parseSaveAbility, describeNpcAbility } from "../scripts/npc-ability-parse.mjs";
import { dropTroopImmune, troopImmune } from "../scripts/troop-segments.mjs";
import { BRAND_FAMILY } from "../scripts/brand-of-impenitent.mjs";
import { SUSPEND_SOUL_FAMILY } from "../scripts/suspend-soul.mjs";
import { packItem, pack } from "./helpers/suspend-brand-world.mjs";

// #3488 (live, ops-verifier v0.134.467): a Quintessivore AI was offered "Suspend Soul vs <troop>" as an `npcAbility` save offer ("will DC 29, single
// target within 15 ft; outcome resolved by the GM") next to the same offer against a non-troop. The scratch actor was named "zz Quintessivore", so the
// reviewed table (`heldBy` the creature's name) did not match and the item fell to the generic save-ability offer (type npcAbility), which the first
// filter (#3490) did not name. Troop Defenses: troops are typically immune to non-damaging effects that target a single creature. The REAL pack item
// goes through the REAL parser, vocabulary and candidate builders here; the troop is the live shape (one combatant entry, other segments on the actor).

const segment = (id) => ({ id, type: "npc", system: { traits: { value: ["animal", "troop"] }, attributes: { hp: { value: 120, max: 120, thresholds: [{ hp: 120, segments: 4 }, { hp: 80, segments: 3 }, { hp: 40, segments: 2 }] } } } });
const troop = () => ({ ...segment("ant1"), otherSegments: [segment("ant2"), segment("ant3"), segment("ant4")] });
const plain = () => ({ id: "pc", type: "character", system: { traits: { value: ["human"] }, attributes: { hp: { value: 30, max: 30 } } } });
const combat = { combatants: [{ id: "cT", actor: troop(), tokens: [{ id: "tk" }], token: { id: "tk" } }, { id: "cP", actor: plain(), tokens: [{ id: "tp" }], token: { id: "tp" } }] };
const opponents = [{ id: "cT", name: "Giant Ant Army", distanceSquares: 1, hasLineOfSight: true }, { id: "cP", name: "Fighter", distanceSquares: 1, hasLineOfSight: true }];

/** The offer the AI gets for a real pack item: parse, ready-entry (as computeReadyNpcAbilities builds it), vocabulary, candidate. */
function offersFor(creature, name) {
  const raw = packItem(creature, name);
  const item = { ...raw, id: `item-${name}`, name: raw.name };
  const descriptor = parseSaveAbility(item);
  if (!descriptor) throw new Error(`${name} did not parse`);
  const ready = { itemId: item.id, slug: name.toLowerCase().replace(/\s+/g, "-"), name: item.name, mode: descriptor.mode, cost: descriptor.cost, summary: describeNpcAbility(descriptor), affectsAllies: descriptor.affectsAllies, immuneIds: [] };
  const vocabulary = buildNpcAbilityVocabulary(descriptor.shape.areaType
    ? { readyAreaAbilities: [{ ...ready, areaType: descriptor.shape.areaType, distanceFeet: descriptor.shape.distanceFeet, rangeFeet: null, placements: [{ centerType: "self", centerId: null, affected: opponents, affectedAllies: [] }] }], opponents, actionsRemaining: 3 }
    : { readySingleTargetAbilities: [{ ...ready, rangeFeet: descriptor.shape.rangeFeet }], opponents, actionsRemaining: 3 });
  const picks = vocabulary.map((e) => ({ type: "npcAbility", slug: e.slug, targetId: e.targetId, itemId: e.itemId }));
  return { descriptor, vocabulary, candidates: buildNpcAbilityCandidates({ npcAbilityVocabulary: vocabulary, picks, opponents }) };
}

describe.runIf(pack.ok)("the real Quintessivore Suspend Soul as a generic npcAbility offer (#3488)", () => {
  const { descriptor, candidates } = offersFor("Quintessivore", "Suspend Soul");
  it("is a single-target save ability offered against both opponents", () => {
    expect(descriptor.shape.areaType ?? null).toBeNull();
    expect(candidates.map((c) => [c.type, c.targetId]).sort()).toEqual([["npcAbility", "cP"], ["npcAbility", "cT"]]);
    expect(candidates[0].summary).toContain("single target within 15 ft");
  });
  it("the troop offer is dropped, the plain creature's stays", () => {
    const kept = dropTroopImmune(candidates, combat);
    expect(kept.map((c) => c.targetId)).toEqual(["cP"]);
    expect(troopImmune(candidates.find((c) => c.targetId === "cT"), combat.combatants[0].actor)).toBe(true);
    expect(troopImmune(candidates.find((c) => c.targetId === "cP"), plain())).toBe(false);
  });
  it("through the whole candidate list: the troop offer is filtered and the rest of the list is untouched", () => {
    const all = buildCandidateList({ opponents, readyActions: [], turnState: initAgentTurnState(), npcAbilityVocabulary: offersFor("Quintessivore", "Suspend Soul").vocabulary, maneuverPicks: candidates.map((c) => ({ type: "npcAbility", slug: c.slug, targetId: c.targetId, itemId: c.itemId })) });
    const out = dropTroopImmune(all, combat);
    expect(all.filter((c) => c.type === "npcAbility")).toHaveLength(2);
    expect(out.filter((c) => c.type === "npcAbility").map((c) => c.targetId)).toEqual(["cP"]);
    expect(out.at(-1).type).toBe("endTurn");
  });
});

describe("npcAbility offers: single creature versus area (#3488)", () => {
  const troopActor = () => combat.combatants[0].actor;
  const one = { type: "npcAbility", slug: "x", targetId: "cT", affectedIds: ["cT"] };
  it("a single-target offer is dropped against a troop; a plain target keeps it", () => {
    expect(troopImmune(one, troopActor())).toBe(true);
    expect(troopImmune(one, plain())).toBe(false);
  });
  it("an area offer (no targetId) stays, whatever it catches; a single-target offer reaching 5 or more stays", () => {
    expect(troopImmune({ type: "npcAbility", slug: "x", targetId: null, affectedIds: ["cT"] }, troopActor())).toBe(false);
    expect(troopImmune({ type: "npcAbility", slug: "x", targetId: null, affectedIds: ["cT", "a", "b", "c", "d"] }, troopActor())).toBe(false);
    expect(troopImmune({ ...one, affectedIds: ["cT", "a", "b", "c", "d"] }, troopActor())).toBe(false);
    expect(troopImmune({ ...one, affectedIds: ["cT", "a", "b", "c"] }, troopActor())).toBe(true);
  });
  it("another kind is not dragged in (a Strike stays)", () => {
    expect(troopImmune({ type: "npcStrike", slug: "x", targetId: "cT", affectedIds: ["cT"] }, troopActor())).toBe(false);
  });
});

describe("the reviewed families the filter names are the ones the builders emit (#3488)", () => {
  it("Brand of the Impenitent and Suspend Soul families are 'brand' and 'suspendSoul'", () => {
    expect(BRAND_FAMILY).toBe("brand");
    expect(SUSPEND_SOUL_FAMILY).toBe("suspendSoul");
    for (const family of [BRAND_FAMILY, SUSPEND_SOUL_FAMILY]) {
      expect(troopImmune({ type: "npcSelf", family, slug: "x", targetId: "cT", affectedIds: ["cT"] }, combat.combatants[0].actor), family).toBe(true);
    }
  });
});
