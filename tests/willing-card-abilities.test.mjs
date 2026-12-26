import { readFileSync } from "node:fs";
import { describe, it, expect, vi } from "vitest";
import Ajv from "ajv";
import { validateGrabSaveTable, grabSaveEntryFor, grabSaveTargets, describeGrabSaveOffer, ABILITIES } from "../scripts/npc-grab-save.mjs";
import { applyGrabSave } from "../scripts/npc-grab-save-apply.mjs";
import { CARD_ABILITY, cardProblems, cardMatches, cardTargets, applyWillingCard } from "../scripts/willing-card-abilities.mjs";
import { descriptionHash } from "../scripts/npc-prose-table.mjs";
import { checkPf2eDataDir } from "../tools/lib/pf2e-data-dir.mjs";
import { conditionItem } from "./helpers/ongoing-fixture.mjs";

// #3377: the Vargouille's Kiss and the Xill's Implant (pf2e 8.7.2) as reviewed grab-save-table entries. The real items from the packs; targets in the live
// shape (the willing flag through getFlag, a Set of traits, conditions through getCondition, an affliction marker as an effect item with the module's flag).
const data = checkPf2eDataDir();
if (!data.ok) throw new Error(data.reason);
const load = (rel) => JSON.parse(readFileSync(new URL(`../${rel}`, import.meta.url), "utf8"));
const raw = load("data/npc-grab-save-abilities.json");
const schema = load("data/schema/npc-grab-save-abilities.schema.json");
const { entries, problems } = validateGrabSaveTable(raw);
const pack = (rel, name) => structuredClone(JSON.parse(readFileSync(`${data.packsDir}/${rel}`, "utf8")).items.find((i) => i.name === name));
const kissItem = () => pack("crown-of-the-kobold-king-bestiary/vargouille.json", "Vargouille's Kiss");
const implantItem = () => pack("pathfinder-bestiary-2/xill.json", "Implant");
const KISS = () => entries.find((e) => e.cardKind === "vargouilleKiss");
const IMPLANT = () => entries.find((e) => e.cardKind === "implant");
const SHIFTS = () => entries.filter((e) => e.cardKind === "wardingShift");
const SHIFT = () => SHIFTS()[0];
const knightItem = () => pack("pathfinder-npc-core/courtier/knight.json", "Warding Shift");
const maralictorItem = () => pack("hellbreakers-bestiary/hellknight-field-maralictor.json", "Warding Shift");
const MODULE = "pf2e-dungeon-crawl";

function target({ id = "v1", type = "character", willing = false, conditions = [], traits = ["humanoid"], afflicted = null, live = true } = {}) {
  const conds = new Map(conditions.map((slug) => [slug, conditionItem(slug)]));
  const effects = afflicted ? [{ id: "aff", type: "effect", flags: { [MODULE]: { affliction: { slug: afflicted, stage: 1 } } } }] : [];
  const actor = {
    id, name: id, type, itemTypes: { effect: effects, condition: [...conds.values()] }, getCondition: (s) => conds.get(s) ?? null,
    system: { attributes: { hp: { value: 20, max: 20 } }, traits: { value: [...traits] } },
    ...(live ? { traits: new Set(traits), getFlag: (scope, key) => (scope === MODULE && key === "willing" && willing ? true : undefined) } : {}),
  };
  return { id, name: id, isDefeated: false, actor };
}
const deps = (over = {}) => ({
  hasCondition: (actor, slug) => !!actor.getCondition(slug),
  adjacent: () => true,
  isImmune: () => false,
  targetHasTrait: (actor, t) => (actor.traits ? actor.traits.has(t) : actor.system.traits.value.includes(t)),
  forcedCell: () => ({ from: { gx: 1, gy: 0 }, cell: { gx: 2, gy: 0 }, direction: "east" }), // #3671: Warding Shift has a legal destination
  ...over,
});
const vargouille = { id: "vg", name: "Vargouille", actor: {} };
const offered = (entry, pool, over = {}) => cardTargets({ combatant: vargouille, entry, pool, deps: deps(over) }).map((t) => t.id);

describe("the entries", () => {
  it("are in the shipped table: valid against the schema and the validator, pinned to the pack texts' hashes", () => {
    expect(ABILITIES).toContain(CARD_ABILITY);
    const validate = new Ajv({ allErrors: true, strict: false }).compile(schema);
    expect(validate(raw), JSON.stringify(validate.errors)).toBe(true);
    expect(problems).toEqual([]);
    expect(descriptionHash(kissItem().system.description.value)).toBe("1ba9f788ed99fa");
    expect(descriptionHash(implantItem().system.description.value)).toBe("15f92ada664e40");
    expect(KISS()).toMatchObject({ key: "grab-save|vargouilles-kiss-1ba9f7", name: "Vargouille's Kiss", save: "fortitude", dc: 18, variant: { cost: 3 }, targetTraits: ["humanoid"], exposure: { affliction: "Vargouille's Kiss", slug: "vargouilles-kiss" } });
    expect(KISS().states).toEqual(["paralyzed", "unconscious", "willing"]);
    expect(IMPLANT()).toMatchObject({ key: "grab-save|implant-15f92a", name: "Implant", variant: { cost: 2 } });
    expect(IMPLANT().states).toEqual(["unconscious", "willing", "paralyzed"]);
    expect(grabSaveEntryFor(kissItem(), entries)).toBe(KISS());
    expect(grabSaveEntryFor(implantItem(), entries)).toBe(IMPLANT());
    // Warding Shift: the Knight's and the Field-Maralictor's wordings are two pinned rows
    expect(SHIFTS().map((e) => e.descriptionHash).sort()).toEqual(["00e7579b9dcfaa", "1f435e5103a839"]);
    expect(descriptionHash(knightItem().system.description.value)).toBe("1f435e5103a839");
    expect(descriptionHash(maralictorItem().system.description.value)).toBe("00e7579b9dcfaa");
    expect(grabSaveEntryFor(knightItem(), entries)?.key).toBe("grab-save|warding-shift-1f435e");
    expect(grabSaveEntryFor(maralictorItem(), entries)?.key).toBe("grab-save|warding-shift-00e757");
    for (const e of SHIFTS()) expect(e).toMatchObject({ name: "Warding Shift", variant: { cost: 1 } });
  });
  it("the Kiss's disease row exists in the afflictions table under the entry's slug (#3562)", () => {
    const table = load("data/npc-afflictions.json");
    const rows = Array.isArray(table) ? table : table.entries;
    const row = rows.find((r) => r.slug === KISS().exposure.slug);
    expect(row).toMatchObject({ name: KISS().exposure.affliction, save: { type: "fortitude", dc: 18 } });
  });
  it("a changed text, DC, cost or name drops each (fails closed)", () => {
    const k = kissItem();
    const swap = (item, t) => ({ ...item, system: { ...item.system, description: { value: t } } });
    expect(grabSaveEntryFor(swap(k, k.system.description.value.replace("dc:18", "dc:19")), entries)).toBeNull();
    expect(grabSaveEntryFor({ ...k, system: { ...k.system, actions: { value: 2 } } }, entries)).toBeNull();
    expect(grabSaveEntryFor({ ...k, name: "Kiss" }, entries)).toBeNull();
    const i = implantItem();
    expect(grabSaveEntryFor(swap(i, i.system.description.value + " more"), entries)).toBeNull();
    expect(grabSaveEntryFor({ ...i, system: { ...i.system, actions: { value: 1 } } }, entries)).toBeNull();
    // the matcher past the hash
    expect(cardMatches(k, KISS())).toBe(true);
    expect(cardMatches(swap(k, k.system.description.value.replace("fortitude|dc:18", "will|dc:18")), KISS())).toBe(false);
    expect(cardMatches(swap(k, k.system.description.value.replace("dc:18", "dc:18|basic")), KISS())).toBe(false);
    expect(cardMatches(swap(k, k.system.description.value + "@Damage[1d6[fire]]"), KISS())).toBe(false);
    expect(cardMatches(swap(i, i.system.description.value + "@Check[fortitude|dc:20]"), IMPLANT())).toBe(false);
    expect(cardMatches(i, IMPLANT())).toBe(true);
    const w = knightItem();
    expect(cardMatches(w, SHIFT())).toBe(true);
    expect(cardMatches(swap(w, w.system.description.value + "@Check[reflex|dc:20]"), SHIFT())).toBe(false);
    expect(grabSaveEntryFor(swap(w, w.system.description.value.replace("5 feet", "10 feet")), entries)).toBeNull();
    expect(grabSaveEntryFor({ ...w, system: { ...w.system, actions: { value: 2 } } }, entries)).toBeNull();
    expect(cardMatches(i, { ...IMPLANT(), cardKind: "unknown" })).toBe(false);
  });
  it("the validator rejects a malformed entry", () => {
    const bad = (get, mutate) => { const e = structuredClone(get()); mutate(e); return cardProblems(e).join(" "); };
    expect(bad(KISS, () => {})).toBe("");
    expect(bad(IMPLANT, () => {})).toBe("");
    expect(bad(KISS, (e) => { e.cardKind = "other"; })).toMatch(/cardKind/);
    expect(bad(KISS, (e) => { e.states = []; })).toMatch(/states/);
    expect(bad(KISS, (e) => { e.states = ["dead"]; })).toMatch(/states/);
    expect(bad(KISS, (e) => { delete e.exposure; })).toMatch(/exposure/);
    expect(bad(KISS, (e) => { e.save = "will"; })).toMatch(/fortitude/);
    expect(bad(KISS, (e) => { e.card = { text: "x", gmNote: "y" }; })).toMatch(/no card/);
    expect(bad(IMPLANT, (e) => { e.dc = 10; })).toMatch(/no dc/);
    expect(bad(IMPLANT, (e) => { delete e.card; })).toMatch(/card/);
    expect(bad(IMPLANT, (e) => { delete e.exposure; })).toMatch(/implant entry needs exposure/); // #3672
    expect(bad(IMPLANT, (e) => { e.exposure = { affliction: "Xill Eggs", slug: "Bad Slug" }; })).toMatch(/exposure/);
    expect(bad(SHIFT, (e) => { e.exposure = { affliction: "Xill Eggs", slug: "xill-eggs" }; })).toMatch(/no exposure/);
    expect(bad(IMPLANT, (e) => { e.extra = 1; })).toMatch(/unknown field/);
    expect(bad(IMPLANT, (e) => { delete e.variant; })).toMatch(/variant/);
    expect(bad(SHIFT, () => {})).toBe("");
    expect(bad(SHIFT, (e) => { e.states = ["willing"]; })).toMatch(/no states/);
    expect(bad(SHIFT, (e) => { e.targetTraits = ["humanoid"]; })).toMatch(/no targetTraits/);
    expect(bad(SHIFT, (e) => { delete e.card; })).toMatch(/card/);
    expect(bad(SHIFT, (e) => { e.dc = 12; })).toMatch(/no dc/);
  });
});

describe.each([[true], [false]])("who may be kissed or implanted (live shape %s)", (live) => {
  it("the Kiss: an adjacent humanoid that is Paralyzed or Unconscious; a flagged-willing one (live only: the compendium shape has no flag)", () => {
    expect(offered(KISS(), [target({ conditions: ["paralyzed"], live })])).toEqual(["v1"]);
    expect(offered(KISS(), [target({ conditions: ["unconscious"], live })])).toEqual(["v1"]);
    expect(offered(KISS(), [target({ willing: true, live })])).toEqual(live ? ["v1"] : []);
  });
  it("the Kiss: a conscious unflagged humanoid, a non-humanoid and a willing one that is not adjacent are not targets", () => {
    expect(offered(KISS(), [target({ live })])).toEqual([]);
    expect(offered(KISS(), [target({ conditions: ["unconscious"], traits: ["animal"], live })])).toEqual([]);
    expect(offered(KISS(), [target({ willing: true, live })], { adjacent: () => false })).toEqual([]);
    expect(offered(KISS(), [target({ conditions: ["paralyzed"], live })], { adjacent: () => { throw new Error("x"); } })).toEqual([]);
  });
  it("the Kiss: a creature already carrying the disease is not offered again; another affliction does not hide it", () => {
    expect(offered(KISS(), [target({ conditions: ["unconscious"], afflicted: "vargouilles-kiss", live })])).toEqual([]);
    expect(offered(KISS(), [target({ conditions: ["unconscious"], afflicted: "filth-fever-dc14", live })])).toEqual(["v1"]);
  });
  it("the Kiss: a creature whose traits cannot be read is not a target (fails closed)", () => {
    expect(offered(KISS(), [target({ conditions: ["unconscious"], live })], { targetHasTrait: () => { throw new Error("x"); } })).toEqual([]);
  });
  it("Implant: Unconscious, willing or Paralyzed, any creature, adjacent; not one inside its one-day window or with an unreadable window", () => {
    expect(offered(IMPLANT(), [target({ conditions: ["unconscious"], traits: ["animal"], live })])).toEqual(["v1"]);
    expect(offered(IMPLANT(), [target({ conditions: ["paralyzed"], live })])).toEqual(["v1"]);
    expect(offered(IMPLANT(), [target({ willing: true, live })])).toEqual(live ? ["v1"] : []);
    expect(offered(IMPLANT(), [target({ live })])).toEqual([]);
    expect(offered(IMPLANT(), [target({ willing: true, live })], { adjacent: () => false })).toEqual([]);
    expect(offered(IMPLANT(), [target({ conditions: ["unconscious"], live })], { isImmune: () => true })).toEqual([]);
    expect(offered(IMPLANT(), [target({ conditions: ["unconscious"], live })], { isImmune: undefined })).toEqual([]);
  });
  it("Implant (#3672): a creature already carrying the Xill Eggs marker is not offered again; another affliction does not hide it", () => {
    expect(offered(IMPLANT(), [target({ conditions: ["unconscious"], afflicted: "xill-eggs", live })])).toEqual([]);
    expect(offered(IMPLANT(), [target({ conditions: ["unconscious"], afflicted: "filth-fever-dc14", live })])).toEqual(["v1"]);
  });
  it("a defeated one and the user itself are not targets", () => {
    expect(offered(KISS(), [{ ...target({ conditions: ["unconscious"], live }), isDefeated: true }])).toEqual([]);
    expect(cardTargets({ combatant: { ...vargouille, id: "v1" }, entry: IMPLANT(), pool: [target({ conditions: ["unconscious"], live })], deps: deps() })).toEqual([]);
  });
  it("the offer lines name the save and the disease, and the eggs", () => {
    expect(describeGrabSaveOffer(KISS(), "Hero")).toMatch(/Hero.*humanoid.*paralyzed, unconscious or willing.*Fortitude DC 18.*five 2-hour stages.*sunlight/);
    expect(describeGrabSaveOffer(IMPLANT(), "Hero")).toMatch(/Hero.*unconscious, willing or paralyzed.*implants xill eggs.*Xill Eggs.*own save and stages/);
    expect(grabSaveTargets({ combatant: vargouille, entry: KISS(), pool: [target({ willing: true, live })], deps: deps() }).map((t) => t.id)).toEqual(live ? ["v1"] : []);
  });
});

describe.each([[true], [false]])("who may be Warding-Shifted (live shape %s)", (live) => {
  const ally = (over = {}) => target({ type: "npc", live, ...over });
  it("an adjacent ally on the user's own side counts as willing (an NPC needs no flag)", () => {
    for (const e of SHIFTS()) expect(offered(e, [ally()])).toEqual(["v1"]);
  });
  it("a player character on its side needs the willing flag (live only: the compendium shape has no flag)", () => {
    expect(offered(SHIFT(), [target({ type: "character", live })])).toEqual([]);
    expect(offered(SHIFT(), [target({ type: "character", willing: true, live })])).toEqual(live ? ["v1"] : []);
  });
  it("not adjacent, defeated, the user itself and an unreadable adjacency are not targets", () => {
    expect(offered(SHIFT(), [ally()], { adjacent: () => false })).toEqual([]);
    expect(offered(SHIFT(), [ally()], { adjacent: () => { throw new Error("x"); } })).toEqual([]);
    expect(offered(SHIFT(), [ally()], { forcedCell: () => null })).toEqual([]); // #3671: no legal cell, no offer
    expect(offered(SHIFT(), [ally()], { forcedCell: () => { throw new Error("x"); } })).toEqual([]);
    expect(cardTargets({ combatant: vargouille, entry: SHIFT(), pool: [ally()], deps: { ...deps(), forcedCell: undefined } })).toEqual([]); // no reader: fails closed
    expect(offered(SHIFT(), [{ ...ally(), isDefeated: true }])).toEqual([]);
    expect(cardTargets({ combatant: { ...vargouille, id: "v1" }, entry: SHIFT(), pool: [ally()], deps: deps() })).toEqual([]);
  });
  it("an ally needs no legal state: a conscious, unaffected one qualifies; two allies are judged one by one", () => {
    expect(offered(SHIFT(), [ally({ id: "a" }), target({ id: "b", type: "character", live }), ally({ id: "c" })])).toEqual(["a", "c"]);
  });
  it("the offer line names the ally and says the GM moves the tokens", () => {
    expect(describeGrabSaveOffer(SHIFT(), "Squire")).not.toMatch(/GM moves the tokens/);
    expect(describeGrabSaveOffer(SHIFT(), "Squire")).toMatch(/Squire.*adjacent willing ally.*moves an adjacent willing ally 5 feet.*Steps into the space/);
    expect(grabSaveTargets({ combatant: vargouille, entry: SHIFT(), pool: [ally()], deps: deps() }).map((t) => t.id)).toEqual(["v1"]);
  });
});

const item = (name) => ({ name, system: { traits: { value: [] } } });
const runKiss = (t, d) => applyGrabSave({ combatant: vargouille, item: item("Vargouille's Kiss"), entry: KISS(), target: t }, d);
const runImplant = (t, d) => applyGrabSave({ combatant: vargouille, item: item("Implant"), entry: IMPLANT(), target: t }, d);

describe("executing Warding Shift (#3671)", () => {
  const shiftDeps = (over = {}) => ({
    forcedCell: vi.fn(() => ({ from: { gx: 1, gy: 0 }, cell: { gx: 2, gy: 0 }, direction: "east" })),
    shouldStep: vi.fn(() => true),
    moveCreatureTo: vi.fn(async () => true),
    rollSave: vi.fn(), exposeAffliction: vi.fn(), setImmunityUntil: vi.fn(),
    ...over,
  });
  const userTok = { id: "ut" };
  const shiftUser = { ...vargouille, token: userTok };
  const runShift = (t, d) => applyGrabSave({ combatant: shiftUser, item: item("Warding Shift"), entry: SHIFT(), target: { ...t, token: t.token ?? { id: "tt" } } }, d);
  it("moves the ally to the chosen cell and the user into the vacated square, one card, no GM note, no save", async () => {
    const d = shiftDeps();
    const t = { ...target({ type: "npc" }), token: { id: "tt" } };
    const r = await runShift(t, d);
    expect(r).toMatchObject({ performed: true, tone: "success", target: { id: "v1" } });
    expect(r.text).toBe("Vargouille moves v1 5 ft east and Steps into the space it left");
    expect(r.gmNote).toBeUndefined();
    expect(d.moveCreatureTo.mock.calls).toEqual([[t.token, { gx: 2, gy: 0 }], [userTok, { gx: 1, gy: 0 }]]);
    expect(d.rollSave).not.toHaveBeenCalled();
    expect(d.setImmunityUntil).not.toHaveBeenCalled();
  });
  it("the user stays put when the Step would worsen its exposure: only the ally moves", async () => {
    const d = shiftDeps({ shouldStep: vi.fn(() => false) });
    const r = await runShift(target({ type: "npc" }), d);
    expect(d.moveCreatureTo).toHaveBeenCalledTimes(1);
    expect(r.text).toBe("Vargouille moves v1 5 ft east and stays put");
  });
  it("no legal cell (re-read now) spends nothing; a throwing or false write is a GM note naming what did not move, the action spent", async () => {
    expect(await runShift(target({ type: "npc" }), shiftDeps({ forcedCell: () => null }))).toEqual({ performed: false });
    const d = shiftDeps({ moveCreatureTo: vi.fn(async () => false) });
    const r = await runShift(target({ type: "npc" }), d);
    expect(r.performed).toBe(true);
    expect(r.gmNote).toMatch(/v1 could not be moved/);
    expect(d.moveCreatureTo).toHaveBeenCalledTimes(1); // the user never Steps into a square the ally did not leave
    const d2 = shiftDeps({ moveCreatureTo: vi.fn(async () => { throw new Error("locked"); }) });
    expect((await runShift(target({ type: "npc" }), d2)).gmNote).toMatch(/v1 could not be moved/);
  });
  it("a failed user Step after the ally moved is a GM note for the Step only", async () => {
    const mv = vi.fn().mockResolvedValueOnce(true).mockResolvedValueOnce(false);
    const r = await runShift(target({ type: "npc" }), shiftDeps({ moveCreatureTo: mv }));
    expect(r.performed).toBe(true);
    expect(r.gmNote).toMatch(/Vargouille could not Step/);
  });
  it("a player character without the flag is not shifted (nothing spent); with it, it is", async () => {
    expect(await runShift(target({ type: "character" }), shiftDeps())).toEqual({ performed: false });
    expect((await runShift(target({ type: "character", willing: true }), shiftDeps())).performed).toBe(true);
    expect(await runShift({ ...target({ type: "npc" }), isDefeated: true }, shiftDeps())).toEqual({ performed: false });
  });
});

describe("executing them", () => {
  it("the Kiss hands the exposure to the afflictions machinery (which rolls the save) and shows its result", async () => {
    const d = { exposeAffliction: vi.fn(async () => "Vargouille's Kiss begins at stage 1") };
    const t = target({ conditions: ["unconscious"] });
    const r = await runKiss(t, d);
    expect(d.exposeAffliction).toHaveBeenCalledWith(t, "Vargouille's Kiss");
    expect(r).toMatchObject({ performed: true, tone: "success", target: { id: "v1" } });
    expect(r.text).toMatch(/Vargouille kisses v1: Vargouille's Kiss begins at stage 1/);
  });
  it("the Kiss on a flagged-willing creature runs too; one that is no longer legal is not (nothing spent)", async () => {
    const d = { exposeAffliction: vi.fn(async () => "ok") };
    expect((await runKiss(target({ willing: true }), d)).performed).toBe(true);
    const d2 = { exposeAffliction: vi.fn(async () => "ok") };
    expect(await runKiss(target({}), d2)).toEqual({ performed: false });
    expect(d2.exposeAffliction).not.toHaveBeenCalled();
    expect(await applyWillingCard({ combatant: vargouille, item: item("x"), entry: KISS(), target: { ...target({ willing: true }), isDefeated: true } }, d2)).toEqual({ performed: false });
  });
  it("a failing exposure is a GM note naming the save to roll by hand, never a throw", async () => {
    const d = { exposeAffliction: vi.fn(async () => { throw new Error("table unavailable"); }) };
    const r = await runKiss(target({ conditions: ["paralyzed"] }), d);
    expect(r).toMatchObject({ performed: true, tone: "failure" });
    expect(r.gmNote).toMatch(/could not be applied \(table unavailable\).*Fortitude DC 18.*by hand/);
  });
  it("Implant (#3672) exposes the target to Xill Eggs once, records its one-day window, and posts the card with the cure", async () => {
    const d = { setImmunityUntil: vi.fn(async () => {}), exposeAffliction: vi.fn(async () => "failed the save: stage 1") };
    const t = target({ conditions: ["unconscious"] });
    const r = await runImplant(t, d);
    expect(d.exposeAffliction).toHaveBeenCalledTimes(1);
    expect(d.exposeAffliction).toHaveBeenCalledWith(t, "Xill Eggs");
    expect(d.setImmunityUntil).toHaveBeenCalledWith(t, 86400);
    expect(r).toMatchObject({ performed: true, tone: "success", target: { id: "v1" } });
    expect(r.text).toMatch(/Vargouille implants xill eggs in the creature's flesh \(v1\): failed the save: stage 1/);
    expect(r.gmNote).toMatch(/10-minute operation.*Medicine DC 26.*4d6 slashing/);
    expect(r.gmNote).not.toMatch(/the GM rules the gestation/);
  });
  it("Implant (#3672): an exposure that throws is the fallback GM note (hand-rolled save, the cure), the action spent, the window still recorded", async () => {
    const d = { setImmunityUntil: vi.fn(async () => {}), exposeAffliction: vi.fn(async () => { throw new Error("Xill Eggs text changed since review"); }) };
    const r = await runImplant(target({ conditions: ["unconscious"] }), d);
    expect(r).toMatchObject({ performed: true, tone: "failure" });
    expect(r.text).toMatch(/Vargouille implants xill eggs in the creature's flesh/);
    expect(r.gmNote).toMatch(/Xill Eggs exposure could not be applied \(Xill Eggs text changed since review\).*saving throw.*by hand.*Medicine DC 26/);
    expect(d.setImmunityUntil).toHaveBeenCalledTimes(1);
  });
  it("Implant (#3672): a disease-immune target is told it is unaffected through the same exposure result", async () => {
    const d = { setImmunityUntil: vi.fn(async () => {}), exposeAffliction: vi.fn(async () => "unaffected by Xill Eggs") };
    expect((await runImplant(target({ conditions: ["unconscious"] }), d)).text).toMatch(/: unaffected by Xill Eggs$/);
  });
  it("a failing window record adds a GM note; a creature no longer legal is not implanted", async () => {
    const d = { setImmunityUntil: vi.fn(async () => { throw new Error("no clock"); }), exposeAffliction: vi.fn(async () => "ok") };
    expect((await runImplant(target({ willing: true }), d)).gmNote).toMatch(/Medicine DC 26[\s\S]*one-day window could not be recorded/);
    const d2 = { setImmunityUntil: vi.fn(), exposeAffliction: vi.fn() };
    expect(await runImplant(target({}), d2)).toEqual({ performed: false });
    expect(d2.setImmunityUntil).not.toHaveBeenCalled();
    expect(d2.exposeAffliction).not.toHaveBeenCalled();
  });
});
