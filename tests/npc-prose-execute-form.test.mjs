import { describe, it, expect, vi, beforeEach } from "vitest";
import { executeNpcProseCandidate, buildFormEffectData, onFormEffectDeleted, endForms } from "../scripts/npc-prose-execute.mjs";
import { buildNpcProseVocabulary } from "../scripts/npc-prose-abilities.mjs";
import { descriptionHash } from "../scripts/npc-prose-table.mjs";
import { currentForm } from "../scripts/form-state.mjs";

// #1077: transformation execution with mocked Foundry deps.
const RUSHED_HTML = "<p>The dragon reshapes into a humanoid.</p>";
const REVERT_HTML = "<p>The ugothol resumes its true form.</p>";
const DUST_HTML = "<p>The axiomite becomes dust.</p>";

const fixture = (name, cost, html) => ({ name, cost, descriptionHash: descriptionHash(html) });
const rushed = {
  key: "rushed|dragon", name: "Rushed Transformation", source: "x", cost: 3, requirements: ["notInForm"], limitations: [], reviewer: "r",
  summary: "Rushed Transformation: assume a humanoid form for 1 minute",
  steps: [{ op: "assumeForm", slug: "humanoid-form-rushed", name: "Humanoid Form (rushed)", base: { pack: "pf2e.spell-effects", name: "Spell Effect: Humanoid Form" }, removeRules: [{ key: "FlatModifier", selector: "deception", slug: "humanoid-form-status-bonus" }], selections: { humanoidForm: "medium" }, durationSeconds: 60, dismissCost: 1, scraps: true }],
  fixture: fixture("Rushed Transformation", 3, RUSHED_HTML),
};
const revert = {
  key: "revert|ugothol", name: "Revert Form", source: "x", cost: 0, requirements: ["inForm"], limitations: [], reviewer: "r",
  summary: "Revert Form: resume true form, +2 status until next turn",
  steps: [{ op: "leaveForm" }, { op: "grantLinkedEffect", uuid: "Compendium.pf2e.bestiary-effects.Item.Effect: Revert Form" }],
  fixture: fixture("Revert Form", 0, REVERT_HTML),
};
const dust = {
  key: "dust|axiomite", name: "Crystalline Dust Form", source: "x", cost: 1, requirements: ["notInForm"], limitations: [], reviewer: "r",
  summary: "dust",
  steps: [{ op: "assumeForm", slug: "dust-form", name: "Crystalline Dust Form", rules: [{ key: "BaseSpeed", selector: "fly", value: 40 }, { key: "CreatureSize", value: "tiny" }], dismissCost: 1, restricts: ["melee-attack", "ranged-attack"] }],
  fixture: fixture("Crystalline Dust Form", 1, DUST_HTML),
};

const BASE_SOURCE = {
  img: "humanoid.webp",
  system: {
    description: { value: "<p>Humanoid</p>" },
    rules: [
      { key: "ChoiceSet", flag: "humanoidForm", choices: [{ value: "small" }, { value: "medium" }] },
      { key: "CreatureSize", value: "{item|flags.system.rulesSelections.humanoidForm}" },
      { key: "FlatModifier", selector: "deception", slug: "humanoid-form-status-bonus", type: "status", value: 4 },
      { key: "FlatModifier", selector: "deception", slug: "humanoid-form-proficiency-bonus", type: "proficiency", value: 2 },
    ],
  },
};

function setup({ entries, items }) {
  const store = {};
  const effects = new Map();
  let counter = 0;
  const actor = {
    name: "Dragon", type: "npc", uuid: "Actor.d1", items: effects,
    getFlag: (_ns, k) => store[k],
    setFlag: vi.fn(async (_ns, k, v) => { store[k] = v; }),
    unsetFlag: vi.fn(async (_ns, k) => { delete store[k]; }),
    deleteEmbeddedDocuments: vi.fn(async (_t, ids) => { for (const id of ids) effects.delete(id); }),
    hasCondition: () => false,
  };
  const combatant = { id: "cb1", actor, token: { id: "tk1" } };
  const combat = { round: 1, turn: 0, combatants: [combatant] };
  const createTimedEffectFromRules = vi.fn(async (_c, _i, _t, rules, seconds, opts) => {
    counter += 1;
    const doc = { id: `fx${counter}`, uuid: `Actor.d1.Item.fx${counter}`, type: "effect", parent: actor, rules, seconds, opts };
    effects.set(doc.id, doc);
    return doc;
  });
  const announce = vi.fn(async () => {});
  const deps = {
    table: entries,
    actorActionItems: () => items,
    actionItemSlug: (i) => i.name.toLowerCase().replace(/[^a-z0-9]+/g, "-"),
    isAbilityRecharged: () => true,
    createTimedEffectFromRules,
    loadFormBase: vi.fn(async () => BASE_SOURCE),
    createLinkedEffect: vi.fn(async () => true),
    announce,
    record: vi.fn(),
  };
  return { actor, combatant, combat, deps, store, effects, createTimedEffectFromRules, announce };
}
const mkItem = (id, name, html, frequency = null) => ({ id, name, system: { description: { value: html }, frequency }, toMessage: vi.fn(), update: vi.fn() });

describe("buildFormEffectData (#1077)", () => {
  it("strips only the named rule and bakes in the pre-selected choice", () => {
    const data = buildFormEffectData(BASE_SOURCE, rushed.steps[0]);
    expect(data.rules.map((r) => r.slug ?? r.key)).toEqual(["ChoiceSet", "CreatureSize", "humanoid-form-proficiency-bonus"]);
    expect(data.rules[0].selection).toBe("medium");
    expect(data.flags.pf2e.rulesSelections).toEqual({ humanoidForm: "medium" });
    expect(BASE_SOURCE.system.rules).toHaveLength(4);
  });

  it("throws when a stripped rule is missing (the base effect changed)", () => {
    expect(() => buildFormEffectData({ system: { rules: [] } }, rushed.steps[0])).toThrow(/no FlatModifier/);
  });
});

describe("prose form execution (#1077)", () => {
  beforeEach(() => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    vi.spyOn(console, "warn").mockImplementation(() => {});
  });

  it("Rushed Transformation creates the cloned effect for 60 s, records the form and spends frequency", async () => {
    const item = mkItem("i1", "Rushed Transformation", RUSHED_HTML, { value: 1, max: 1 });
    const s = setup({ entries: [rushed], items: [item] });
    const out = await executeNpcProseCandidate(s.combat, s.combatant, { itemId: "i1", entryKey: rushed.key, mode: "on" }, s.deps);
    expect(out).toMatchObject({ performed: true, tone: "success" });
    const call = s.createTimedEffectFromRules.mock.calls[0];
    expect(call[3].some((r) => r.slug === "humanoid-form-status-bonus")).toBe(false);
    expect(call[4]).toBe(60);
    expect(call[5].flags["pf2e-dungeon-crawl"]).toMatchObject({ agentSelfEffect: true });
    expect(currentForm(s.actor)).toMatchObject({ slug: "humanoid-form-rushed", entryKey: rushed.key, dismissCost: 1, scraps: true });
    expect(item.update).toHaveBeenCalledWith({ "system.frequency.value": 0 });
  });

  it("an effect that fails to create leaves no record and the action unspent", async () => {
    const item = mkItem("i1", "Rushed Transformation", RUSHED_HTML, { value: 1, max: 1 });
    const s = setup({ entries: [rushed], items: [item] });
    s.createTimedEffectFromRules.mockRejectedValueOnce(new Error("boom"));
    const out = await executeNpcProseCandidate(s.combat, s.combatant, { itemId: "i1", entryKey: rushed.key, mode: "on" }, s.deps);
    expect(out).toEqual({ performed: false });
    expect(s.store.form).toBeUndefined();
    expect(item.update).not.toHaveBeenCalled();
  });

  it("a missing base item leaves the action unspent too", async () => {
    const item = mkItem("i1", "Rushed Transformation", RUSHED_HTML);
    const s = setup({ entries: [rushed], items: [item] });
    s.deps.loadFormBase.mockResolvedValueOnce(null);
    expect(await executeNpcProseCandidate(s.combat, s.combatant, { itemId: "i1", entryKey: rushed.key, mode: "on" }, s.deps)).toEqual({ performed: false });
    expect(s.store.form).toBeUndefined();
  });

  it("Dismiss is offered only while in the form, at the form's cost; executing it clears the record and posts scraps once", async () => {
    const item = mkItem("i1", "Rushed Transformation", RUSHED_HTML, { value: 1, max: 1 });
    const s = setup({ entries: [rushed], items: [item] });
    const before = buildNpcProseVocabulary(s.combat, s.combatant, 3, s.deps);
    expect(before.map((e) => e.mode)).toEqual(["on"]);
    await executeNpcProseCandidate(s.combat, s.combatant, { itemId: "i1", entryKey: rushed.key, mode: "on" }, s.deps);
    item.system.frequency = { value: 0, max: 1 };
    const during = buildNpcProseVocabulary(s.combat, s.combatant, 1, s.deps);
    expect(during).toHaveLength(1);
    expect(during[0]).toMatchObject({ mode: "dismiss", cost: 1, slug: "rushed-transformation:dismiss", entryKey: rushed.key });
    expect(buildNpcProseVocabulary(s.combat, s.combatant, 0, s.deps)).toEqual([]);
    const out = await executeNpcProseCandidate(s.combat, s.combatant, { itemId: "i1", entryKey: rushed.key, mode: "dismiss" }, s.deps);
    expect(out).toMatchObject({ performed: true, text: "Rushed Transformation: returns to its true form" });
    expect(currentForm(s.actor)).toBeNull();
    expect(s.effects.size).toBe(0);
    expect(s.announce).toHaveBeenCalledTimes(1);
    expect(s.announce.mock.calls[0][0]).toMatch(/scraps of magically conjured flesh/);
    expect(item.update).toHaveBeenCalledTimes(1);
    expect(await executeNpcProseCandidate(s.combat, s.combatant, { itemId: "i1", entryKey: rushed.key, mode: "dismiss" }, s.deps)).toEqual({ performed: false });
  });

  it("expiry (the effect item deleted) clears the record and posts scraps exactly once, even alongside combat end", async () => {
    const item = mkItem("i1", "Rushed Transformation", RUSHED_HTML);
    const s = setup({ entries: [rushed], items: [item] });
    await executeNpcProseCandidate(s.combat, s.combatant, { itemId: "i1", entryKey: rushed.key, mode: "on" }, s.deps);
    const effect = s.effects.get("fx1");
    s.effects.delete("fx1"); // the system expires the effect
    await Promise.all([onFormEffectDeleted(effect, s.deps), endForms(s.combat, s.deps)]);
    expect(s.store.form).toBeUndefined();
    expect(s.announce).toHaveBeenCalledTimes(1);
    await onFormEffectDeleted(effect, s.deps);
    expect(s.announce).toHaveBeenCalledTimes(1);
  });

  it("combat end removes the form effect and clears the record", async () => {
    const item = mkItem("i1", "Crystalline Dust Form", DUST_HTML);
    const s = setup({ entries: [dust], items: [item] });
    await executeNpcProseCandidate(s.combat, s.combatant, { itemId: "i1", entryKey: dust.key, mode: "on" }, s.deps);
    expect(s.effects.size).toBe(1);
    await endForms(s.combat, s.deps);
    expect(s.effects.size).toBe(0);
    expect(s.store.form).toBeUndefined();
    expect(s.announce).not.toHaveBeenCalled(); // dust form leaves no scraps
  });

  it("Revert Form is not offered (or run) out of form; in form it ends the form and creates the linked effect", async () => {
    const revertItem = mkItem("r1", "Revert Form", REVERT_HTML);
    const dustItem = mkItem("d1", "Crystalline Dust Form", DUST_HTML);
    const s = setup({ entries: [revert, dust], items: [revertItem, dustItem] });
    const out = buildNpcProseVocabulary(s.combat, s.combatant, 3, s.deps);
    expect(out.map((e) => e.entryKey)).toEqual([dust.key]);
    expect(await executeNpcProseCandidate(s.combat, s.combatant, { itemId: "r1", entryKey: revert.key, mode: "on" }, s.deps)).toEqual({ performed: false });
    await executeNpcProseCandidate(s.combat, s.combatant, { itemId: "d1", entryKey: dust.key, mode: "on" }, s.deps);
    const inForm = buildNpcProseVocabulary(s.combat, s.combatant, 3, s.deps);
    expect(inForm.map((e) => `${e.entryKey}:${e.mode}`).sort()).toEqual([`${dust.key}:dismiss`, `${revert.key}:on`].sort());
    expect(inForm.find((e) => e.entryKey === revert.key).cost).toBe(0);
    const done = await executeNpcProseCandidate(s.combat, s.combatant, { itemId: "r1", entryKey: revert.key, mode: "on" }, s.deps);
    expect(done.performed).toBe(true);
    expect(currentForm(s.actor)).toBeNull();
    expect(s.deps.createLinkedEffect).toHaveBeenCalledWith(s.combatant, revertItem, "Compendium.pf2e.bestiary-effects.Item.Effect: Revert Form");
  });

  it("assuming a second form removes the first effect and never stacks two", async () => {
    const dustItem = mkItem("d1", "Crystalline Dust Form", DUST_HTML);
    const rushedItem = mkItem("i1", "Rushed Transformation", RUSHED_HTML);
    const noGuard = { ...dust, requirements: [] };
    const s = setup({ entries: [noGuard, { ...rushed, requirements: [] }], items: [dustItem, rushedItem] });
    await executeNpcProseCandidate(s.combat, s.combatant, { itemId: "d1", entryKey: dust.key, mode: "on" }, s.deps);
    await executeNpcProseCandidate(s.combat, s.combatant, { itemId: "i1", entryKey: rushed.key, mode: "on" }, s.deps);
    expect([...s.effects.keys()]).toEqual(["fx2"]);
    expect(currentForm(s.actor)).toMatchObject({ slug: "humanoid-form-rushed" });
  });

  it("a changed description disables the entry (not offered, not executed)", () => {
    const item = mkItem("i1", "Rushed Transformation", "<p>Reworded.</p>");
    const s = setup({ entries: [rushed], items: [item] });
    expect(buildNpcProseVocabulary(s.combat, s.combatant, 3, s.deps)).toEqual([]);
  });
});
