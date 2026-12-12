import { describe, it, expect, vi, beforeEach } from "vitest";
import { executeNpcProseCandidate, onFormConditionCreated, endForms } from "../scripts/npc-prose-execute.mjs";
import { buildNpcProseVocabulary } from "../scripts/npc-prose-abilities.mjs";
import { descriptionHash } from "../scripts/npc-prose-table.mjs";
import { currentForm } from "../scripts/form-state.mjs";
import { buildNpcSelfVocabulary, buildNpcSelfCandidates } from "../scripts/agent-candidates.mjs";

// #1931: forms lists (one candidate per form), speed deltas, replacesStrikes on the record,
// the heal/endEffect ops and ending a form on Unconscious. Entries below are SYNTHETIC.

const HTML = "<p>Change shape.</p>";
const strike = { key: "Strike", slug: "fangs", label: "PF2E.BattleForm.Attack.Fangs", attackModifier: 7, damage: { base: { damageType: "piercing", dice: 1, die: "d4", modifier: -1 } } };
const shape = {
  key: "change-shape|synthetic", name: "Change Shape", source: "x", cost: 1, requirements: [], limitations: [], reviewer: "r", summary: "Change Shape: take a form",
  steps: [{
    op: "assumeForm", dismissCost: 1,
    forms: [
      { slug: "bat", name: "Bat Form", rules: [{ key: "CreatureSize", value: "tiny" }, strike], speeds: { land: 15, fly: 30 }, replacesStrikes: "all" },
      { slug: "toad", name: "Toad Form", speeds: { land: 5 }, replacesStrikes: ["claw"] },
      { slug: "goblin", name: "Goblin Form", speeds: { land: 20 }, when: { flag: "goblinoid", equals: "goblin" } },
      { slug: "wolf", name: "Wolf Form", base: { pack: "pf2e.bestiary-effects", name: "Effect: Wolf Shape" } },
    ],
  }],
  fixture: { name: "Change Shape", cost: 1, descriptionHash: descriptionHash(HTML) },
};
const fold = {
  key: "fold|synthetic", name: "Fold Form", source: "x", cost: 1, requirements: [], limitations: [], reviewer: "r", summary: "fold",
  steps: [{ op: "assumeForm", dismissCost: 1, forms: [{ slug: "bear", name: "Fold Form: Bear", base: { pack: "pf2e.bestiary-effects", name: "Effect: Fold Form" }, selections: { "fold-form": "bear" }, replacesStrikes: "all", endsOnUnconscious: true }] }],
  fixture: { name: "Fold Form", cost: 1, descriptionHash: descriptionHash("<p>Fold</p>") },
};
const metabolize = {
  key: "metabolize|synthetic", name: "Metabolize Mutagen", source: "x", cost: 1, requirements: ["hasEffect:effect-active-mutagen"], limitations: [], reviewer: "r", summary: "metabolize",
  steps: [{ op: "heal", target: "self", formula: "2d6" }, { op: "endEffect", target: "self", slug: "effect-active-mutagen" }],
  fixture: { name: "Metabolize Mutagen", cost: 1, descriptionHash: descriptionHash("<p>Metabolize</p>") },
};
const BASE_SOURCE = { img: "x.webp", system: { description: { value: "<p>d</p>" }, rules: [{ key: "BaseSpeed", selector: "land", value: 40 }, { key: "ChoiceSet", flag: "fold-form", choices: [{ value: "bear" }] }] } };

const mkItem = (id, name, html) => ({ id, name, system: { description: { value: html }, frequency: null }, toMessage: vi.fn(), update: vi.fn() });

function setup({ entries, items, speeds = { value: 15, otherSpeeds: [{ type: "fly", value: 35 }] }, flags = {}, hp = { value: 10, max: 30 } }) {
  const store = { ...flags };
  const effects = new Map();
  let counter = 0;
  const actor = {
    name: "Quasit", type: "npc", uuid: "Actor.q1", items: effects,
    system: { attributes: { speed: speeds, hp } },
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
    const doc = { id: `fx${counter}`, uuid: `Actor.q1.Item.fx${counter}`, type: "effect", slug: `fx${counter}`, parent: actor, rules, seconds, opts };
    effects.set(doc.id, doc);
    return doc;
  });
  const deps = {
    table: entries,
    actorActionItems: () => items,
    actionItemSlug: (i) => i.name.toLowerCase().replace(/[^a-z0-9]+/g, "-"),
    isAbilityRecharged: () => true,
    createTimedEffectFromRules,
    loadFormBase: vi.fn(async () => BASE_SOURCE),
    createLinkedEffect: vi.fn(async () => true),
    announce: vi.fn(async () => {}),
    record: vi.fn(),
    rollTotal: vi.fn(async () => 7),
    healActor: vi.fn(async () => {}),
  };
  return { actor, combatant, combat, deps, store, effects, createTimedEffectFromRules };
}
const run = (s, entry, extra = {}) => executeNpcProseCandidate(s.combat, s.combatant, { itemId: "i1", entryKey: entry.key, mode: "on", ...extra }, s.deps);
const rulesOf = (s, n = 0) => s.createTimedEffectFromRules.mock.calls[n][3];

describe("forms vocabulary (#1931)", () => {
  it("offers one candidate per form, hides a form whose `when` flag is unset, shows it when set", () => {
    const item = mkItem("i1", "Change Shape", HTML);
    const s = setup({ entries: [shape], items: [item] });
    const out = buildNpcProseVocabulary(s.combat, s.combatant, 3, s.deps);
    expect(out.map((e) => e.slug)).toEqual(["change-shape:on:bat", "change-shape:on:toad", "change-shape:on:wolf"]);
    expect(out.every((e) => e.family === "prose" && e.mode === "on" && e.entryKey === shape.key)).toBe(true);
    expect(out.map((e) => e.formSlug)).toEqual(["bat", "toad", "wolf"]);
    const withFlag = setup({ entries: [shape], items: [item], flags: { goblinoid: "goblin" } });
    expect(buildNpcProseVocabulary(withFlag.combat, withFlag.combatant, 3, withFlag.deps).map((e) => e.formSlug)).toEqual(["bat", "toad", "goblin", "wolf"]);
  });

  it("while in a form, that form is not offered again but a Dismiss is", async () => {
    const item = mkItem("i1", "Change Shape", HTML);
    const s = setup({ entries: [shape], items: [item] });
    await run(s, shape, { formSlug: "bat" });
    const out = buildNpcProseVocabulary(s.combat, s.combatant, 3, s.deps);
    expect(out.map((e) => e.slug)).toEqual(["change-shape:dismiss", "change-shape:on:toad", "change-shape:on:wolf"]);
  });
});

describe("formSlug reaches the executed candidate (#1931)", () => {
  it("the self vocabulary keeps formSlug and each form's pick becomes its own candidate", () => {
    const item = mkItem("i1", "Change Shape", HTML);
    const s = setup({ entries: [shape], items: [item] });
    const entries = buildNpcProseVocabulary(s.combat, s.combatant, 3, s.deps);
    const vocab = buildNpcSelfVocabulary({ npcSelfEntries: entries });
    expect(vocab.map((v) => v.formSlug).sort()).toEqual(["bat", "toad", "wolf"]);
    const picks = buildNpcSelfCandidates({ npcSelfVocabulary: vocab, picks: [{ type: "npcSelf", slug: "change-shape:on:toad" }] });
    expect(picks).toHaveLength(1);
    expect(picks[0]).toMatchObject({ family: "prose", entryKey: shape.key, mode: "on", formSlug: "toad" });
    const both = buildNpcSelfCandidates({ npcSelfVocabulary: vocab, picks: [{ type: "npcSelf", slug: "change-shape:on:toad" }, { type: "npcSelf", slug: "change-shape:on:wolf" }] });
    expect(both.map((c) => c.formSlug)).toEqual(["toad", "wolf"]);
  });
});

describe("assuming a form with Strikes and Speeds (#1931)", () => {
  beforeEach(() => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    vi.spyOn(console, "warn").mockImplementation(() => {});
  });

  it("Bat: size and Strike rules plus only the fly Speed delta; the record names replacesStrikes and the form", async () => {
    const item = mkItem("i1", "Change Shape", HTML);
    const s = setup({ entries: [shape], items: [item] });
    expect(await run(s, shape, { formSlug: "bat" })).toMatchObject({ performed: true });
    expect(rulesOf(s)).toEqual([
      { key: "CreatureSize", value: "tiny" }, strike,
      { key: "FlatModifier", selector: "fly-speed", type: "untyped", value: -5 },
    ]);
    expect(currentForm(s.actor)).toMatchObject({ slug: "bat", formSlug: "bat", name: "Bat Form", replacesStrikes: "all", dismissCost: 1 });
    expect(s.createTimedEffectFromRules.mock.calls[0][5].name).toBe("Bat Form");
  });

  it("Toad: Speed 5 and no fly (a Toad must not keep fly 35), a named replacesStrikes list", async () => {
    const s = setup({ entries: [shape], items: [mkItem("i1", "Change Shape", HTML)] });
    await run(s, shape, { formSlug: "toad" });
    expect(rulesOf(s)).toEqual([
      { key: "FlatModifier", selector: "land-speed", type: "untyped", value: -10 },
      { key: "FlatModifier", selector: "fly-speed", type: "untyped", value: -35 },
    ]);
    expect(currentForm(s.actor).replacesStrikes).toEqual(["claw"]);
  });

  it("Wolf (a base effect form) clones the system effect; no Speed deltas, no replacesStrikes", async () => {
    const s = setup({ entries: [shape], items: [mkItem("i1", "Change Shape", HTML)] });
    await run(s, shape, { formSlug: "wolf" });
    expect(s.deps.loadFormBase).toHaveBeenCalledWith({ pack: "pf2e.bestiary-effects", name: "Effect: Wolf Shape" });
    expect(currentForm(s.actor).replacesStrikes).toBeUndefined();
  });

  it("Bat then Wolf: the first form's effect is gone and the record is the Wolf's; speeds are read from the true Speeds", async () => {
    const s = setup({ entries: [shape], items: [mkItem("i1", "Change Shape", HTML)] });
    await run(s, shape, { formSlug: "bat" });
    await run(s, shape, { formSlug: "toad" });
    expect([...s.effects.keys()]).toEqual(["fx2"]);
    expect(currentForm(s.actor).slug).toBe("toad");
  });

  it("an unavailable form (its `when` flag unset, or unknown) is refused and the action left unspent", async () => {
    const s = setup({ entries: [shape], items: [mkItem("i1", "Change Shape", HTML)] });
    expect(await run(s, shape, { formSlug: "goblin" })).toEqual({ performed: false });
    expect(await run(s, shape, { formSlug: "nope" })).toEqual({ performed: false });
    expect(s.store.form).toBeUndefined();
  });

  it("Dismiss ends the form and clears the record", async () => {
    const s = setup({ entries: [shape], items: [mkItem("i1", "Change Shape", HTML)] });
    await run(s, shape, { formSlug: "bat" });
    await run(s, shape, { mode: "dismiss" });
    expect(s.store.form).toBeUndefined();
    expect(s.effects.size).toBe(0);
  });

  it("combat end ends the form", async () => {
    const s = setup({ entries: [shape], items: [mkItem("i1", "Change Shape", HTML)] });
    await run(s, shape, { formSlug: "bat" });
    await endForms(s.combat, s.deps);
    expect(s.store.form).toBeUndefined();
  });
});

describe("Fold Form on Unconscious (#1931)", () => {
  const condition = (slug, actor) => ({ type: "condition", slug, parent: actor });
  beforeEach(() => vi.spyOn(console, "warn").mockImplementation(() => {}));

  it("falling Unconscious ends a form recorded endsOnUnconscious; other conditions and unflagged forms are ignored", async () => {
    const s = setup({ entries: [fold, shape], items: [mkItem("i1", "Fold Form", "<p>Fold</p>"), mkItem("i2", "Change Shape", HTML)] });
    await executeNpcProseCandidate(s.combat, s.combatant, { itemId: "i1", entryKey: fold.key, mode: "on", formSlug: "bear" }, s.deps);
    expect(currentForm(s.actor)).toMatchObject({ slug: "bear", endsOnUnconscious: true, replacesStrikes: "all" });
    await onFormConditionCreated(condition("frightened", s.actor), s.deps);
    expect(currentForm(s.actor)?.slug).toBe("bear");
    await onFormConditionCreated({ type: "effect", slug: "unconscious", parent: s.actor }, s.deps);
    expect(currentForm(s.actor)?.slug).toBe("bear");
    await onFormConditionCreated(condition("unconscious", s.actor), s.deps);
    expect(s.store.form).toBeUndefined();
    expect(s.effects.size).toBe(0);

    await executeNpcProseCandidate(s.combat, s.combatant, { itemId: "i2", entryKey: shape.key, mode: "on", formSlug: "bat" }, s.deps);
    await onFormConditionCreated(condition("unconscious", s.actor), s.deps);
    expect(currentForm(s.actor)?.slug).toBe("bat");
  });
});

describe("heal and endEffect ops (#1931)", () => {
  beforeEach(() => vi.spyOn(console, "warn").mockImplementation(() => {}));
  const withMutagen = (s) => s.effects.set("mut", { id: "mut", type: "effect", slug: "effect-active-mutagen" });

  it("requires the effect: not offered without it, offered with it, refused at execution without it", async () => {
    const item = mkItem("i1", "Metabolize Mutagen", "<p>Metabolize</p>");
    const s = setup({ entries: [metabolize], items: [item] });
    expect(buildNpcProseVocabulary(s.combat, s.combatant, 3, s.deps)).toEqual([]);
    expect(await run(s, metabolize)).toEqual({ performed: false });
    withMutagen(s);
    expect(buildNpcProseVocabulary(s.combat, s.combatant, 3, s.deps)).toHaveLength(1);
  });

  it("heals the rolled amount, then ends the effect; a second use is not offered", async () => {
    const item = mkItem("i1", "Metabolize Mutagen", "<p>Metabolize</p>");
    const s = setup({ entries: [metabolize], items: [item] });
    withMutagen(s);
    expect(await run(s, metabolize)).toMatchObject({ performed: true, tone: "success" });
    expect(s.deps.rollTotal).toHaveBeenCalledWith("2d6");
    expect(s.deps.healActor).toHaveBeenCalledWith(s.combatant, 7);
    expect(s.effects.has("mut")).toBe(false);
    expect(buildNpcProseVocabulary(s.combat, s.combatant, 3, s.deps)).toEqual([]);
  });

  it("caps the heal at the missing Hit Points", async () => {
    const item = mkItem("i1", "Metabolize Mutagen", "<p>Metabolize</p>");
    const s = setup({ entries: [metabolize], items: [item], hp: { value: 28, max: 30 } });
    withMutagen(s);
    await run(s, metabolize);
    expect(s.deps.healActor).toHaveBeenCalledWith(s.combatant, 2);
  });

  it("endEffect is a no-op when the effect is absent (a step run alone)", async () => {
    const lone = { ...metabolize, key: "lone|synthetic", requirements: [], steps: [{ op: "endEffect", target: "self", slug: "effect-active-mutagen" }] };
    const s = setup({ entries: [lone], items: [mkItem("i1", "Metabolize Mutagen", "<p>Metabolize</p>")] });
    expect(await run(s, lone)).toMatchObject({ performed: true });
    expect(s.actor.deleteEmbeddedDocuments).not.toHaveBeenCalled();
  });
});
