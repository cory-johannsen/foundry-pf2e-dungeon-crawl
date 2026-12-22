import { readFileSync } from "node:fs";
import { describe, it, expect, vi } from "vitest";
import Ajv from "ajv";
import { validateGrabSaveTable, grabSaveEntryFor, grabSaveTargets, describeGrabSaveOffer, ABILITIES } from "../scripts/npc-grab-save.mjs";
import { applyGrabSave } from "../scripts/npc-grab-save-apply.mjs";
import { TISSUE_SIPHON_ABILITY, tissueSiphonMatches, tissueSiphonProblems, tissueSiphonTargets, applyTissueSiphon, takingPersistent } from "../scripts/tissue-siphon.mjs";
import { descriptionHash } from "../scripts/npc-prose-table.mjs";
import { checkPf2eDataDir } from "../tools/lib/pf2e-data-dir.mjs";
import { conditionItem } from "./helpers/ongoing-fixture.mjs";

// #3377: the Fleshforged Conformer's Tissue Siphon (pf2e 8.7.2 lost-omens-bestiary) as a reviewed grab-save-table entry. The real item from the pack;
// targets in the live shape (a persistent-damage condition item with system.persistent.damageType, the willing flag through getFlag, getCondition).
const data = checkPf2eDataDir();
if (!data.ok) throw new Error(data.reason);
const load = (rel) => JSON.parse(readFileSync(new URL(`../${rel}`, import.meta.url), "utf8"));
const raw = load("data/npc-grab-save-abilities.json");
const schema = load("data/schema/npc-grab-save-abilities.schema.json");
const { entries, problems } = validateGrabSaveTable(raw);
const HASH = "055fcf79138f4e";
const packItem = () => structuredClone(JSON.parse(readFileSync(`${data.packsDir}/lost-omens-bestiary/impossible-lands/fleshforged-conformer.json`, "utf8")).items.find((i) => i.name === "Tissue Siphon"));
const ENTRY = () => entries.find((e) => e.ability === TISSUE_SIPHON_ABILITY);
const bleed = (type = "bleed") => ({ id: "pd", slug: "persistent-damage", type: "condition", system: { slug: "persistent-damage", persistent: { damageType: type, formula: "1d6" } } });

function target({ id = "v1", willing = false, unconscious = false, persistent = null, drained = 0, hp = 20, live = true } = {}) {
  const conds = new Map();
  if (unconscious) conds.set("unconscious", conditionItem("unconscious"));
  if (drained) conds.set("drained", conditionItem("drained", drained));
  const list = [...conds.values(), ...(persistent ? [bleed(persistent)] : [])];
  const actor = {
    id, name: id, itemTypes: { effect: [], condition: list }, getCondition: (s) => conds.get(s) ?? null,
    system: { attributes: { hp: { value: hp, max: 20 } }, traits: { value: ["humanoid"] } },
    ...(live ? { getFlag: (scope, key) => (scope === "pf2e-dungeon-crawl" && key === "willing" && willing ? true : undefined) } : {}),
  };
  return { id, name: id, isDefeated: false, actor };
}
const deps = (over = {}) => ({ hasCondition: (actor, slug) => !!actor.getCondition(slug), inReach: () => true, ...over });
const conformer = { id: "fc", name: "Fleshforged Conformer", actor: {} };
const offered = (pool, over = {}) => tissueSiphonTargets({ combatant: conformer, entry: ENTRY(), pool, deps: deps(over) }).map((t) => t.id);

describe("the entry", () => {
  it("is in the shipped table: valid against the schema and the validator, pinned to the pack text's hash", () => {
    expect(ABILITIES).toContain(TISSUE_SIPHON_ABILITY);
    const validate = new Ajv({ allErrors: true, strict: false }).compile(schema);
    expect(validate(raw), JSON.stringify(validate.errors)).toBe(true);
    expect(problems).toEqual([]);
    const item = packItem();
    expect(descriptionHash(item.system.description.value)).toBe(HASH);
    expect(ENTRY()).toMatchObject({ key: "grab-save|tissue-siphon-055fcf", name: "Tissue Siphon", descriptionHash: HASH, save: "fortitude", dc: 26, variant: { cost: 1 }, siphon: { conditionSlug: "drained", value: 1, persistentType: "bleed" } });
    expect(grabSaveEntryFor(item, entries)).toBe(ENTRY());
  });
  it("a changed text, DC, cost or name drops it (fails closed)", () => {
    const item = packItem();
    const text = item.system.description.value;
    const swap = (t) => ({ ...item, system: { ...item.system, description: { value: t } } });
    expect(grabSaveEntryFor(swap(text.replace("dc:26", "dc:27")), entries)).toBeNull();
    expect(grabSaveEntryFor(swap(text.replace("dc:26", "dc:26|basic")), entries)).toBeNull();
    expect(grabSaveEntryFor({ ...item, name: "Tissue" }, entries)).toBeNull();
    expect(grabSaveEntryFor({ ...item, system: { ...item.system, actions: { value: 2 } } }, entries)).toBeNull();
    expect(grabSaveEntryFor(item, entries.map((e) => (e.ability === TISSUE_SIPHON_ABILITY ? { ...e, dc: 20 } : e)))).toBeNull();
    expect(tissueSiphonMatches(item, ENTRY())).toBe(true);
    expect(tissueSiphonMatches(swap(text.replace("dc:26", "dc:26|basic")), ENTRY())).toBe(false); // the matcher itself, past the hash: a basic save is not the reviewed one
    expect(tissueSiphonMatches(swap(text + "@Damage[1d6[bleed]]"), ENTRY())).toBe(false);
  });
  it("the validator rejects a malformed entry", () => {
    const bad = (mutate) => { const e = structuredClone(ENTRY()); mutate(e); return tissueSiphonProblems(e).join(" "); };
    expect(bad(() => {})).toBe("");
    expect(bad((e) => { e.save = "will"; })).toMatch(/save must be fortitude/);
    expect(bad((e) => { e.siphon.conditionSlug = "enfeebled"; })).toMatch(/siphon must be/);
    expect(bad((e) => { e.siphon.extra = 1; })).toMatch(/unknown field|siphon must be/);
    expect(bad((e) => { delete e.variant; })).toMatch(/variant/);
    expect(bad((e) => { e.extra = 1; })).toMatch(/unknown field/);
  });
});

describe.each([[true], [false]])("who may be siphoned (live shape %s)", (live) => {
  it("an Unconscious creature in reach; a flagged-willing one (live only: the compendium shape has no flag); one taking persistent bleed damage, awake and unflagged", () => {
    expect(offered([target({ unconscious: true, live })])).toEqual(["v1"]);
    expect(offered([target({ willing: true, live })])).toEqual(live ? ["v1"] : []);
    expect(offered([target({ persistent: "bleed", live })])).toEqual(["v1"]);
  });
  it("a conscious unflagged creature with no bleed is not a target; neither is persistent damage of another type", () => {
    expect(offered([target({ live })])).toEqual([]);
    expect(offered([target({ persistent: "fire", live })])).toEqual([]);
  });
  it("out of reach is not a target, even when willing, unconscious or bleeding; an unreadable reach fails closed", () => {
    const pool = () => [target({ id: "a", willing: true, live }), target({ id: "b", unconscious: true, live }), target({ id: "c", persistent: "bleed", live })];
    expect(offered(pool(), { inReach: () => false })).toEqual([]);
    expect(offered(pool(), { inReach: () => { throw new Error("x"); } })).toEqual([]);
    expect(offered(pool(), { inReach: undefined })).toEqual([]);
  });
  it("a defeated one and the user itself are not targets", () => {
    expect(offered([{ ...target({ unconscious: true, live }), isDefeated: true }])).toEqual([]);
    expect(tissueSiphonTargets({ combatant: { ...conformer, id: "v1" }, entry: ENTRY(), pool: [target({ unconscious: true, live })], deps: deps() })).toEqual([]);
  });
  it("the persistent reader works on a live condition item and an unreadable actor is false", () => {
    expect(takingPersistent(target({ persistent: "bleed", live }).actor, "bleed")).toBe(true);
    expect(takingPersistent(target({ persistent: "fire", live }).actor, "bleed")).toBe(false);
    expect(takingPersistent(null, "bleed")).toBe(false);
  });
  it("the offer line names the save, Drained 1 and the bleed note", () => {
    expect(describeGrabSaveOffer(ENTRY(), "Hero")).toMatch(/Fortitude DC 26.*Drained 1.*persistent bleed damage now$/);
    expect(grabSaveTargets({ combatant: conformer, entry: ENTRY(), pool: [target({ persistent: "bleed", live })], deps: deps() }).map((t) => t.id)).toEqual(["v1"]); // through the family dispatch: only this module reads the bleed state
  });
});

function runDeps(over = {}) {
  return { rollSave: vi.fn(async () => ({ outcome: "failure" })), applyCondition: vi.fn(async () => true), ...over };
}
const item = () => ({ name: "Tissue Siphon", system: { traits: { value: ["manipulate", "occult"] } } });
const run = (t, d) => applyGrabSave({ combatant: conformer, item: item(), entry: ENTRY(), target: t }, d);

describe("executing it", () => {
  it("a failure makes it Drained 1; the save is the entry's Fortitude DC 26", async () => {
    const d = runDeps();
    const r = await run(target({ unconscious: true }), d);
    expect(d.rollSave).toHaveBeenCalledWith(26);
    expect(d.applyCondition).toHaveBeenCalledWith(expect.objectContaining({ id: "v1" }), "drained", 1);
    expect(r).toMatchObject({ performed: true, tone: "success", target: { id: "v1" } });
    expect(r.gmNote).toBeUndefined(); // no persistent bleed: nothing to apply by hand
  });
  it("a critical failure is Drained 1 too (the text gives no heavier degree)", async () => {
    const d = runDeps({ rollSave: vi.fn(async () => ({ outcome: "criticalFailure" })) });
    await run(target({ willing: true }), d);
    expect(d.applyCondition).toHaveBeenCalledWith(expect.anything(), "drained", 1);
  });
  it("a success or critical success applies nothing", async () => {
    for (const outcome of ["success", "criticalSuccess"]) {
      const d = runDeps({ rollSave: vi.fn(async () => ({ outcome })) });
      const r = await run(target({ unconscious: true, persistent: "bleed" }), d);
      expect(d.applyCondition).not.toHaveBeenCalled();
      expect(r).toMatchObject({ performed: true, tone: "failure" });
      expect(r.gmNote).toBeUndefined();
    }
  });
  it("a creature with persistent bleed that fails takes the bleed now through persistent-now (#3600), and no GM note", async () => {
    const d = runDeps({ applyPersistentNow: vi.fn(async () => ({ ticks: [{ type: "bleed", formula: "1d6", taken: 4 }], total: 4 })) });
    const t = target({ unconscious: true, persistent: "bleed" });
    const r = await run(t, d);
    expect(d.applyPersistentNow).toHaveBeenCalledWith(t, { types: ["bleed"] });
    expect(r.text).toMatch(/Drained 1.*takes its persistent bleed damage now \(4\)/);
    expect(r.gmNote).toBeUndefined();
    // a success applies neither the condition nor the bleed
    const ok = runDeps({ rollSave: vi.fn(async () => ({ outcome: "success" })), applyPersistentNow: vi.fn() });
    await run(target({ unconscious: true, persistent: "bleed" }), ok);
    expect(ok.applyPersistentNow).not.toHaveBeenCalled();
  });
  it("a creature without bleed never calls it; a failing or missing tick falls back to the GM note", async () => {
    const none = runDeps({ applyPersistentNow: vi.fn() });
    expect((await run(target({ willing: true }), none)).gmNote).toBeUndefined();
    expect(none.applyPersistentNow).not.toHaveBeenCalled();
    const spy = vi.spyOn(console, "error").mockImplementation(() => {});
    for (const applyPersistentNow of [vi.fn(async () => { throw new Error("x"); }), vi.fn(async () => ({ ticks: [{ type: "bleed", formula: "1d6", taken: 4 }], total: 4, failed: ["fire"] })), vi.fn(async () => ({ ticks: [], total: 0 })), undefined]) {
      const r = await run(target({ unconscious: true, persistent: "bleed" }), runDeps({ applyPersistentNow }));
      expect(r.gmNote).toMatch(/persistent bleed damage now.*isn't the end of its turn.*by hand/);
    }
    spy.mockRestore();
  });
  it("a creature that is already Drained 1 or more keeps its value (the condition step reports false), shown on the card", async () => {
    const d = runDeps({ applyCondition: vi.fn(async () => false) });
    const r = await run(target({ unconscious: true, drained: 2 }), d);
    expect(r.text).toMatch(/already Drained 1 or more \(not lowered\)/);
    expect(r.tone).toBe("failure");
  });
  it("a negated condition and a throwing condition step are reported, never thrown", async () => {
    expect((await run(target({ unconscious: true }), runDeps({ applyCondition: vi.fn(async () => "negated") }))).text).toMatch(/resists the drain/);
    const r = await run(target({ unconscious: true }), runDeps({ applyCondition: vi.fn(async () => { throw new Error("no cond"); }) }));
    expect(r.performed).toBe(true);
    expect(r.gmNote).toMatch(/could not apply Drained 1.*add it by hand/);
  });
  it("the offered state is re-read: a creature that is no longer unconscious, willing or bleeding is not rolled against", async () => {
    const d = runDeps();
    expect(await run(target({}), d)).toEqual({ performed: false });
    expect(d.rollSave).not.toHaveBeenCalled();
    expect(await applyTissueSiphon({ combatant: conformer, item: item(), entry: ENTRY(), target: { ...target({ unconscious: true }), isDefeated: true } }, d)).toEqual({ performed: false });
  });
  it("a null save (nothing rolled) spends nothing", async () => {
    const d = runDeps({ rollSave: vi.fn(async () => null) });
    expect(await run(target({ unconscious: true }), d)).toEqual({ performed: false });
    expect(d.applyCondition).not.toHaveBeenCalled();
  });
});
