// #2168 / #2170 / #2494: the three kinetic vocabulary kinds (conflagration, freshProduce, elementalBlast) coexist in one feat vocabulary, and the
// form-state classifier knows each of them.
import { describe, it, expect } from "vitest";
import { buildFeatVocabulary } from "../scripts/agent-candidates.mjs";
import { FEAT_KIND_CLASS } from "../scripts/form-state.mjs";

describe("conflagration walk, fresh produce and elemental blast in one vocabulary", () => {
  it("offers all of them together, each with its own kind", () => {
    const vocab = buildFeatVocabulary({
      conflagrationEntries: [{ itemId: "w1", slug: "walk-through-the-conflagration-depart", baseSlug: "walk-through-the-conflagration", name: "Walk Through the Conflagration", cost: 2, traits: [], choice: "depart" }],
      freshProduceEntries: [{ itemId: "f1", slug: "fresh-produce", name: "Fresh Produce", cost: 1, recipientId: "ally", traits: [] }],
      eatProduceEntries: [{ itemId: "f1", slug: "eat-produce", name: "Eat Produce", cost: 1, traits: [] }],
      elementalBlastEntries: [{ itemId: "b1", slug: "elemental-blast-fire-fire-ranged-1", baseSlug: "elemental-blast", name: "Elemental Blast", cost: 1, targetId: "foe", traits: [], element: "fire", damageType: "fire", melee: false, rangeFeet: 60 }],
      turnState: { actionsRemaining: 3 },
    });
    expect(vocab.map((v) => v.kind).sort()).toEqual(["conflagration", "eatProduce", "elementalBlast", "freshProduce"]);
    for (const kind of ["conflagration", "eatProduce", "elementalBlast", "freshProduce"]) expect(FEAT_KIND_CLASS[kind], kind).toBeDefined();
  });
});
