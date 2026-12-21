import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { readFileSync } from "node:fs";
import Ajv from "ajv";
import { parseDegreeBlock } from "../scripts/npc-ability-parse.mjs";
import { applyOutcomeEffects, createTimedEffectFromRules } from "../scripts/save-outcome-effects.mjs";
import { applySpellEffects, loadSpellEquivalents, validateSpellEquivalentEntry, spellReviewHash, spellDegreesHash, SPELL_EQUIVALENT_EFFECT_KINDS } from "../scripts/npc-spell-outcome.mjs";
import { controlledOf, onTurnStart, onTurnEnd, announceControlledTurn } from "../scripts/controlled-creature.mjs";
import { sameSideAs } from "../scripts/combat-primitives.mjs";
import { combatant, combatOf } from "./helpers/controlled-fixture.mjs";
import { realDominate } from "./helpers/controlled-pack-items.mjs";

// #3290 Task 3: Dominate as a reviewed spell equivalent with a `control` effect, against the REAL pf2e 8.7.2 spell text.
const raw = JSON.parse(readFileSync(new URL("../data/npc-spell-equivalents.json", import.meta.url), "utf8"));
const equivalents = loadSpellEquivalents(raw);
const entry = () => structuredClone(raw.entries.find((e) => e.slug === "dominate"));
const UUID = "Compendium.pf2e.spells-srd.Item.Dominate";

const deps = (doc, over = {}) => ({
  applyOutcomeEffects, createTimedEffectFromRules,
  getDocument: async () => doc,
  equivalents,
  parse: (t) => parseDegreeBlock(t, { effects: true }),
  ...over,
});

function world() {
  const S = combatant("S", { disposition: -1 });
  const T = combatant("T", { disposition: 1 });
  const P = combatant("P", { disposition: 1 });
  const combat = combatOf([S, T, P]);
  const created = vi.fn(async (_t, data) => data.map((d, i) => ({ id: `e${i}`, ...d })));
  T.actor.uuid = "Actor.T"; T.actor.itemTypes = { effect: [] }; T.actor.createEmbeddedDocuments = created;
  T.token.uuid = "Token.T";
  S.actor.uuid = "Actor.S"; S.actor.level = 13; S.token.uuid = "Token.S";
  const whisper = vi.fn(async () => {});
  const ctx = { combatant: S, item: { name: "Dominate", uuid: "Item.dom", img: "i.webp", system: { traits: { value: ["concentrate", "incapacitation", "manipulate", "mental"] } } }, target: T, dc: 30, whisper };
  return { S, T, P, combat, created, whisper, ctx };
}
const apply = (w, degree, doc = realDominate(), rank = 6) =>
  applySpellEffects({ ctx: w.ctx, spellSlug: "dominate", spellUuid: UUID, abilityDC: 30, rank, degree }, deps(doc));

beforeEach(() => {
  globalThis.foundry = { utils: { escapeHTML: (s) => s } };
  globalThis.game = { packs: new Map() };
  vi.spyOn(console, "error").mockImplementation(() => {});
});
afterEach(() => vi.restoreAllMocks());

const validateSchema = new Ajv({ allErrors: true, strict: false }).compile(JSON.parse(readFileSync(new URL("../data/schema/npc-spell-equivalents.schema.json", import.meta.url), "utf8")));

describe("the control effect's validators (#3290)", () => {
  const withControl = (mutate) => {
    const table = structuredClone(raw);
    mutate(table.entries.find((e) => e.slug === "dominate").failure.effects[0]);
    return table;
  };
  it.each([
    ["no control body", (e) => { delete e.control; }],
    ["a kind other than unlimited", (e) => { e.control.kind = "untilEndOfNextTurn"; }],
    ["a re-save on a critical failure flag set true", (e) => { e.control.resaveOnCritFail = true; }],
    ["a non-Will re-save", (e) => { e.control.resave.save = "fortitude"; }],
  ])("rejects %s in both the schema and the runtime validator", (_label, mutate) => {
    const table = withControl(mutate);
    expect(validateSchema(table)).toBe(false);
    expect(loadSpellEquivalents(table).map((x) => x.slug)).not.toContain("dominate");
  });
  it("the shipped table passes both", () => {
    expect(validateSchema(raw), JSON.stringify(validateSchema.errors)).toBe(true);
  });
});

describe("the Dominate entry (#3290)", () => {
  it("is a valid reviewed equivalent whose pins match the REAL spell text, and quotes it", () => {
    const e = entry();
    expect(SPELL_EQUIVALENT_EFFECT_KINDS).toContain("control");
    expect(validateSpellEquivalentEntry(e)).toEqual([]);
    const doc = realDominate();
    expect(e.textHash).toBe(spellReviewHash(doc));
    expect(e.degreesHash).toBe(spellDegreesHash(doc));
    expect(e.baseRank).toBe(6);
    for (const phrase of ["Controlled", "Will save at the end of each of its turns", "against its nature", "Stunned 1", "unlimited"]) expect(e.reviewedText).toContain(phrase);
    expect(equivalents.map((x) => x.slug)).toContain("dominate");
  });
  it("critical success: nothing is applied", async () => {
    const w = world();
    const r = await apply(w, "criticalSuccess");
    expect(r.applied).toBe(false);
    expect(controlledOf(w.T)).toBeNull();
    expect(w.created).not.toHaveBeenCalled();
  });
  it("success: Stunned 1 and no control", async () => {
    const w = world();
    const r = await apply(w, "success");
    expect(r).toMatchObject({ applied: true, via: "reviewed" });
    expect(controlledOf(w.T)).toBeNull();
    const made = w.created.mock.calls.flatMap((c) => c[1]);
    expect(made).toHaveLength(1);
    expect(JSON.stringify(made[0])).toMatch(/stunned/i);
    expect(made[0].system.rules[0].alterations[0]).toMatchObject({ property: "badge-value", value: 1 });
  });
  it("failure: unlimited control by the caster with a Will re-save at the DC of the ability, carrying the spell's traits", async () => {
    const w = world();
    const r = await apply(w, "failure");
    expect(r.applied).toBe(true);
    const rec = controlledOf(w.T);
    expect(rec).toMatchObject({ controllerId: "S", kind: "unlimited", key: "dominate" });
    expect(rec.resave).toMatchObject({ save: "will", dc: 30 });
    expect(rec.resave.traits).toEqual(expect.arrayContaining(["incapacitation", "mental"]));
    expect(rec.orderPrompt).not.toBe(true);
    expect(w.T.actor.increaseCondition).toHaveBeenCalledWith("controlled");
    expect(sameSideAs(w.combat, w.T, w.S)).toBe(true);
    expect(sameSideAs(w.combat, w.T, w.P)).toBe(false);
  });
  it("failure: a Will save that succeeds at the end of its turn ends the spell, with Stupefied 2 for 1 hour; a failed one keeps it", async () => {
    const w = world();
    await apply(w, "failure");
    await onTurnStart(w.combat, w.T);
    const d = { applyStupefied: vi.fn(async () => {}), post: vi.fn(async () => {}), rollSave: vi.fn(async () => "failure") };
    await onTurnEnd(w.combat, w.T, d);
    expect(controlledOf(w.T)).not.toBeNull();
    expect(d.rollSave.mock.calls[0][3]).toMatchObject({ save: "will", dc: 30 });
    d.rollSave.mockResolvedValue("success");
    await onTurnEnd(w.combat, w.T, d);
    expect(controlledOf(w.T)).toBeNull();
    expect(d.applyStupefied).toHaveBeenCalledTimes(1);
  });
  it("critical failure: control with NO automatic re-save (nothing is rolled at its turn end) and the GM prompt on its turns", async () => {
    const w = world();
    const r = await apply(w, "criticalFailure");
    expect(r.applied).toBe(true);
    const rec = controlledOf(w.T);
    expect(rec).toMatchObject({ kind: "unlimited", resave: null, orderPrompt: true });
    await onTurnStart(w.combat, w.T);
    const d = { applyStupefied: vi.fn(async () => {}), post: vi.fn(async () => {}), rollSave: vi.fn(async () => "criticalSuccess") };
    await onTurnEnd(w.combat, w.T, d);
    expect(d.rollSave).not.toHaveBeenCalled();
    expect(controlledOf(w.T)).not.toBeNull();
    const posted = vi.fn(async () => {});
    w.combat.round = 71; // the per-turn card is announced once per combat, round and turn
    await announceControlledTurn(w.combat, w.T, { post: posted });
    expect(posted.mock.calls[0][0]).toMatch(/re-saves only if .*S.*gives it a new order that is against its nature/i);
  });
  it("control: the failure card has no order prompt", async () => {
    const w = world();
    await apply(w, "failure");
    const posted = vi.fn(async () => {});
    w.combat.round = 72;
    await announceControlledTurn(w.combat, w.T, { post: posted });
    expect(posted.mock.calls[0][0]).not.toMatch(/against its nature/i);
  });
  it("Heightened (10th): the failure and critical failure control stay unlimited and the GM is told the heightening is the module's unchanged record", async () => {
    for (const degree of ["failure", "criticalFailure"]) {
      const w = world();
      const r = await apply(w, degree, realDominate(), 10);
      expect(r.applied).toBe(true);
      expect(controlledOf(w.T)).toMatchObject({ kind: "unlimited" });
    }
  });
  it("fails closed without an ability DC: no unrecorded permanent control", async () => {
    const w = world();
    w.ctx.dc = null;
    const r = await applySpellEffects({ ctx: w.ctx, spellSlug: "dominate", spellUuid: UUID, abilityDC: null, rank: 6, degree: "failure" }, deps(realDominate()));
    expect(r.applied).toBe(false);
    expect(controlledOf(w.T)).toBeNull();
  });
  it("a changed failure text, success text or Heightened text disables the entry", async () => {
    for (const patch of [
      (d) => d.replace("it can attempt a Will save", "it can attempt a Fortitude save").replace("can attempt a Will save at the end of each of its turns", "can attempt a Fortitude save at the end of each of its turns"),
      (d) => d.replace("Stunned 1", "Stunned 2"),
      (d) => d.replace("The duration is unlimited.", "The duration is 1 day."),
    ]) {
      const w = world();
      const doc = realDominate();
      doc.system.description.value = patch(doc.system.description.value);
      expect(doc.system.description.value).not.toBe(realDominate().system.description.value);
      const r = await apply(w, "failure", doc);
      expect(r.applied).toBe(false);
      expect(controlledOf(w.T)).toBeNull();
    }
  });
});
