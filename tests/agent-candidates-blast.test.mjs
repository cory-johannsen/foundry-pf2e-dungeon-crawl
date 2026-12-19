// #2494: buildFeatVocabulary / buildFeatCandidates carry the elementalBlast kind (one pick per variant, per target).
import { describe, it, expect } from "vitest";
import { buildFeatVocabulary, buildFeatCandidates } from "../scripts/agent-candidates.mjs";
import { FEAT_KIND_CLASS } from "../scripts/form-state.mjs";
import { turn } from "./helpers/elemental-blast-fixture.mjs";

const entry = (over = {}) => ({
  itemId: "eb1", slug: "elemental-blast-fire-fire-ranged-1", baseSlug: "elemental-blast", name: "Elemental Blast", cost: 1, targetId: "foe", traits: [],
  element: "fire", damageType: "fire", melee: false, rangeFeet: 60, preferred: true, effectSummary: "fire, ranged, d6, 1 action", ...over,
});

describe("elementalBlast in the feat vocabulary", () => {
  it("yields kind elementalBlast with the entry's fields", () => {
    const [v] = buildFeatVocabulary({ elementalBlastEntries: [entry()], turnState: turn() });
    expect(v).toMatchObject({ type: "feat", kind: "elementalBlast", itemId: "eb1", slug: "elemental-blast-fire-fire-ranged-1", targetId: "foe", cost: 1, element: "fire", damageType: "fire", melee: false, rangeFeet: 60, preferred: true });
  });
  it("drops an entry whose traits are blocked this turn", () => {
    expect(buildFeatVocabulary({ elementalBlastEntries: [entry({ traits: ["flourish"] })], turnState: { ...turn(), flourishUsed: true } })).toEqual([]);
    expect(buildFeatVocabulary({ elementalBlastEntries: [entry({ traits: ["flourish"] })], turnState: turn() }).length).toBe(1);
  });
  it("a pick matches its own variant only, and the candidates carry the blast fields and are distinct per variant and target", () => {
    const entries = [entry(), entry({ slug: "elemental-blast-fire-fire-ranged-2", cost: 2, preferred: false }), entry({ targetId: "foe2" })];
    const vocab = buildFeatVocabulary({ elementalBlastEntries: entries, turnState: turn() });
    const opponents = [{ id: "foe", name: "Foe" }, { id: "foe2", name: "Foe 2" }];
    const picks = [
      { type: "feat", slug: "elemental-blast-fire-fire-ranged-2", targetId: "foe", rationale: "r" },
      { type: "feat", slug: "elemental-blast-fire-fire-ranged-1", targetId: "foe2", rationale: "r" },
      { type: "feat", slug: "elemental-blast-fire-fire-ranged-1", targetId: "foe", rationale: "r" },
    ];
    const out = buildFeatCandidates({ featVocabulary: vocab, picks, opponents });
    expect(out.map((c) => [c.cost, c.targetId])).toEqual([[2, "foe"], [1, "foe2"], [1, "foe"]]);
    expect(new Set(out.map((c) => c.id)).size).toBe(3);
    expect(out[0]).toMatchObject({ kind: "elementalBlast", slug: "elemental-blast", element: "fire", damageType: "fire", melee: false, rangeFeet: 60, itemId: "eb1" });
    expect(out[0].summary).toMatch(/Elemental Blast/);
  });
  it("a pick whose enemy is gone is dropped", () => {
    const vocab = buildFeatVocabulary({ elementalBlastEntries: [entry()], turnState: turn() });
    expect(buildFeatCandidates({ featVocabulary: vocab, picks: [{ type: "feat", slug: "elemental-blast-fire-fire-ranged-1", targetId: "foe" }], opponents: [] })).toEqual([]);
  });
  it("the kind is classified for #1554 (form-state)", () => {
    expect(FEAT_KIND_CLASS.elementalBlast).toBe("other");
  });
});
