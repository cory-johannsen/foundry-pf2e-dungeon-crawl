import { describe, it, expect, vi } from "vitest";
import { readFileSync } from "node:fs";
import Ajv from "ajv";
import { validateProseEntry, matchProseEntry, descriptionHash } from "../scripts/npc-prose-table.mjs";
import { expandForms, strikeReplaced } from "../scripts/form-strikes.mjs";
import { buildFormEffectData, executeNpcProseCandidate, onFormConditionCreated } from "../scripts/npc-prose-execute.mjs";
import { currentForm } from "../scripts/form-state.mjs";
import { checkPf2eDataDir, requirePf2eDataDir } from "../tools/lib/pf2e-data-dir.mjs";

// #1931: Kinzaruk's Fold Form, checked against the real 8.7.2 item and Effect: Fold Form.
const data = checkPf2eDataDir();
const load = (rel) => JSON.parse(readFileSync(new URL(`../${rel}`, import.meta.url), "utf8"));
const table = load("data/npc-prose-abilities.json");
const ajvValidate = new Ajv({ allErrors: true, strict: false }).compile(load("data/schema/npc-prose-abilities.schema.json"));
const entry = table.find((e) => e.key === "fold-form|kinzaruk");
const CHOICES = ["ape", "bear", "bull", "canine", "cat", "deer", "frog", "shark", "snake"];

/** The rule elements of a built effect whose predicate holds when the baked ChoiceSet selection is on. */
const activeRules = (rules, choice) => {
  const on = new Set([`fold-form:${choice}`]);
  const holds = (p) => (typeof p === "string" ? on.has(p) : Array.isArray(p) ? p.every(holds) : p?.or ? p.or.some(holds) : false);
  return rules.filter((r) => r.key !== "ChoiceSet" && (!r.predicate || holds(r.predicate)));
};

describe("Kinzaruk Fold Form entry (#1931)", () => {
  it("validates under both validators; one form per Animal Form choice, each replacing all Strikes, ending on Unconscious", () => {
    expect(entry).toBeTruthy();
    expect(validateProseEntry(entry)).toEqual([]);
    expect(ajvValidate([entry]), JSON.stringify(ajvValidate.errors)).toBe(true);
    expect(entry.steps[0]).toMatchObject({ op: "assumeForm", dismissCost: 1 });
    const forms = expandForms(entry.steps[0], { getFlag: () => undefined });
    expect(forms.map((f) => f.slug)).toEqual(CHOICES);
    for (const f of forms) {
      expect(f.step).toMatchObject({ base: { pack: "pf2e.bestiary-effects", name: "Effect: Fold Form" }, selections: { "fold-form": f.slug }, replacesStrikes: "all", endsOnUnconscious: true, dismissCost: 1 });
    }
  });

  it.skipIf(data.missing)("matches the real item by hash; the choices equal the effect's; each baked form keeps only its own Speeds and Strikes at +11 / +3", () => {
    requirePf2eDataDir();
    const kinzaruk = JSON.parse(readFileSync(`${data.packsDir}/rage-of-elements-bestiary/kinzaruk.json`, "utf8"));
    const real = kinzaruk.items.find((i) => i.name === "Fold Form");
    expect(descriptionHash(real.system.description.value)).toBe(entry.fixture.descriptionHash);
    expect(matchProseEntry(table, real).entry?.key).toBe(entry.key);
    const razor = kinzaruk.items.find((i) => i.name === "Razor's Edge");
    expect(razor.system.bonus.value).toBe(11);

    const effect = JSON.parse(readFileSync(`${data.packsDir}/bestiary-effects/effect-fold-form.json`, "utf8"));
    const set = effect.system.rules.find((r) => r.key === "ChoiceSet");
    expect(set.rollOption).toBe("fold-form");
    expect(set.choices.map((c) => c.value)).toEqual(CHOICES);
    for (const step of expandForms(entry.steps[0], { getFlag: () => undefined }).map((f) => f.step)) {
      const built = buildFormEffectData(effect, step);
      expect(built.rules.find((r) => r.key === "ChoiceSet").selection).toBe(step.slug);
      const active = activeRules(built.rules, step.slug);
      const strikes = active.filter((r) => r.key === "Strike");
      const speeds = active.filter((r) => r.key === "BaseSpeed");
      expect(strikes.length, step.slug).toBeGreaterThan(0);
      expect(speeds.length, step.slug).toBeGreaterThan(0);
      for (const s of strikes) {
        expect(s.attackModifier, `${step.slug} ${s.slug}`).toBe(11);
        expect(s.damage.base.modifier, `${step.slug} ${s.slug}`).toBe(3);
      }
      expect(active.every((r) => ["Strike", "BaseSpeed", "DamageDice"].includes(r.key)), step.slug).toBe(true);
    }
  });

  it.skipIf(data.missing)("the cloned effect is the one Kinzaruk itself carries Strikes from: its only own Strike is Razor's Edge", () => {
    requirePf2eDataDir();
    const kinzaruk = JSON.parse(readFileSync(`${data.packsDir}/rage-of-elements-bestiary/kinzaruk.json`, "utf8"));
    expect(kinzaruk.items.filter((i) => i.type === "melee").map((i) => i.name)).toEqual(["Razor's Edge"]);
  });

  it("executing the real entry records a form that replaces Razor's Edge and ends on Unconscious; the form's Strikes are not replaced", async () => {
    const item = { id: "i1", name: "Fold Form", system: { description: { value: "x" }, frequency: null }, toMessage: vi.fn(), update: vi.fn() };
    const store = {};
    const effects = new Map();
    const razor = { id: "razor", slug: "razors-edge" };
    const actor = {
      name: "Kinzaruk", type: "npc", uuid: "Actor.k", items: new Map([["razor", razor]]),
      getFlag: (_n, k) => store[k], setFlag: async (_n, k, v) => { store[k] = v; }, unsetFlag: async (_n, k) => { delete store[k]; },
      deleteEmbeddedDocuments: async (_t, ids) => { for (const id of ids) actor.items.delete(id); }, hasCondition: () => false,
    };
    const combatant = { id: "c", actor, token: { id: "t" } };
    const deps = {
      table: [{ ...entry, fixture: { ...entry.fixture, descriptionHash: descriptionHash("x") } }],
      actorActionItems: () => [item], actionItemSlug: () => "fold-form", isAbilityRecharged: () => true,
      loadFormBase: async () => ({ img: null, system: { description: { value: "" }, rules: [{ key: "ChoiceSet", rollOption: "fold-form" }] } }),
      createTimedEffectFromRules: async () => { const fx = { id: "fx", uuid: "Actor.k.Item.fx", type: "effect" }; actor.items.set("fx", fx); return fx; },
      announce: async () => {}, record: () => {},
    };
    const out = await executeNpcProseCandidate({ round: 1, combatants: [combatant] }, combatant, { itemId: "i1", entryKey: entry.key, mode: "on", formSlug: "bear" }, deps);
    expect(out.performed).toBe(true);
    const record = currentForm(actor);
    expect(record).toMatchObject({ slug: "bear", replacesStrikes: "all", endsOnUnconscious: true });
    expect(strikeReplaced(record, actor, { type: "strike", item: razor })).toBe(true);
    expect(strikeReplaced(record, actor, { type: "strike", item: { id: "synthetic", slug: "claw" } })).toBe(false);
    await onFormConditionCreated({ type: "condition", slug: "unconscious", parent: actor }, deps);
    expect(store.form).toBeUndefined();
    expect(strikeReplaced(currentForm(actor), actor, { type: "strike", item: razor })).toBe(false);
  });
});
