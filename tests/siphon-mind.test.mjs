import { readFileSync } from "node:fs";
import { describe, it, expect, vi } from "vitest";
import Ajv from "ajv";
import { validateGrabSaveTable, grabSaveEntryFor, grabSaveTargets, describeGrabSaveOffer, ABILITIES } from "../scripts/npc-grab-save.mjs";
import { applyGrabSave } from "../scripts/npc-grab-save-apply.mjs";
import { SIPHON_MIND_ABILITY, siphonMindMatches, siphonMindProblems, siphonMindTargets, applySiphonMind } from "../scripts/siphon-mind.mjs";
import { descriptionHash } from "../scripts/npc-prose-table.mjs";
import { checkPf2eDataDir } from "../tools/lib/pf2e-data-dir.mjs";
import { conditionItem } from "./helpers/ongoing-fixture.mjs";

// #3377: Ilakni's Siphon Mind (pf2e 8.7.2 gatewalkers-bestiary) as a reviewed grab-save-table entry. The real item from the pack; targets in the live
// shape (a Set of traits, the willing flag read through getFlag, conditions through getCondition) beside the compendium shape (no getFlag, arrays).
const data = checkPf2eDataDir();
if (!data.ok) throw new Error(data.reason);
const load = (rel) => JSON.parse(readFileSync(new URL(`../${rel}`, import.meta.url), "utf8"));
const raw = load("data/npc-grab-save-abilities.json");
const schema = load("data/schema/npc-grab-save-abilities.schema.json");
const { entries, problems } = validateGrabSaveTable(raw);
const HASH = "144a78c8d65502";
const packItem = () => structuredClone(JSON.parse(readFileSync(`${data.packsDir}/gatewalkers-bestiary/book-3-dreamers-of-the-nameless-spires/ilakni.json`, "utf8")).items.find((i) => i.name === "Siphon Mind"));
const ENTRY = () => entries.find((e) => e.ability === SIPHON_MIND_ABILITY);

// A target: live shape (getFlag, Set traits, getCondition) or the compendium shape (no getFlag: never willing).
function target({ id = "v1", willing = false, conditions = {}, stupefied = 0, hp = 20, live = true, immuneMental = false } = {}) {
  const conds = new Map(Object.entries(conditions).map(([slug, v]) => [slug, conditionItem(slug, v === true ? null : v)]));
  if (stupefied) conds.set("stupefied", conditionItem("stupefied", stupefied));
  const actor = {
    id, name: id, itemTypes: { effect: [], condition: [...conds.values()] }, getCondition: (s) => conds.get(s) ?? null,
    attributes: { immunities: immuneMental ? [{ type: "mental", exceptions: [] }] : [] },
    system: { attributes: { hp: { value: hp, max: 20 } }, traits: { value: ["humanoid"] } },
    ...(live ? { traits: new Set(["humanoid"]), getFlag: (scope, key) => (scope === "pf2e-dungeon-crawl" && key === "willing" && willing ? true : undefined) } : {}),
  };
  return { id, name: id, isDefeated: false, actor };
}
const deps = (over = {}) => ({
  hasCondition: (actor, slug) => !!actor.getCondition(slug),
  heldIds: () => [],
  adjacent: () => true,
  isImmune: () => false,
  ...over,
});
const ilakni = { id: "il", name: "Ilakni", actor: {} };
const offered = (pool, over = {}) => siphonMindTargets({ combatant: ilakni, entry: ENTRY(), pool, deps: deps(over) }).map((t) => t.id);

describe("the entry", () => {
  it("is in the shipped table: valid against the schema and the validator, pinned to the pack text's hash", () => {
    expect(ABILITIES).toContain(SIPHON_MIND_ABILITY);
    const validate = new Ajv({ allErrors: true, strict: false }).compile(schema);
    expect(validate(raw), JSON.stringify(validate.errors)).toBe(true);
    expect(problems).toEqual([]);
    const item = packItem();
    expect(descriptionHash(item.system.description.value)).toBe(HASH);
    expect(ENTRY()).toMatchObject({ key: "grab-save|siphon-mind-144a78", name: "Siphon Mind", descriptionHash: HASH, save: "will", dc: 30, variant: { cost: 2 } });
    expect(ENTRY().siphon).toEqual({ damageType: "mental", success: "3d6", failure: "6d6", criticalFailure: "12d6", stupefied: { failure: 1, criticalFailure: 2, max: 4 }, immunitySeconds: 86400, rollOptions: ["damaging-effect", "inflicts:stupefied"] });
    expect(grabSaveEntryFor(item, entries)).toBe(ENTRY());
  });
  it("a changed text, DC, dice, cost or name drops it (fails closed)", () => {
    const item = packItem();
    const text = item.system.description.value;
    const swap = (t) => ({ ...item, system: { ...item.system, description: { value: t } } });
    expect(grabSaveEntryFor(swap(text.replace("dc:30", "dc:31")), entries)).toBeNull();
    expect(siphonMindMatches(item, ENTRY())).toBe(true);
    expect(siphonMindMatches(swap(text.replace("inflicts:stupefied", "inflicts:slowed")), ENTRY())).toBe(false); // the matcher past the hash: the save's roll options were reviewed too
    expect(siphonMindMatches(swap(text.replace("will|dc:30", "fortitude|dc:30")), ENTRY())).toBe(false);
    expect(grabSaveEntryFor(swap(text.replace("@Damage[6d6[mental]]", "@Damage[7d6[mental]]")), entries)).toBeNull();
    expect(grabSaveEntryFor({ ...item, name: "Siphon" }, entries)).toBeNull();
    expect(grabSaveEntryFor({ ...item, system: { ...item.system, actions: { value: 1 } } }, entries)).toBeNull();
    const tampered = entries.map((e) => (e.ability === SIPHON_MIND_ABILITY ? { ...e, dc: 20 } : e));
    expect(grabSaveEntryFor(item, tampered)).toBeNull();
    const dice = entries.map((e) => (e.ability === SIPHON_MIND_ABILITY ? { ...e, siphon: { ...e.siphon, failure: "5d6" } } : e));
    expect(grabSaveEntryFor(item, dice)).toBeNull(); // the entry's dice must be the item's own enrichers
  });
  it("the validator rejects a malformed entry", () => {
    const bad = (mutate) => { const e = structuredClone(ENTRY()); mutate(e); return siphonMindProblems(e).join(" "); };
    expect(bad(() => {})).toBe("");
    expect(bad((e) => { e.save = "fortitude"; })).toMatch(/save must be will/);
    expect(bad((e) => { e.siphon.stupefied.max = 0; })).toMatch(/siphon must be/);
    expect(bad((e) => { e.siphon.failure = "six"; })).toMatch(/siphon must be/);
    expect(bad((e) => { e.siphon.extra = 1; })).toMatch(/unknown field/);
    expect(bad((e) => { delete e.siphon.rollOptions; })).toMatch(/siphon must be/);
    expect(bad((e) => { e.dc = "30"; })).toMatch(/dc/);
    expect(bad((e) => { delete e.variant; })).toMatch(/variant/);
    expect(bad((e) => { e.extra = 1; })).toMatch(/unknown field/);
  });
});

describe.each([[true], [false]])("who may be siphoned (live shape %s)", (live) => {
  it("a flagged-willing adjacent creature is a target (live: through getFlag); the compendium shape has no flag, so it is not", () => {
    expect(offered([target({ willing: true, live })])).toEqual(live ? ["v1"] : []);
  });
  it("a willing creature that is NOT adjacent is not a target; an unflagged conscious adjacent one is not either", () => {
    expect(offered([target({ willing: true, live })], { adjacent: () => false })).toEqual([]);
    expect(offered([target({ live })])).toEqual([]);
  });
  it("helpless: Unconscious, Paralyzed or Restrained, adjacent", () => {
    for (const slug of ["unconscious", "paralyzed", "restrained"]) expect(offered([target({ conditions: { [slug]: true }, live })])).toEqual(["v1"]);
    expect(offered([target({ conditions: { unconscious: true }, live })], { adjacent: () => false })).toEqual([]);
  });
  it("Grabbed counts only when this user holds it (Grabbed by Ilakni); a creature grabbed by someone else is not helpless", () => {
    const grabbed = target({ conditions: { grabbed: true }, live });
    expect(offered([grabbed])).toEqual([]);
    expect(offered([grabbed], { heldIds: () => ["v1"] })).toEqual(["v1"]);
    expect(offered([target({ live })], { heldIds: () => ["v1"] })).toEqual([]); // held in the record, but the Grabbed condition is gone
  });
  it("a defeated one, the user itself, a creature in its own 24-hour window and an unreadable window are not targets", () => {
    expect(offered([{ ...target({ willing: true, live }), isDefeated: true }])).toEqual([]);
    expect(siphonMindTargets({ combatant: { ...ilakni, id: "v1" }, entry: ENTRY(), pool: [target({ conditions: { unconscious: true }, live })], deps: deps() })).toEqual([]);
    expect(offered([target({ conditions: { unconscious: true }, live })], { isImmune: () => true })).toEqual([]);
    expect(offered([target({ conditions: { unconscious: true }, live })], { isImmune: undefined })).toEqual([]);
    expect(offered([target({ conditions: { unconscious: true }, live })], { isImmune: () => { throw new Error("x"); } })).toEqual([]);
    expect(offered([target({ conditions: { unconscious: true }, live })], { adjacent: () => { throw new Error("x"); } })).toEqual([]);
  });
  it("the window is per target: one immune creature does not hide another", () => {
    const a = target({ id: "a", conditions: { unconscious: true }, live });
    const b = target({ id: "b", conditions: { unconscious: true }, live });
    expect(offered([a, b], { isImmune: (_u, t) => t.id === "a" })).toEqual(["b"]);
  });
  it("a creature immune to the ability's mental trait is not a target", () => {
    expect(offered([target({ conditions: { unconscious: true }, immuneMental: true, live })])).toEqual([]);
  });
  it("the offer line names the save, the damage by degree, the stupefied steps, the cap and the immunity", () => {
    expect(describeGrabSaveOffer(ENTRY(), "Hero")).toMatch(/Will DC 30.*3d6.*6d6.*Stupefied \+1.*12d6.*Stupefied \+2.*tops out at 4.*24 hours/);
    expect(grabSaveTargets({ combatant: ilakni, entry: ENTRY(), pool: [target({ conditions: { unconscious: true }, live })], deps: deps() }).map((t) => t.id)).toEqual(["v1"]);
  });
});

function runDeps(over = {}) {
  return {
    rollSave: vi.fn(async () => ({ outcome: "failure" })),
    rollDamage: vi.fn(async (formula, type) => ({ formula, type })),
    applyDamage: vi.fn(async () => ({ dealt: 6 })),
    conditionValue: (actor, slug) => Number(actor.getCondition(slug)?.value ?? 0) || 0,
    applyCondition: vi.fn(async () => true),
    setImmunityUntil: vi.fn(async () => {}),
    heldTargets: () => [],
    ...over,
  };
}
const item = () => ({ name: "Siphon Mind", system: { traits: { value: ["mental", "occult"] } } });
const run = (t, d, over = {}) => applyGrabSave({ combatant: ilakni, item: item(), entry: ENTRY(), target: t, ...over }, d);
const willingTarget = (extra = {}) => target({ willing: true, ...extra });

describe.each([[true]])("executing it (live shape %s)", () => {
  it("rolls a Will save at the entry's DC with the ability's traits and the check's own roll options", async () => {
    const d = runDeps();
    await run(willingTarget(), d);
    expect(d.rollSave).toHaveBeenCalledWith(30, { save: "will", traits: ["mental", "occult"], rollOptions: ["damaging-effect", "inflicts:stupefied"] });
  });
  it("critical success: no damage, no stupefied, and a 24-hour immunity for that target only", async () => {
    const d = runDeps({ rollSave: vi.fn(async () => ({ outcome: "criticalSuccess" })) });
    const t = willingTarget();
    const r = await run(t, d);
    expect(d.rollDamage).not.toHaveBeenCalled();
    expect(d.applyCondition).not.toHaveBeenCalled();
    expect(d.setImmunityUntil).toHaveBeenCalledTimes(1);
    expect(d.setImmunityUntil).toHaveBeenCalledWith(t, 86400);
    expect(r).toMatchObject({ performed: true, tone: "failure", target: { id: "v1" } });
    expect(r.text).toMatch(/unaffected.*immune.*24 hours/);
  });
  it("success: 3d6 mental, no stupefied, no immunity", async () => {
    const d = runDeps({ rollSave: vi.fn(async () => ({ outcome: "success" })) });
    const r = await run(willingTarget(), d);
    expect(d.rollDamage).toHaveBeenCalledWith("3d6", "mental");
    expect(d.applyDamage).toHaveBeenCalledWith({ formula: "3d6", type: "mental" }, expect.objectContaining({ id: "v1" }), { multiplier: 1 });
    expect(d.applyCondition).not.toHaveBeenCalled();
    expect(d.setImmunityUntil).not.toHaveBeenCalled();
    expect(r).toMatchObject({ performed: true, tone: "success" });
  });
  it("failure: 6d6 mental and Stupefied 1; critical failure: 12d6 and Stupefied 2", async () => {
    const d = runDeps();
    await run(willingTarget(), d);
    expect(d.rollDamage).toHaveBeenCalledWith("6d6", "mental");
    expect(d.applyCondition).toHaveBeenCalledWith(expect.objectContaining({ id: "v1" }), "stupefied", 1);
    const c = runDeps({ rollSave: vi.fn(async () => ({ outcome: "criticalFailure" })) });
    await run(willingTarget(), c);
    expect(c.rollDamage).toHaveBeenCalledWith("12d6", "mental");
    expect(c.applyCondition).toHaveBeenCalledWith(expect.anything(), "stupefied", 2);
  });
  it("an existing Stupefied rises by the amount, caps at 4 and is never lowered", async () => {
    const cases = [[1, "failure", 2], [2, "criticalFailure", 4], [3, "failure", 4], [3, "criticalFailure", 4]];
    for (const [had, outcome, want] of cases) {
      const d = runDeps({ rollSave: vi.fn(async () => ({ outcome })) });
      await run(willingTarget({ stupefied: had }), d);
      expect(d.applyCondition, `${had} ${outcome}`).toHaveBeenCalledWith(expect.anything(), "stupefied", want);
    }
    for (const had of [4, 5]) {
      const d = runDeps({ rollSave: vi.fn(async () => ({ outcome: "criticalFailure" })) });
      const r = await run(willingTarget({ stupefied: had }), d);
      expect(d.applyCondition, `already ${had}`).not.toHaveBeenCalled();
      expect(d.rollDamage).toHaveBeenCalledWith("12d6", "mental"); // the damage still lands
      expect(r.text).toMatch(/already Stupefied/);
    }
  });
  it("a creature reduced to 0 Hit Points by a failed save gets the GM note (the body lives on, Osoyo may animate it); a survivor does not", async () => {
    const down = willingTarget({ hp: 0 });
    const r = await run(down, runDeps());
    expect(r.gmNote).toMatch(/body lives on.*Osoyo may animate it.*module never does/);
    const fine = await run(willingTarget({ hp: 14 }), runDeps());
    expect(fine.gmNote).toBeUndefined();
  });
  it("the offered state is re-read: a target no longer helpless, willing or held is not rolled against, nothing is spent", async () => {
    const d = runDeps();
    const r = await run(target({}), d);
    expect(r).toEqual({ performed: false });
    expect(d.rollSave).not.toHaveBeenCalled();
    const held = await run(target({ conditions: { grabbed: true } }), runDeps({ heldTargets: () => [{ id: "v1" }] }));
    expect(held.performed).toBe(true);
  });
  it("a null save (nothing rolled) spends nothing and applies nothing", async () => {
    const d = runDeps({ rollSave: vi.fn(async () => null) });
    expect(await run(willingTarget(), d)).toEqual({ performed: false });
    expect(d.rollDamage).not.toHaveBeenCalled();
  });
  it("a creature immune to the mental trait is refused with a GM note", async () => {
    const d = runDeps();
    const r = await run(willingTarget({ immuneMental: true }), d);
    expect(r).toMatchObject({ performed: false, gmNote: expect.stringMatching(/immune to Siphon Mind's mental trait/) });
    expect(d.rollSave).not.toHaveBeenCalled();
  });
  it("a failing damage step, condition step or immunity record is a GM note, never a throw", async () => {
    const d = runDeps({ rollDamage: vi.fn(async () => { throw new Error("no roll"); }), applyCondition: vi.fn(async () => { throw new Error("no cond"); }) });
    const r = await run(willingTarget(), d);
    expect(r.performed).toBe(true);
    expect(r.gmNote).toMatch(/damage could not be applied.*apply 6d6 mental damage by hand/);
    expect(r.gmNote).toMatch(/could not apply Stupefied 1/);
    const crit = runDeps({ rollSave: vi.fn(async () => ({ outcome: "criticalSuccess" })), setImmunityUntil: vi.fn(async () => { throw new Error("no clock"); }) });
    expect((await run(willingTarget(), crit)).gmNote).toMatch(/24-hour immunity.*could not be recorded/);
  });
  it("an unreadable Stupefied value is a GM note and the damage still lands", async () => {
    const d = runDeps({ conditionValue: () => { throw new Error("unreadable"); } });
    const r = await run(willingTarget(), d);
    expect(d.rollDamage).toHaveBeenCalledWith("6d6", "mental");
    expect(d.applyCondition).not.toHaveBeenCalled();
    expect(r.gmNote).toMatch(/Stupefied value could not be read/);
  });
  it("the executor entry point is reachable through applyGrabSave and directly", async () => {
    const d = runDeps();
    const direct = await applySiphonMind({ combatant: ilakni, item: item(), entry: ENTRY(), target: willingTarget() }, d);
    expect(direct.performed).toBe(true);
  });
});
