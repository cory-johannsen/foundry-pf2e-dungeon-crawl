import { describe, it, expect, vi, beforeEach } from "vitest";
import { buildNpcProseVocabulary } from "../scripts/npc-prose-abilities.mjs";
import { descriptionHash } from "../scripts/npc-prose-table.mjs";
import { buildNpcSelfVocabulary } from "../scripts/agent-candidates.mjs";

// #1077: Dismiss entries and the form requirements in the prose vocabulary.
const HTML = "<p>Becomes dust.</p>";
const entry = {
  key: "dust|axiomite", name: "Crystalline Dust Form", source: "x", cost: 1, requirements: ["notInForm"], limitations: [], reviewer: "r",
  summary: "become dust", steps: [{ op: "assumeForm", slug: "dust-form", name: "Crystalline Dust Form", rules: [{ key: "BaseSpeed", selector: "fly", value: 40 }], dismissCost: 1 }],
  fixture: { name: "Crystalline Dust Form", cost: 1, descriptionHash: descriptionHash(HTML) },
};
const item = { id: "i1", name: "Crystalline Dust Form", system: { description: { value: HTML }, frequency: null } };

function setup(form) {
  const actor = {
    type: "npc", items: new Map([["fx1", {}]]), getFlag: (_ns, k) => (k === "form" ? form : undefined),
    unsetFlag: vi.fn(async () => {}), hasCondition: () => false,
  };
  const deps = { table: [entry], actorActionItems: () => [item], actionItemSlug: () => "crystalline-dust-form", isAbilityRecharged: () => true };
  return { combat: {}, combatant: { id: "c1", actor }, deps };
}
const record = (over = {}) => ({ slug: "dust-form", name: "Crystalline Dust Form", entryKey: entry.key, effectUuid: "Actor.a.Item.fx1", dismissCost: 1, restricts: [], ...over });

describe("prose vocabulary with forms (#1077)", () => {
  beforeEach(() => vi.spyOn(console, "warn").mockImplementation(() => {}));

  it("offers the form entry out of form and no Dismiss", () => {
    const s = setup(undefined);
    expect(buildNpcProseVocabulary(s.combat, s.combatant, 3, s.deps).map((e) => e.mode)).toEqual(["on"]);
  });

  it("in form: offers only Dismiss, at the recorded cost, with a deterministic summary", () => {
    const s = setup(record());
    const out = buildNpcProseVocabulary(s.combat, s.combatant, 3, s.deps);
    expect(out).toEqual([expect.objectContaining({ type: "npcSelf", family: "prose", mode: "dismiss", slug: "crystalline-dust-form:dismiss", cost: 1, summary: "dismiss Crystalline Dust Form: return to true form" })]);
    expect(buildNpcProseVocabulary(s.combat, s.combatant, 0, s.deps)).toEqual([]);
  });

  it("a free Dismiss (cost 0) is offered with no actions left", () => {
    const s = setup(record({ dismissCost: 0 }));
    expect(buildNpcProseVocabulary(s.combat, s.combatant, 0, s.deps).map((e) => e.cost)).toEqual([0]);
  });

  it("a form with no dismissCost, or another ability's form, gets no Dismiss", () => {
    expect(buildNpcProseVocabulary({}, setup(record({ dismissCost: null })).combatant, 3, setup(undefined).deps).map((e) => e.mode)).toEqual([]);
    expect(buildNpcProseVocabulary({}, setup(record({ entryKey: "other" })).combatant, 3, setup(undefined).deps).map((e) => e.mode)).toEqual([]);
  });

  it("a stale record (effect deleted) reads as out of form: no Dismiss, the form entry returns", () => {
    const s = setup(record({ effectUuid: "Actor.a.Item.gone" }));
    expect(buildNpcProseVocabulary(s.combat, s.combatant, 3, s.deps).map((e) => e.mode)).toEqual(["on"]);
  });

  it("the Dismiss entry survives the npcSelf vocabulary with its mode and key", () => {
    const s = setup(record());
    const npcSelfEntries = buildNpcProseVocabulary(s.combat, s.combatant, 3, s.deps);
    expect(buildNpcSelfVocabulary({ npcSelfEntries })[0]).toMatchObject({ mode: "dismiss", entryKey: entry.key });
  });
});
