import { readFileSync } from "node:fs";
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import Ajv from "ajv";
import { validateGrabSaveTable, grabSaveEntryFor, grabSaveTargets, describeGrabSaveOffer, setGrabSaveTable } from "../scripts/npc-grab-save.mjs";
import { applyGrabSave } from "../scripts/npc-grab-save-apply.mjs";
import { cardProblems, cardMatches, cardTargets } from "../scripts/willing-card-abilities.mjs";
import { loadAfflictionTable } from "../scripts/afflictions.mjs";
import { descriptionHash } from "../scripts/npc-prose-table.mjs";
import { executeNpcSelfCandidate, grabSaveCandidates } from "../scripts/dungeon-combat.mjs";
import { installGlobals } from "./helpers/feat-execution-fixture.mjs";
import { checkPf2eDataDir } from "../tools/lib/pf2e-data-dir.mjs";
import { conditionItem } from "./helpers/ongoing-fixture.mjs";

// #3698: pf2e 8.7.2 has TWO Vargouilles. The crown-of-the-kobold-king one has "Vargouille's Kiss" (3 actions, #3377); the Agents of Edgewatch one (Pathfinder #157)
// has "Kiss" (1 action, no @Check) and the separate passive disease item "Vargouille Transformation". A by-name lookup returns the Edgewatch one live.
// Items are the REAL pack items; targets are in the live shape (Set traits, conditions through getCondition, affliction marker as an effect item).
const data = checkPf2eDataDir();
if (!data.ok) throw new Error(data.reason);
const MODULE = "pf2e-dungeon-crawl";
const load = (rel) => JSON.parse(readFileSync(new URL(`../${rel}`, import.meta.url), "utf8"));
const raw = load("data/npc-grab-save-abilities.json");
const { entries, problems } = validateGrabSaveTable(raw);
const EDGE = "agents-of-edgewatch-bestiary/book-1-devil-at-the-dreaming-palace/vargouille.json";
const CROWN = "crown-of-the-kobold-king-bestiary/vargouille.json";
const pack = (rel, name) => structuredClone(JSON.parse(readFileSync(`${data.packsDir}/${rel}`, "utf8")).items.find((i) => i.name === name));
const kissItem = () => pack(EDGE, "Kiss");
const transformItem = () => pack(EDGE, "Vargouille Transformation");
const crownKiss = () => pack(CROWN, "Vargouille's Kiss");
const KISS_HASH = "052d4d27966823";
const EDGE_ROW = () => entries.find((e) => e.name === "Kiss" && e.descriptionHash === KISS_HASH);
const CROWN_ROW = () => entries.find((e) => e.name === "Vargouille's Kiss");
const swap = (item, html) => ({ ...item, system: { ...item.system, description: { value: html } } });

describe("the Edgewatch Kiss row", () => {
  it("is in the shipped table, valid against the schema and the validator, pinned to the real item's hash", () => {
    const validate = new Ajv({ allErrors: true, strict: false }).compile(load("data/schema/npc-grab-save-abilities.schema.json"));
    expect(validate(raw), JSON.stringify(validate.errors)).toBe(true);
    expect(problems).toEqual([]);
    expect(descriptionHash(kissItem().system.description.value)).toBe(KISS_HASH);
    expect(EDGE_ROW()).toMatchObject({ key: "grab-save|kiss-052d4d", ability: "willingCard", cardKind: "expose", variant: { cost: 1 }, states: ["paralyzed", "unconscious"], targetTraits: [], exposure: { affliction: "Vargouille Transformation", slug: "vargouille-transformation" } });
    expect(EDGE_ROW().states).not.toContain("willing");
    expect(EDGE_ROW().save).toBeUndefined();
    expect(EDGE_ROW().dc).toBeUndefined();
  });
  it("the crown row is unchanged", () => {
    expect(CROWN_ROW()).toMatchObject({ key: "grab-save|vargouilles-kiss-1ba9f7", cardKind: "vargouilleKiss", descriptionHash: "1ba9f788ed99fa", save: "fortitude", dc: 18, variant: { cost: 3 }, states: ["paralyzed", "unconscious", "willing"], targetTraits: ["humanoid"], exposure: { affliction: "Vargouille's Kiss", slug: "vargouilles-kiss" } });
  });
  it("each real item matches its own row only", () => {
    expect(grabSaveEntryFor(kissItem(), entries)).toBe(EDGE_ROW());
    expect(grabSaveEntryFor(crownKiss(), entries)).toBe(CROWN_ROW());
    expect(cardMatches(kissItem(), CROWN_ROW())).toBe(false);
    expect(cardMatches(crownKiss(), EDGE_ROW())).toBe(false);
  });
  it("a changed text, the name Kiss with another hash, another cost or another name matches nothing", () => {
    const k = kissItem();
    expect(grabSaveEntryFor(swap(k, k.system.description.value.replace("asleep", "awake")), entries)).toBeNull();
    expect(grabSaveEntryFor(swap(k, k.system.description.value + "<p>@Check[fortitude|dc:18]</p>"), entries)).toBeNull();
    expect(grabSaveEntryFor(swap(k, "<p>Anything else.</p>"), entries)).toBeNull();
    expect(grabSaveEntryFor({ ...k, system: { ...k.system, actions: { value: 2 } } }, entries)).toBeNull();
    expect(grabSaveEntryFor({ ...k, name: "Vargouille Kiss" }, entries)).toBeNull();
    expect(grabSaveEntryFor({ ...crownKiss(), name: "Kiss" }, entries)).toBeNull(); // the crown text under the generic name
    // the matcher past the hash: a check or damage enricher in the text, or another cost
    expect(cardMatches(swap(k, k.system.description.value + "@Check[fortitude|dc:18]"), EDGE_ROW())).toBe(false);
    expect(cardMatches(swap(k, k.system.description.value + "@Damage[1d6[fire]]"), EDGE_ROW())).toBe(false);
    expect(cardMatches({ ...k, system: { ...k.system, actions: { value: 3 } } }, EDGE_ROW())).toBe(false);
    expect(cardMatches(k, EDGE_ROW())).toBe(true);
  });
  it("the other Edgewatch and crown items match no grab-save row", () => {
    for (const [rel, name] of [[EDGE, "Shriek"], [EDGE, "Fangs"], [EDGE, "Vargouille Transformation"], [EDGE, "Vargouille Venom"], [CROWN, "Bite"], [CROWN, "Tenacious Wounds"], [CROWN, "Vargouille's Shriek"]]) {
      expect(grabSaveEntryFor(pack(rel, name), entries), name).toBeNull();
    }
  });
  it("the validator rejects a malformed expose entry", () => {
    const bad = (mutate) => { const e = structuredClone(EDGE_ROW()); mutate(e); return cardProblems(e).join(" "); };
    expect(bad(() => {})).toBe("");
    expect(bad((e) => { e.states = ["paralyzed", "willing"]; })).toMatch(/states/);
    expect(bad((e) => { e.states = []; })).toMatch(/states/);
    expect(bad((e) => { delete e.exposure; })).toMatch(/exposure/);
    expect(bad((e) => { e.save = "fortitude"; })).toMatch(/no save/);
    expect(bad((e) => { e.dc = 18; })).toMatch(/no dc/);
    expect(bad((e) => { e.card = { text: "x", gmNote: "y" }; })).toMatch(/no card/);
    expect(bad((e) => { e.variant = { cost: 4 }; })).toMatch(/variant/);
    expect(bad((e) => { e.targetTraits = ["Humanoid"]; })).toMatch(/targetTraits/);
  });
});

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
  ...over,
});
const vargouille = { id: "vg", name: "Vargouille", actor: {} };
const offered = (entry, pool, over = {}) => cardTargets({ combatant: vargouille, entry, pool, deps: deps(over) }).map((t) => t.id);

describe.each([[true], [false]])("who may be kissed by the Edgewatch Vargouille (live shape %s)", (live) => {
  it("an adjacent Paralyzed or Unconscious creature of any kind, no humanoid or willing requirement", () => {
    expect(offered(EDGE_ROW(), [target({ conditions: ["paralyzed"], live })])).toEqual(["v1"]);
    expect(offered(EDGE_ROW(), [target({ conditions: ["unconscious"], live })])).toEqual(["v1"]);
    expect(offered(EDGE_ROW(), [target({ conditions: ["unconscious"], traits: ["animal"], live })])).toEqual(["v1"]);
    expect(offered(EDGE_ROW(), [target({ conditions: ["unconscious"], traits: [], live })])).toEqual(["v1"]);
  });
  it("not an awake creature, not a willing-flagged awake one, not a non-adjacent one, not an unreadable adjacency", () => {
    expect(offered(EDGE_ROW(), [target({ live })])).toEqual([]);
    expect(offered(EDGE_ROW(), [target({ willing: true, live })])).toEqual([]);
    expect(offered(EDGE_ROW(), [target({ conditions: ["paralyzed"], live })], { adjacent: () => false })).toEqual([]);
    expect(offered(EDGE_ROW(), [target({ conditions: ["paralyzed"], live })], { adjacent: () => { throw new Error("x"); } })).toEqual([]);
    expect(offered(EDGE_ROW(), [target({ conditions: ["paralyzed"], live })], { hasCondition: undefined })).toEqual([]);
  });
  it("not a creature already carrying its disease; the crown disease or another one does not hide it", () => {
    expect(offered(EDGE_ROW(), [target({ conditions: ["unconscious"], afflicted: "vargouille-transformation", live })])).toEqual([]);
    expect(offered(EDGE_ROW(), [target({ conditions: ["unconscious"], afflicted: "vargouilles-kiss", live })])).toEqual(["v1"]);
    expect(offered(EDGE_ROW(), [target({ conditions: ["unconscious"], afflicted: "filth-fever-dc14", live })])).toEqual(["v1"]);
  });
  it("the crown row is unaffected: still humanoid only, and the Edgewatch disease does not hide it", () => {
    expect(offered(CROWN_ROW(), [target({ conditions: ["unconscious"], traits: ["animal"], live })])).toEqual([]);
    expect(offered(CROWN_ROW(), [target({ conditions: ["unconscious"], afflicted: "vargouille-transformation", live })])).toEqual(["v1"]);
    expect(offered(CROWN_ROW(), [target({ conditions: ["unconscious"], afflicted: "vargouilles-kiss", live })])).toEqual([]);
  });
  it("the offer line names the disease and the missing save is the disease's", () => {
    const line = describeGrabSaveOffer(EDGE_ROW(), "Hero");
    expect(line).toMatch(/Hero.*adjacent.*paralyzed or unconscious.*Vargouille Transformation/);
    expect(line).not.toMatch(/willing|humanoid|DC 18/);
    expect(grabSaveTargets({ combatant: vargouille, entry: EDGE_ROW(), pool: [target({ conditions: ["paralyzed"], live })], deps: deps() }).map((t) => t.id)).toEqual(["v1"]);
  });
});

const item = (name) => ({ name, system: { traits: { value: [] } } });
const runKiss = (t, d) => applyGrabSave({ combatant: vargouille, item: item("Kiss"), entry: EDGE_ROW(), target: t }, d);
describe("executing the Edgewatch Kiss (unit)", () => {
  it("hands the Edgewatch disease's name to the exposure machinery and shows its result", async () => {
    const d = { exposeAffliction: vi.fn(async () => "Vargouille Transformation begins at stage 1") };
    const t = target({ conditions: ["unconscious"] });
    const r = await runKiss(t, d);
    expect(d.exposeAffliction).toHaveBeenCalledWith(t, "Vargouille Transformation");
    expect(r).toMatchObject({ performed: true, tone: "success", target: { id: "v1" } });
    expect(r.text).toMatch(/Vargouille kisses v1: Vargouille Transformation begins at stage 1/);
  });
  it("a creature no longer Paralyzed or Unconscious, or a willing one, is not kissed (nothing spent)", async () => {
    const d = { exposeAffliction: vi.fn(async () => "ok") };
    expect(await runKiss(target({}), d)).toEqual({ performed: false });
    expect(await runKiss(target({ willing: true }), d)).toEqual({ performed: false });
    expect(d.exposeAffliction).not.toHaveBeenCalled();
  });
  it("a failing exposure is a GM note naming the disease, never a throw", async () => {
    const d = { exposeAffliction: vi.fn(async () => { throw new Error("table unavailable"); }) };
    const r = await runKiss(target({ conditions: ["paralyzed"] }), d);
    expect(r).toMatchObject({ performed: true, tone: "failure" });
    expect(r.gmNote).toMatch(/Vargouille Transformation exposure could not be applied \(table unavailable\).*saving throw.*by hand/);
    expect(r.gmNote).not.toMatch(/undefined|NaN/);
  });
});

describe("the Vargouille Transformation disease row", () => {
  const rows = load("data/npc-afflictions.json");
  const table = loadAfflictionTable(rows, { hashOf: descriptionHash });
  const def = () => table.entries.get("vargouille-transformation");
  it("loads and validates (schema, validator, reviewed hash) and is a separate slug from the crown disease", () => {
    expect(new Ajv({ allErrors: true, strict: false }).compile(load("data/schema/npc-afflictions.schema.json"))(rows)).toBe(true);
    expect(table.disabled).toEqual([]);
    expect(def()).toBeTruthy();
    expect(table.entries.get("vargouilles-kiss")).toBeTruthy();
    expect(def().reviewed.textHash).toBe(descriptionHash(transformItem().system.description.value));
    expect(def().reviewed.sourceText).toBe(transformItem().system.description.value);
    expect(def().reviewed.book).toBe("agents-of-edgewatch-bestiary");
  });
  it("its stage table equals the pack text: Fortitude DC 18; 1d6 hours, 1d6 hours, 1 day, 1d6 hours; stage 5 death; halted in sunlight or a 3rd-rank light", () => {
    const d = def();
    expect(d).toMatchObject({ name: "Vargouille Transformation", traits: ["disease"], save: { type: "fortitude", dc: 18 } });
    expect(d.haltedBy).toEqual([{ kind: "sunlight" }, { kind: "magicalLight", minRank: 3 }]);
    expect(d.stages).toHaveLength(5);
    const dur = d.stages.map((s) => s.durationDice ?? s.duration ?? null);
    expect(dur).toEqual([{ formula: "1d6", unitSeconds: 3600 }, { formula: "1d6", unitSeconds: 3600 }, 86400, { formula: "1d6", unitSeconds: 3600 }, null]);
    expect(d.stages.map((s) => s.outcome ?? null)).toEqual([null, null, null, null, "death"]);
    for (const s of d.stages.slice(0, 4)) expect(s.conditions).toEqual([]); // the pack text names no condition in any stage
    expect(d.stages[1].text).toMatch(/hair falls out/);
    expect(d.stages[2].text).toMatch(/leathery wings.*tentacles.*pointed fangs/);
    expect(d.stages[3].text).toMatch(/vicious and unintelligent shell/);
    expect(d.stages[4].text).toMatch(/head breaks free of the body.*new vargouille/);
  });
  it("each stage's text is quoted from the pack's own text (no invented wording)", () => {
    const src = transformItem().system.description.value.replace(/<[^>]+>/g, " ").replace(/\[\[\/gmr 1d6 #hours\]\]/g, "1d6");
    for (const phrase of ["hair falls out", "ears grow into leathery wings, tentacles sprout on the chin and scalp, and the teeth become long, pointed fangs", "mind regresses to a vicious and unintelligent shell of its former self", "head breaks free of the body (which dies) and becomes a new vargouille"]) expect(src).toContain(phrase);
  });
});

// The whole path: the shipped tables, the real pack items, the module's own exposure machinery.
let outcome;
beforeEach(() => {
  installGlobals();
  setGrabSaveTable(entries);
  outcome = "failure";
  globalThis.Roll = class { constructor(f) { this.f = f; } async evaluate() { this.total = 3; return this; } async toMessage() {} };
  const table = load("data/npc-afflictions.json");
  globalThis.fetch = vi.fn(async (url) => ({ ok: true, json: async () => (String(url).includes("npc-afflictions") ? table : {}) }));
});
afterEach(() => { setGrabSaveTable(null); });

function actorOf(id, { type = "npc", conds = {}, willing = false, traits = [] } = {}) {
  const store = new Map(Object.entries(conds).map(([slug, value]) => [slug, { slug, value, system: {} }]));
  const save = () => ({ roll: vi.fn(async () => { globalThis.game.messages.contents.push({ flags: { pf2e: { context: { outcome } } } }); return { total: 18, dice: [] }; }), dc: { value: 20 } });
  return {
    id, uuid: `Actor.${id}`, type, flags: {}, items: [], itemTypes: { action: [], effect: [], melee: [], condition: [] },
    system: { attributes: { hp: { value: 20, max: 50, temp: 0 }, immunities: [] }, traits: { value: [...traits] } },
    traits: new Set(traits), attributes: { resistances: [], weaknesses: [], immunities: [] },
    getFlag: (scope, key) => (scope === MODULE && key === "willing" && willing ? true : undefined),
    get conditions() { return [...store.values()]; },
    getCondition: (slug) => store.get(slug) ?? null,
    getRollData: () => ({}),
    createEmbeddedDocuments: vi.fn(async () => []),
    saves: { fortitude: save(), will: save(), reflex: save() },
  };
}
let nextId = 0;
function realItem(file, name) {
  const f = JSON.parse(readFileSync(`${data.packsDir}/${file}`, "utf8")).items.find((i) => i.name === name);
  const id = `item${nextId++}`;
  const it = structuredClone(f);
  return { ...it, id, uuid: `Actor.c1.Item.${id}`, slug: null, system: { ...it.system }, toMessage: vi.fn(async () => {}), update: vi.fn(async () => {}) };
}
function withMarkerStore(actor) {
  const made = [];
  actor.createEmbeddedDocuments = vi.fn(async (_type, sources) => sources.map((src, i) => {
    const doc = { id: `aff${made.length + i}`, type: "effect", name: src.name, flags: structuredClone(src.flags ?? {}), system: structuredClone(src.system ?? {}), update: vi.fn(async function (changes) { for (const [k, v] of Object.entries(changes)) { if (k.startsWith(`flags.${MODULE}.`)) { this.flags[MODULE] ??= {}; this.flags[MODULE][k.slice(`flags.${MODULE}.`.length)] = v; } else if (k === "name") this.name = v; } }), delete: vi.fn(async () => {}) };
    made.push(doc);
    actor.itemTypes.effect.push(doc);
    return doc;
  }));
  return made;
}
function world(kiss, others, victims) {
  const actor = actorOf("c1", {});
  actor.items = [kiss, ...others]; actor.itemTypes.action = [kiss, ...others];
  const tok = (c) => ({ id: c.id, name: c.id, isDefeated: false, actor: c.actor, toggleDefeated: vi.fn(async () => {}), token: { x: (c.square ?? 1) * 100, y: 0, width: 1, height: 1, disposition: 1, setFlag: vi.fn(async () => {}), getFlag: () => undefined } });
  const npc = { id: "c1", name: "c1", isDefeated: false, actor, token: { x: 0, y: 0, width: 1, height: 1, disposition: -1 } };
  const flags = { agentTurnState: { combatantId: "c1", round: 2, turn: 0, mapIncrement: 0, actionsRemaining: 3, lastAction: null }, grabs: { c1: { targets: [] } }, abilityRecharge: {} };
  const combat = { round: 2, turn: 0, scene: { grid: { size: 100, distance: 5 } }, combatants: [npc, ...victims.map(tok)], getFlag: (m, k) => (m === MODULE ? flags[k] : undefined), setFlag: vi.fn(async (_m, k, v) => { flags[k] = v; }) };
  combat.turns = combat.combatants;
  return { combat, npc, actor };
}
const victim = (o = {}) => ({ id: "v1", ...(o.square ? { square: o.square } : {}), actor: actorOf("v1", { type: "character", ...o }) });
const offeredIds = async (w, it) => (await grabSaveCandidates(w.combat, w.npc, it)).map((l) => l.target.id);

describe("the Edgewatch Kiss, through executeNpcSelfCandidate", () => {
  it("offered for an adjacent Paralyzed non-humanoid; a failed Fortitude DC 18 save starts the Edgewatch disease marker (not the crown one); not offered again", async () => {
    const kiss = realItem(EDGE, "Kiss");
    const w = world(kiss, [realItem(EDGE, "Vargouille Transformation")], [victim({ conds: { paralyzed: 1 }, traits: ["animal"] })]);
    const v = w.combat.combatants.find((c) => c.id === "v1");
    const made = withMarkerStore(v.actor);
    expect(await offeredIds(w, kiss)).toEqual(["v1"]);
    outcome = "failure";
    const r = await executeNpcSelfCandidate(w.combat, w.npc, { type: "npcSelf", family: "grabSave", itemId: kiss.id, targetId: "v1" });
    expect(r.performed).toBe(true);
    expect(v.actor.saves.fortitude.roll).toHaveBeenCalledTimes(1);
    expect(v.actor.saves.fortitude.roll.mock.calls[0][0].dc.value).toBe(18);
    expect(made).toHaveLength(1);
    expect(made[0].flags[MODULE].affliction).toMatchObject({ slug: "vargouille-transformation" });
    expect(made.some((m) => m.flags[MODULE].affliction.slug === "vargouilles-kiss")).toBe(false);
    expect(await offeredIds(w, kiss)).toEqual([]);
  });
  it("a successful save leaves no disease; an awake or non-adjacent creature, and a willing awake PC, are not offered", async () => {
    const kiss = realItem(EDGE, "Kiss");
    const w = world(kiss, [realItem(EDGE, "Vargouille Transformation")], [victim({ conds: { unconscious: 1 } })]);
    const v = w.combat.combatants.find((c) => c.id === "v1");
    const made = withMarkerStore(v.actor);
    outcome = "success";
    await executeNpcSelfCandidate(w.combat, w.npc, { type: "npcSelf", family: "grabSave", itemId: kiss.id, targetId: "v1" });
    expect(made.filter((m) => m.flags[MODULE].affliction.stage >= 1)).toHaveLength(0);
    expect(await offeredIds(world(kiss, [], [victim({})]), kiss)).toEqual([]);
    expect(await offeredIds(world(kiss, [], [victim({ willing: true })]), kiss)).toEqual([]);
    expect(await offeredIds(world(kiss, [], [victim({ conds: { paralyzed: 1 }, square: 4 })]), kiss)).toEqual([]);
  });
  it("the crown Kiss still runs its own row end to end (crown disease)", async () => {
    const kiss = realItem(CROWN, "Vargouille's Kiss");
    const v0 = victim({ willing: true, traits: ["humanoid"] });
    const w = world(kiss, [], [v0]);
    const v = w.combat.combatants.find((c) => c.id === "v1");
    const made = withMarkerStore(v.actor);
    expect(await offeredIds(w, kiss)).toEqual(["v1"]);
    await executeNpcSelfCandidate(w.combat, w.npc, { type: "npcSelf", family: "grabSave", itemId: kiss.id, targetId: "v1" });
    expect(made[0].flags[MODULE].affliction).toMatchObject({ slug: "vargouilles-kiss" });
  });
});
