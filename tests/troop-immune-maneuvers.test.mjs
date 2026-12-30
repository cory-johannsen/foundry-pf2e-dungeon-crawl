import { describe, it, expect } from "vitest";
import { buildManeuverVocabulary } from "../scripts/agent-candidates.mjs";
import { troopImmune, dropTroopImmune } from "../scripts/troop-segments.mjs";
import { TROOP_EFFECT_VERDICTS } from "../scripts/troop-effect-verdicts.mjs";

// #4276: Troop Defenses (pf2e glossary PF2E.NPC.Abilities.Glossary.TroopDefenses): "Troops are typically immune to non-damaging effects that target a single
// creature, such as a Charm spell or the Demoralize action." Disarm, Trip, Grapple and Shove each target one creature and deal no damage, so a troop target gets
// none of them (the AI no longer tries Trip/Grapple/Shove on a troop: a behaviour change, was "the GM's call", #2231). Live shape: troop actor with the troop trait and
// HP thresholds (flags.pf2e.troop on a live actor), candidates `{ type: "maneuver", slug, targetId }` from buildManeuverVocabulary.
const troopActor = (id = "ant") => ({ id, type: "npc", system: { traits: { value: ["troop"] }, attributes: { hp: { value: 120, max: 120, thresholds: [{ hp: 120, segments: 4 }, { hp: 80, segments: 3 }, { hp: 40, segments: 2 }] } } } });
const plainActor = (id = "pc") => ({ id, type: "character", system: { traits: { value: ["human"] }, attributes: { hp: { value: 30, max: 30 } } } });
const SLUGS = ["disarm", "trip", "grapple", "shove", "demoralize"];

describe("troopImmune: every maneuver", () => {
  for (const slug of SLUGS) {
    it(`${slug} against a troop is immune, against a non-troop is not`, () => {
      expect(troopImmune({ type: "maneuver", slug, targetId: "cT" }, troopActor())).toBe(true);
      expect(troopImmune({ type: "maneuver", slug, targetId: "cP" }, plainActor())).toBe(false);
    });
  }
  it("a Strike, a damaging spell and an area candidate are still not immune", () => {
    for (const c of [{ type: "strike", targetId: "cT" }, { type: "cast", targetId: "cT" }, { type: "castArea", affectedIds: ["cT"] }]) expect(troopImmune(c, troopActor()), c.type).toBe(false);
  });
});

describe("the real maneuver vocabulary, troop attacker against a troop and a character", () => {
  const maneuver = (skill) => ({ eligible: true, reachSquares: 3, skill, sizeCapSteps: 1 });
  const attacker = { maneuvers: { disarm: maneuver("athletics"), trip: maneuver("athletics"), grapple: maneuver("athletics"), shove: maneuver("athletics"), demoralize: maneuver("intimidation") } };
  const opponents = [
    { id: "cT", distanceSquares: 1, hasLineOfSight: true, holdsItem: true, sizeOk: { disarm: true, trip: true, grapple: true, shove: true } }, // holds an item: the filter is not what drops Disarm
    { id: "cP", distanceSquares: 1, hasLineOfSight: true, holdsItem: true, sizeOk: { disarm: true, trip: true, grapple: true, shove: true } },
  ];
  const combat = { combatants: new Set([{ id: "cT", actor: troopActor() }, { id: "cP", actor: plainActor() }, { id: "me", actor: troopActor("me") }]) };
  const list = [...buildManeuverVocabulary({ attacker, opponents }), { type: "strike", targetId: "cT" }, { type: "endTurn" }];
  it("the builder offers all five against both before the drop", () => {
    expect(list.filter((c) => c.type === "maneuver" && c.targetId === "cT").map((c) => c.slug).sort()).toEqual([...SLUGS].sort());
    expect(list.filter((c) => c.type === "maneuver" && c.targetId === "cP")).toHaveLength(5);
  });
  it("after the drop the troop gets no maneuver but keeps its Strike; the character keeps all five", () => {
    const out = dropTroopImmune(list, combat);
    expect(out.filter((c) => c.type === "maneuver" && c.targetId === "cT")).toEqual([]);
    expect(out.filter((c) => c.type === "maneuver" && c.targetId === "cP").map((c) => c.slug).sort()).toEqual([...SLUGS].sort());
    expect(out.some((c) => c.type === "strike" && c.targetId === "cT")).toBe(true);
    expect(out.at(-1).type).toBe("endTurn");
  });
});

describe("the Disarm (Success) verdict row", () => {
  const row = TROOP_EFFECT_VERDICTS.find((v) => v.family === "applyBaseManeuverOutcome (Disarm effect)");
  it("stays a wire row and its reason records the Troop Defenses immunity", () => {
    expect(row.verdict).toBe("wire");
    expect(row.reason).toContain("Troop Defenses");
    expect(row.reason).toContain("#4276");
  });
});
