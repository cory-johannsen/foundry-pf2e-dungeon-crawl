// #4075: only the families whose executors already roll the DC 11 flat check (Strike, spell attack) are offered against a light-hidden opponent;
// movement, maneuvers, feats, NPC abilities, save spells and every other builder keep reading the observed list.
import { describe, it, expect } from "vitest";
import { buildCandidateList, buildStrikeCandidates } from "../scripts/agent-candidates.mjs";

const seen = { id: "o1", name: "Goblin", distanceSquares: 1, hasLineOfSight: true };
const hidden = { id: "h1", name: "Shade", distanceSquares: 1, hasLineOfSight: true, visibility: "hidden" };
const strike = { slug: "longsword", label: "Longsword", variantCount: 3, reachSquares: 1 };
const atkSpell = { id: "sp", slug: "ray", label: "Ray of Frost", entryId: "e", cost: 2, rangeSquares: 6 };
const base = { readyActions: [strike], readyAttackSpells: [atkSpell], turnState: { actionsRemaining: 3, mapIncrement: 0 }, gridDistanceFt: 5 };

describe("builders", () => {
  it("a strike against a hidden opponent says the flat check applies", () => {
    const [c] = buildStrikeCandidates({ readyActions: [strike], opponents: [hidden], mapIncrement: 0 });
    expect(c.targetId).toBe("h1");
    expect(c.summary).toMatch(/hidden.*DC 11/i);
  });
  it("a strike against an observed opponent is unchanged", () => {
    const [c] = buildStrikeCandidates({ readyActions: [strike], opponents: [seen], mapIncrement: 0 });
    expect(c.summary).toBe("Longsword vs Goblin (variant 0)");
  });
  it("#4108: a spell attack IS offered against a hidden opponent (every spell-attack executor rolls the DC 11 flat check since #4081/#4107), naming it", () => {
    const out = buildCandidateList({ ...base, opponents: [], hiddenOpponents: [hidden] });
    const c = out.find((x) => x.type === "castAttack");
    expect(c.targetId).toBe("h1");
    expect(c.summary).toMatch(/hidden.*DC 11/i);
  });
});

describe("buildCandidateList with hiddenOpponents", () => {
  const list = (extra) => buildCandidateList({ ...base, opponents: [], hiddenOpponents: [hidden], ...extra });
  it("offers Strike and the spell attack (#4108) against the hidden opponent, nothing else that needs a target", () => {
    const out = list();
    const types = out.map((c) => c.type).sort();
    expect(types).toEqual(["castAttack", "endTurn", "strike"]);
    expect(out.find((c) => c.type === "strike").targetId).toBe("h1");
  });
  it("offers no stride toward it (movement reads the observed list only)", () => {
    expect(list().some((c) => /stride|move/i.test(c.type))).toBe(false);
  });
  it("a far hidden opponent gets no approach stride and no retreat stride (movement reads the observed list only)", () => {
    const far = { ...hidden, distanceSquares: 6 };
    const out = buildCandidateList({ ...base, opponents: [], hiddenOpponents: [far], hasRangedOrReach: true });
    expect(out.filter((c) => c.type === "stride" && c.id.includes("h1"))).toEqual([]);
    const seenFar = buildCandidateList({ ...base, opponents: [{ ...seen, distanceSquares: 6 }], hasRangedOrReach: true });
    expect(seenFar.some((c) => c.type === "stride" && c.id.includes("o1"))).toBe(true); // control: an observed one is approached
  });
  it("a maneuver pick naming the hidden opponent is dropped (maneuvers read the observed list only)", () => {
    const vocab = [{ type: "trip", slug: "trip", targetId: "h1" }];
    const out = buildCandidateList({ ...base, opponents: [], hiddenOpponents: [hidden], maneuverVocabulary: vocab, maneuverPicks: [{ type: "trip", slug: "trip", targetId: "h1" }] });
    expect(out.some((c) => c.type === "maneuver")).toBe(false);
    const ctl = buildCandidateList({ ...base, opponents: [{ ...seen, id: "h1" }], maneuverVocabulary: vocab, maneuverPicks: [{ type: "trip", slug: "trip", targetId: "h1" }] });
    expect(ctl.some((c) => c.type === "maneuver")).toBe(true); // control
  });
  it("a save spell, a debuff spell and a multi-strike bundle are never offered against it", () => {
    const out = list({ readySpells: [{ id: "s1", slug: "fear", label: "Fear", entryId: "e", cost: 2, rangeSquares: 6 }], readyDebuffSpells: [{ id: "d1", slug: "slow", label: "Slow", entryId: "e", cost: 2, rangeSquares: 6, conditions: {} }] });
    expect(out.filter((c) => c.targetId === "h1").map((c) => c.type).sort()).toEqual(["cast", "castAttack", "castDebuff", "strike"]); // #4108: the attack spell from `base`; #4132: the single-target save and debuff spells now roll the flat check too; the multi-strike bundle stays absent
  });
  it("with an observed opponent too, both are offered a Strike and the observed one keeps its stride", () => {
    const out = buildCandidateList({ ...base, opponents: [seen], hiddenOpponents: [hidden] });
    expect(out.filter((c) => c.type === "strike").map((c) => c.targetId).sort()).toEqual(["h1", "o1"]);
  });
  it("without hiddenOpponents the list is exactly what it was", () => {
    const a = buildCandidateList({ ...base, opponents: [seen] });
    const b = buildCandidateList({ ...base, opponents: [seen], hiddenOpponents: [] });
    expect(b).toEqual(a);
  });
});
