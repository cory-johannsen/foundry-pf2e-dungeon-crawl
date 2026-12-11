import { describe, it, expect } from "vitest";
import { readFileSync, readdirSync } from "node:fs";
import { TYPE_RANK, buildNpcSummonVocabulary, buildNpcSummonCandidates } from "../scripts/npc-summon-vocabulary.mjs";
import { CANDIDATE_TYPE_CLASS } from "../scripts/form-state.mjs";

// #2044: the swallowed creature's "Escape the swallower" pick was silently dropped because
// escapeSwallow was missing from TYPE_RANK. Every escape type a summon-vocabulary entry can
// carry must be ranked, given its own candidate id, and classified for the #1554 form rules.

const entry = { type: "escapeSwallow", slug: "escape-the-swallower", name: "Escape the swallower", cost: 1, dc: 27, summary: "Escape from inside the swallower (Athletics or Acrobatics vs DC 27)", itemId: null, descriptorKey: "escapeSwallow" };

describe("escapeSwallow through the summon vocabulary (#2044)", () => {
  it("is ranked, kept in the vocabulary, and a model pick of it yields one candidate with its own id", () => {
    expect(TYPE_RANK.escapeSwallow).toBeTypeOf("number");
    const vocabulary = buildNpcSummonVocabulary({ npcSummonEntries: [entry] });
    expect(vocabulary).toHaveLength(1);
    const candidates = buildNpcSummonCandidates({
      npcSummonVocabulary: vocabulary,
      picks: [{ type: "escapeSwallow", slug: "escape-the-swallower", rationale: "get out" }],
    });
    expect(candidates).toHaveLength(1);
    expect(candidates[0]).toMatchObject({ id: "escapeSwallow", type: "escapeSwallow", cost: 1, dc: 27, targetId: null });
    expect(candidates[0].summary).toMatch(/Escape the swallower.*— get out/);
  });
  it("a pick with the wrong slug yields nothing", () => {
    const vocabulary = buildNpcSummonVocabulary({ npcSummonEntries: [entry] });
    expect(buildNpcSummonCandidates({ npcSummonVocabulary: vocabulary, picks: [{ type: "escapeSwallow", slug: "other" }] })).toEqual([]);
  });
});

describe("every escape type a vocabulary entry can carry is registered (#2044)", () => {
  const sources = readdirSync(new URL("../scripts/", import.meta.url))
    .filter((f) => f.endsWith(".mjs"))
    .map((f) => readFileSync(new URL(`../scripts/${f}`, import.meta.url), "utf8"));
  const offered = new Set();
  for (const src of sources) for (const m of src.matchAll(/type:\s*["'](escape[A-Za-z]+)["']/g)) offered.add(m[1]);

  it("finds the known escape types (the scan itself works)", () => {
    for (const t of ["escapeMist", "escapeRune", "escapeWeb", "escapeSwallow"]) expect(offered.has(t), t).toBe(true);
  });
  it("each is in TYPE_RANK, builds an id of its own, and is classified for form restrictions", () => {
    for (const type of offered) {
      expect(type in TYPE_RANK, `${type} is in TYPE_RANK`).toBe(true);
      expect(type in CANDIDATE_TYPE_CLASS, `${type} is in CANDIDATE_TYPE_CLASS`).toBe(true);
      const e = { type, slug: "s", name: "n", cost: 1, summary: "x", itemId: null };
      const [c] = buildNpcSummonCandidates({ npcSummonVocabulary: [e], picks: [{ type, slug: "s" }] });
      expect(c, `${type} yields a candidate`).toBeTruthy();
      expect(c.id.startsWith("dismissSummon"), `${type} does not fall through to the dismissSummon id`).toBe(false);
    }
  });
});
