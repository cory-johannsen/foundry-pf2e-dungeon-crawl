// #4075 (remainder): the single Elemental Blast was built for a light-hidden target (blastVocabulary, hiddenOpponents) but the vocabulary's pick was
// then dropped by buildFeatCandidates, whose target lookup read the OBSERVED opponents only: live (v0.134.669) the dark list held the Strikes, Weapon
// Infusion and End turn but no blast. The whole path is run here with the real builders: blastVocabulary -> buildFeatVocabulary -> buildCandidateList.
import { describe, it, expect } from "vitest";
import { blastVocabulary } from "../scripts/two-element-blast.mjs";
import { buildFeatVocabulary, buildFeatCandidates, buildCandidateList } from "../scripts/agent-candidates.mjs";
import { kineticist, liveConfig, foe, turn, fakeFactory } from "./helpers/elemental-blast-fixture.mjs";

const hiddenRow = foe({ id: "h1", name: "Shade", distanceSquares: 3, distanceFeet: 15 }); // the hiddenOpponentFacts featTargets shape
const summary = { id: "h1", name: "Shade", distanceSquares: 3, hasLineOfSight: true, visibility: "hidden" }; // the hiddenOpponentFacts summaries shape
const seenSummary = { id: "o1", name: "Goblin", distanceSquares: 3, hasLineOfSight: true };
const strike = { slug: "longsword", label: "Longsword", variantCount: 3, reachSquares: 1 };
const deps = { makeBlast: fakeFactory([liveConfig()]) };

const vocabFor = (opponents, hiddenOpponents) => {
  const v = blastVocabulary(kineticist(), opponents, turn(), 5, { ...deps, hiddenOpponents });
  return buildFeatVocabulary({ elementalBlastEntries: v.elementalBlastEntries, turnState: turn() });
};
const pickOf = (v) => ({ type: "feat", slug: v.slug, targetId: v.targetId, itemId: v.itemId, kind: v.kind, rationale: "r" });
const base = { readyActions: [strike], turnState: { actionsRemaining: 3, mapIncrement: 0 }, gridDistanceFt: 5 };

describe("the single blast against a light-hidden target, through the real builders", () => {
  it("the vocabulary names the hidden target", () => {
    const vocab = vocabFor([], [hiddenRow]);
    expect(vocab.length).toBeGreaterThan(0);
    expect(vocab.every((v) => v.targetId === "h1")).toBe(true);
  });
  it("a pick of it becomes a candidate marked hidden when the hidden list is passed", () => {
    const vocab = vocabFor([], [hiddenRow]);
    const out = buildCandidateList({ ...base, opponents: [], hiddenOpponents: [summary], featVocabulary: vocab, maneuverPicks: [pickOf(vocab[0])] });
    const blast = out.filter((c) => c.type === "feat" && c.kind === "elementalBlast");
    expect(blast.length).toBe(1);
    expect(blast[0].targetId).toBe("h1");
    expect(blast[0].summary).toMatch(/hidden.*DC 11/i);
  });
  it("with an observed target too, the observed blast is unmarked and the hidden one marked", () => {
    const seenRow = foe({ id: "o1", name: "Goblin", distanceSquares: 3, distanceFeet: 15 });
    const vocab = vocabFor([seenRow], [hiddenRow]);
    const out = buildCandidateList({ ...base, opponents: [seenSummary], hiddenOpponents: [summary], featVocabulary: vocab, maneuverPicks: vocab.map(pickOf) });
    const by = Object.fromEntries(out.filter((c) => c.kind === "elementalBlast").map((c) => [c.targetId, c.summary]));
    expect(by.o1).not.toMatch(/hidden/i);
    expect(by.h1).toMatch(/hidden.*DC 11/i);
  });
  it("no hidden list: the pick naming a hidden id is still dropped (unchanged), and so is every other feat kind naming it", () => {
    const vocab = vocabFor([], [hiddenRow]);
    expect(buildCandidateList({ ...base, opponents: [], featVocabulary: vocab, maneuverPicks: [pickOf(vocab[0])] }).some((c) => c.kind === "elementalBlast")).toBe(false);
    const other = [{ type: "feat", kind: "targetedAction", itemId: "t1", slug: "some-feat", name: "Some Feat", cost: 1, targetId: "h1", traits: [] }];
    const out = buildCandidateList({ ...base, opponents: [], hiddenOpponents: [summary], featVocabulary: other, maneuverPicks: [{ type: "feat", slug: "some-feat", targetId: "h1" }] });
    expect(out.some((c) => c.kind === "targetedAction")).toBe(false);
  });
  it("the pair blast naming a hidden id is dropped (its executor rolls no flat check)", () => {
    const pair = [{ type: "feat", kind: "twoElementBlast", itemId: "p1", slug: "two-element-blast-x", baseSlug: "two-element-blast", name: "Elemental Blast", cost: 2, targetId: "h1", traits: [], elements: ["fire", "water"], damageTypes: ["fire", "cold"], oddHigher: 0, melee: false, rangeFeet: 60 }];
    const out = buildFeatCandidates({ featVocabulary: pair, picks: [{ type: "feat", slug: "two-element-blast-x", targetId: "h1" }], opponents: [], hiddenOpponents: [summary] });
    expect(out).toEqual([]);
  });
});
