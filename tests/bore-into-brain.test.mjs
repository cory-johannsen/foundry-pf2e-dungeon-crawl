import { readFileSync } from "node:fs";
import { describe, it, expect, vi } from "vitest";
import Ajv from "ajv";
import { validateGrabSaveTable, grabSaveEntryFor, grabSaveTargets, describeGrabSaveOffer, ABILITIES } from "../scripts/npc-grab-save.mjs";
import { applyGrabSave } from "../scripts/npc-grab-save-apply.mjs";
import { BORE_ABILITY, SPRAY_POLLEN_KEY, boreProblems, boreTargets, applyBoreIntoBrain, thrallNote, fascinatedBySprayPollen } from "../scripts/bore-into-brain.mjs";
import { descriptionHash } from "../scripts/npc-prose-table.mjs";
import { checkPf2eDataDir } from "../tools/lib/pf2e-data-dir.mjs";
import { conditionItem, recordEffect, baseRecord } from "./helpers/ongoing-fixture.mjs";

// #2764: the Yellow Musk Creeper's Bore into Brain (pf2e 8.7.2 pathfinder-bestiary-2) as a reviewed grab-save-table entry. The real item from the
// pack; targets in the live shape (a Set of traits, `actor.size` a string, effects with module flags) beside the compendium shape.
const data = checkPf2eDataDir();
if (!data.ok) throw new Error(data.reason);
const load = (rel) => JSON.parse(readFileSync(new URL(`../${rel}`, import.meta.url), "utf8"));
const raw = load("data/npc-grab-save-abilities.json");
const schema = load("data/schema/npc-grab-save-abilities.schema.json");
const { entries, problems } = validateGrabSaveTable(raw);
const HASH = "0aeac2e09c89dd";
const packItem = () => structuredClone(JSON.parse(readFileSync(`${data.packsDir}/pathfinder-bestiary-2/yellow-musk-creeper.json`, "utf8")).items.find((i) => i.name === "Bore into Brain"));
const ENTRY = () => entries.find((e) => e.ability === BORE_ABILITY);

// A target: live shape (Set traits, size string, getCondition, itemTypes.effect) or the compendium shape (system.traits arrays, no size getter).
function target({ id = "v1", size = "med", traits = ["humanoid"], unconscious = false, fascinated = false, stupefied = 0, live = true, immuneMental = false, bore = null } = {}) {
  const conds = new Map();
  if (unconscious) conds.set("unconscious", conditionItem("unconscious"));
  if (stupefied) conds.set("stupefied", conditionItem("stupefied", stupefied));
  const effects = [];
  if (fascinated) effects.push(recordEffect(baseRecord({ key: SPRAY_POLLEN_KEY, sourceAbility: "Spray Pollen", grants: [{ slug: "fascinated", value: null }] }), { id: "pollen" }));
  if (bore) effects.push({ id: "bore", type: "effect", flags: { "pf2e-dungeon-crawl": { boreIntoBrain: bore } }, setFlag: vi.fn(), update: vi.fn() });
  const actor = {
    id, name: id, itemTypes: { effect: effects }, getCondition: (s) => conds.get(s) ?? null,
    attributes: { immunities: immuneMental ? [{ type: "mental", exceptions: [] }] : [] },
    system: { traits: { size: { value: size }, value: [...traits] } },
    ...(live ? { size, traits: new Set(traits) } : {}),
  };
  return { id, name: id, isDefeated: false, actor };
}
const deps = (over = {}) => ({
  hasCondition: (actor, slug) => !!actor.getCondition(slug),
  inReach: () => true,
  targetHasTrait: (actor, t) => (actor.traits ? actor.traits.has(t) : actor.system.traits.value.includes(t)),
  ...over,
});
const creeper = { id: "cr", name: "Yellow Musk Creeper", actor: {} };
const offered = (pool, over = {}) => boreTargets({ combatant: creeper, entry: ENTRY(), pool, deps: deps(over) }).map((t) => t.id);

describe("the entry", () => {
  it("is in the shipped table: valid against the schema and the validator, pinned to the pack text's hash", () => {
    expect(ABILITIES).toContain(BORE_ABILITY);
    const validate = new Ajv({ allErrors: true, strict: false }).compile(schema);
    expect(validate(raw), JSON.stringify(validate.errors)).toBe(true);
    expect(problems).toEqual([]);
    const item = packItem();
    expect(descriptionHash(item.system.description.value)).toBe(HASH);
    expect(ENTRY()).toMatchObject({ key: "grab-save|bore-into-brain-0aeac2", name: "Bore into Brain", descriptionHash: HASH, save: "fortitude", dc: 18, variant: { cost: 3 }, boreFail: { conditionSlug: "stupefied", failure: 1, criticalFailure: 2, thrallAt: 5 } });
    expect(ENTRY().boreTarget).toEqual({ sizes: ["sm", "med", "lg"], traits: ["humanoid"], states: ["unconscious", "fascinatedBySprayPollen"] });
    expect(grabSaveEntryFor(item, entries)).toBe(ENTRY());
  });
  it("a changed text, DC or name drops it (fails closed)", () => {
    const item = packItem();
    const text = item.system.description.value;
    const swap = (t) => ({ ...item, system: { ...item.system, description: { value: t } } });
    expect(grabSaveEntryFor(swap(text.replace("{Stupefied 2}", "{Stupefied 3}")), entries)).toBeNull();
    expect(grabSaveEntryFor(swap(text.replace("dc:18", "dc:19")), entries)).toBeNull();
    expect(grabSaveEntryFor({ ...item, name: "Bore" }, entries)).toBeNull();
    expect(grabSaveEntryFor({ ...item, system: { ...item.system, actions: { value: 2 } } }, entries)).toBeNull(); // the action cost was reviewed too
    const tampered = entries.map((e) => (e.ability === BORE_ABILITY ? { ...e, dc: 20 } : e));
    expect(grabSaveEntryFor(item, tampered)).toBeNull();
  });
  it("the validator rejects a malformed entry", () => {
    const bad = (mutate) => { const e = structuredClone(ENTRY()); mutate(e); return boreProblems(e).join(" "); };
    expect(bad(() => {})).toBe("");
    expect(bad((e) => { e.boreTarget.sizes = ["gargantuan"]; })).toMatch(/boreTarget/);
    expect(bad((e) => { e.boreFail.thrallAt = 0; })).toMatch(/boreFail/);
    expect(bad((e) => { e.dc = "18"; })).toMatch(/dc/);
    expect(bad((e) => { delete e.variant; })).toMatch(/variant/);
    expect(bad((e) => { e.variant.cost = 4; })).toMatch(/variant/);
    expect(bad((e) => { e.extra = 1; })).toMatch(/unknown field/);
  });
});

describe.each([[true], [false]])("who may be bored into (live shape %s)", (live) => {
  it("an Unconscious Medium humanoid in reach; a Fascinated-by-Spray-Pollen one too (the creeper's record, any source)", () => {
    expect(offered([target({ unconscious: true, live })])).toEqual(["v1"]);
    expect(offered([target({ fascinated: true, live })])).toEqual(["v1"]);
    expect(fascinatedBySprayPollen(target({ fascinated: true, live }).actor)).toBe(true);
  });
  it("sizes: Small, Medium and Large yes; Tiny and Huge no; an unreadable size no", () => {
    for (const size of ["sm", "med", "lg"]) expect(offered([target({ size, unconscious: true, live })])).toEqual(["v1"]);
    for (const size of ["tiny", "huge"]) expect(offered([target({ size, unconscious: true, live })])).toEqual([]);
    const unreadable = target({ unconscious: true, live });
    delete unreadable.actor.size; unreadable.actor.system.traits.size = {};
    expect(offered([unreadable])).toEqual([]);
  });
  it("only a humanoid; a conscious unfascinated one, a defeated one and one out of reach no", () => {
    expect(offered([target({ traits: ["animal"], unconscious: true, live })])).toEqual([]);
    expect(offered([target({ live })])).toEqual([]);
    expect(offered([{ ...target({ unconscious: true, live }), isDefeated: true }])).toEqual([]);
    expect(offered([target({ unconscious: true, live })], { inReach: () => false })).toEqual([]);
    expect(offered([target({ unconscious: true, live })], { inReach: () => { throw new Error("x"); } })).toEqual([]);
  });
  it("a creature immune to the mental trait is not a target; one already at Stupefied 5 is not offered again", () => {
    expect(offered([target({ unconscious: true, immuneMental: true, live })])).toEqual([]);
    expect(offered([target({ unconscious: true, stupefied: 5, live })])).toEqual([]);
    expect(offered([target({ unconscious: true, stupefied: 4, live })])).toEqual(["v1"]);
  });
  it("the offer line names the save, the stupefied steps and the thrall note", () => {
    expect(describeGrabSaveOffer(ENTRY(), "Hero")).toMatch(/Fortitude DC 18.*Stupefied 1 \(critical failure 2\).*Stupefied 5.*yellow musk thrall.*fascination is not ended/);
    expect(grabSaveTargets({ combatant: creeper, entry: ENTRY(), pool: [target({ unconscious: true, live })], deps: deps() }).map((t) => t.id)).toEqual(["v1"]);
  });
});

function runDeps(over = {}) {
  const created = [];
  return { created, d: {
    rollSave: vi.fn(async () => ({ outcome: "failure" })),
    conditionValue: (actor, slug) => Number(actor.getCondition(slug)?.value ?? 0) || 0,
    applyCondition: vi.fn(async () => true),
    createEffect: vi.fn(async (_a, source) => { created.push(source); }),
    rollDamage: vi.fn(), applyDamage: vi.fn(), heal: vi.fn(), kill: vi.fn(), applyEffect: vi.fn(),
    ...over,
  } };
}
const run = (t, d, item = { name: "Bore into Brain", system: { traits: { value: ["manipulate", "mental"] } } }) => applyGrabSave({ combatant: creeper, item, entry: ENTRY(), target: t }, d);

describe.each([[true], [false]])("executing it (live shape %s)", (live) => {
  it("a failure makes it Stupefied 1, a critical failure Stupefied 2; the save is the entry's Fortitude DC 18", async () => {
    const { d } = runDeps();
    const r = await run(target({ unconscious: true, live }), d);
    expect(d.rollSave).toHaveBeenCalledWith(18);
    expect(d.applyCondition).toHaveBeenCalledWith(expect.objectContaining({ id: "v1" }), "stupefied", 1);
    expect(r).toMatchObject({ performed: true, tone: "success" });
    const c = runDeps({ rollSave: vi.fn(async () => ({ outcome: "criticalFailure" })) });
    await run(target({ unconscious: true, live }), c.d);
    expect(c.d.applyCondition).toHaveBeenCalledWith(expect.anything(), "stupefied", 2);
  });
  it("a success or critical success applies nothing", async () => {
    for (const outcome of ["success", "criticalSuccess"]) {
      const { d, created } = runDeps({ rollSave: vi.fn(async () => ({ outcome })) });
      const r = await run(target({ unconscious: true, live }), d);
      expect(d.applyCondition).not.toHaveBeenCalled();
      expect(created).toEqual([]);
      expect(r).toMatchObject({ performed: true });
    }
  });
  it("a later failure raises the value it already has by the degree's amount (a first failure on a creature stupefied from elsewhere does not stack)", async () => {
    const { d } = runDeps();
    await run(target({ unconscious: true, stupefied: 1, bore: { sourceCombatantId: "cr", value: 1 }, live }), d);
    expect(d.applyCondition).toHaveBeenCalledWith(expect.anything(), "stupefied", 2);
    const c = runDeps({ rollSave: vi.fn(async () => ({ outcome: "criticalFailure" })) });
    await run(target({ unconscious: true, stupefied: 2, bore: { sourceCombatantId: "cr", value: 2 }, live }), c.d);
    expect(c.d.applyCondition).toHaveBeenCalledWith(expect.anything(), "stupefied", 4);
    const other = runDeps();
    await run(target({ unconscious: true, stupefied: 2, live }), other.d); // stupefied 2 from elsewhere, no Bore marker: Stupefied 1 changes nothing
    expect(other.d.applyCondition).toHaveBeenCalledWith(expect.anything(), "stupefied", 2);
  });
  it("writes a marker the first time and updates it after", async () => {
    const first = runDeps();
    await run(target({ unconscious: true, live }), first.d);
    expect(first.created[0]).toMatchObject({ name: "Bore into Brain", type: "effect", flags: { "pf2e-dungeon-crawl": { boreIntoBrain: { sourceCombatantId: "cr", value: 1 } } } });
    const t = target({ unconscious: true, stupefied: 1, bore: { sourceCombatantId: "cr", value: 1 }, live });
    const again = runDeps();
    await run(t, again.d);
    expect(again.created).toEqual([]);
    expect(t.actor.itemTypes.effect.find((e) => e.id === "bore").setFlag).toHaveBeenCalledWith("pf2e-dungeon-crawl", "boreIntoBrain", { sourceCombatantId: "cr", value: 2 });
  });
  it("reaching Stupefied 5 posts the thrall note on the card and to the GM; below 5 there is none", async () => {
    const at4 = runDeps();
    const r = await run(target({ unconscious: true, stupefied: 4, bore: { sourceCombatantId: "cr", value: 4 }, live }), at4.d);
    expect(at4.d.applyCondition).toHaveBeenCalledWith(expect.anything(), "stupefied", 5);
    expect(r.text).toMatch(/turned into a yellow musk thrall/);
    expect(r.gmNote).toBe(thrallNote("v1", "Yellow Musk Creeper", 5) + " Replace it with a yellow musk thrall by hand.");
    const below = await run(target({ unconscious: true, stupefied: 2, bore: { sourceCombatantId: "cr", value: 2 }, live }), runDeps().d);
    expect(below.text).not.toMatch(/thrall/);
    expect(below.gmNote).toBeUndefined();
  });
  it("never ends the fascination: the Spray Pollen record and the Fascinated condition are untouched", async () => {
    const t = target({ fascinated: true, live });
    const record = structuredClone(t.actor.itemTypes.effect[0].flags["pf2e-dungeon-crawl"].ongoing);
    const { d } = runDeps();
    await run(t, d);
    expect(t.actor.itemTypes.effect[0].flags["pf2e-dungeon-crawl"].ongoing).toEqual(record);
    expect(t.actor.itemTypes.effect).toHaveLength(1 + 0); // the marker went through createEffect, no deletion
    expect(d.kill).not.toHaveBeenCalled();
  });
  it("re-checks at execution: a target that no longer qualifies spends nothing", async () => {
    const { d } = runDeps();
    expect(await run(target({ live }), d)).toEqual({ performed: false }); // neither unconscious nor fascinated
    expect(await run(target({ size: "huge", unconscious: true, live }), d)).toEqual({ performed: false });
    const immune = await run(target({ unconscious: true, immuneMental: true, live }), d);
    expect(immune.performed).toBe(false);
    expect(d.rollSave).not.toHaveBeenCalled();
  });
  it("an unanswered save spends nothing; a condition that would not apply is a GM note", async () => {
    expect(await run(target({ unconscious: true, live }), runDeps({ rollSave: vi.fn(async () => null) }).d)).toEqual({ performed: false });
    const r = await run(target({ unconscious: true, live }), runDeps({ applyCondition: vi.fn(async () => false) }).d);
    expect(r.gmNote).toMatch(/did not take effect/);
  });
});
