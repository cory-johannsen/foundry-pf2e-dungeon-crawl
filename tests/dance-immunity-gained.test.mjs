import { readFileSync } from "node:fs";
import { describe, it, expect, vi, beforeEach } from "vitest";
import { runSaveStep } from "../scripts/hazard-routine-save.mjs";
import { readForcedActions, setForcedActions, clearForcedActions, spendDancingActions, markImmuneNoted } from "../scripts/forced-actions.mjs";
import { validateRoutineTable } from "../scripts/hazard-turn.mjs";
import * as env from "./helpers/hazard-runtime-env.mjs";

// #3763: a creature already dancing (a forcedActions record) that GAINS the Dance of Death's immunity (auditory or mental, or Deafened) keeps dancing with its
// count frozen; the GM gets ONE whisper per dancer per dance at the routine step, with the call that ends that dance. A ruling where the rules are silent
// (Player Core: a temporary immunity "doesn't prevent or end ongoing effects"; pf2e removes nothing when an immunity is gained). Creatures are the LIVE
// shape: an actor flag store behind getFlag/setFlag, prepared `attributes.immunities` as class instances with `type`/`exceptions` (the compendium shape,
// plain objects under system.attributes, is covered too), an unlinked token on the combatant.
const { creature, MODULE_ID } = env;
const ROUTINES = JSON.parse(readFileSync(new URL("../data/hazard-routines.json", import.meta.url), "utf8"));
const STEP = validateRoutineTable(ROUTINES).entries.find((r) => r.name === "Dance Of Death").steps[0];
class Immunity { constructor(type) { this.type = type; this.exceptions = []; } }

function dancer(id, { immunities = [], plainImmunities = null, conditions = [], name = id } = {}) {
  const base = creature(id, name, { mods: { will: 5 }, conditions: [] });
  const store = {};
  const items = conditions.map(([slug, value]) => ({ slug, value, system: { slug, value: { value } } }));
  const actor = Object.assign(base, {
    getFlag: (m, k) => (m === MODULE_ID ? store[k] : undefined),
    setFlag: vi.fn(async (m, k, v) => { store[k] = v; }),
    unsetFlag: vi.fn(async (m, k) => { delete store[k]; }),
    itemTypes: { condition: items, effect: [] },
    store,
  });
  if (plainImmunities) actor.system = { ...actor.system, attributes: { immunities: plainImmunities } };
  else actor.attributes = { immunities: immunities.map((t) => new Immunity(t)) };
  return actor;
}
const combatantOf = (actor) => ({ id: `cb-${actor.id}`, name: actor.name, actor, token: { id: `t-${actor.id}`, x: 0, y: 0, width: 1, height: 1 } });
const HAUNT = { id: "cb-haunt", name: "Dance Of Death", tokenId: "htok-dance", actor: { name: "Dance Of Death" }, token: { id: "htok-dance", x: 0, y: 0, width: 1, height: 1 } };
const withCount = async (actor, count) => { await setForcedActions(actor, { source: "htok-dance", count }); return actor; };
function run(targets, outcomes = {}) {
  const deps = {
    targets, rollSave: vi.fn(async (_c, t) => outcomes[t.actor.id] ?? "failure"), applyDegree: vi.fn(async () => "no effect"), applyBasicSaveDamage: vi.fn(async () => {}),
    getImmunityUntil: () => 0, rollDamage: vi.fn(async (formula, type) => ({ formula, type, total: 35 })), post: vi.fn(async () => {}), whisper: vi.fn(async () => {}),
  };
  return runSaveStep({ id: "c" }, HAUNT, STEP, deps).then(() => deps);
}
beforeEach(() => { env.installGlobals(); });
const text = (deps) => deps.whisper.mock.calls.map((c) => c[0]).join("\n");

describe("a dancer that gained the immunity is noted once", () => {
  it("auditory (live-shaped class instances): one whisper naming the creature, the type and the call that ends the dance; the count stays and the save is not rolled", async () => {
    const pc = await withCount(dancer("pc1", { immunities: ["auditory"] }), 2);
    const deps = await run([combatantOf(pc)]);
    expect(deps.whisper).toHaveBeenCalledTimes(1);
    const t = text(deps);
    expect(t).toContain("pc1 is now immune to auditory");
    expect(t).toContain("keeps dancing");
    expect(t).toContain("Release it by hand if you rule otherwise");
    expect(t).toContain('canvas.scene.tokens.get(&quot;t-pc1&quot;).actor.setFlag(&quot;pf2e-dungeon-crawl&quot;, &quot;forcedActions&quot;, null)'.replace(/&quot;/g, '"'));
    expect(t).not.toContain("unsetFlag");
    expect(deps.rollSave).not.toHaveBeenCalled();
    expect(readForcedActions(pc)).toMatchObject({ count: 2, immuneNoted: true });
  });
  it("mental too, and the compendium shape (plain objects under system.attributes) the same way", async () => {
    const a = await withCount(dancer("a", { immunities: ["mental"] }), 1);
    const b = await withCount(dancer("b", { plainImmunities: [{ type: "auditory", exceptions: [] }] }), 1);
    expect(text(await run([combatantOf(a)]))).toContain("a is now immune to mental");
    expect(text(await run([combatantOf(b)]))).toContain("b is now immune to auditory");
  });
  it("a Deafened dancer is noted the same way (Deafened counts as in the Prelude)", async () => {
    const pc = await withCount(dancer("pc1", { conditions: [["deafened", 1]] }), 2);
    const deps = await run([combatantOf(pc)]);
    expect(deps.whisper).toHaveBeenCalledTimes(1);
    expect(text(deps)).toContain("pc1 is now immune to auditory (Deafened)");
    expect(readForcedActions(pc).count).toBe(2);
    expect(deps.rollSave).not.toHaveBeenCalled();
  });
  it("a second round posts nothing more, and the creature still spends its dance actions with its count frozen", async () => {
    const pc = await withCount(dancer("pc1", { immunities: ["auditory"] }), 2);
    await run([combatantOf(pc)]);
    const second = await run([combatantOf(pc)]);
    expect(second.whisper).not.toHaveBeenCalled();
    const combat = { id: "cmb", round: 2, turn: 0 };
    const stepToward = vi.fn(async () => "moved");
    const r = await spendDancingActions(combat, { id: "cb-pc1", name: "pc1", actor: pc, token: { id: "t-pc1" } }, { isPlayerTurn: () => false, stepToward, nearestOpponent: () => ({ combatant: { name: "foe" }, distanceSquares: 6 }), getTurnState: () => ({ actionsRemaining: 3 }), setTurnState: vi.fn(), lockReactions: vi.fn(async () => true), whisper: vi.fn() });
    expect(r.spent).toBe(2);
    expect(readForcedActions(pc)).toMatchObject({ count: 2, immuneNoted: true });
  });
  it("the memory survives setForcedActions and the turn's spend stamp (each rebuilds the flag from named fields)", async () => {
    const pc = await withCount(dancer("pc1", { immunities: ["auditory"] }), 2);
    await run([combatantOf(pc)]);
    await setForcedActions(pc, { source: "htok-dance", count: 3 });
    expect(readForcedActions(pc)).toMatchObject({ count: 3, immuneNoted: true });
    await spendDancingActions({ id: "cmb", round: 1, turn: 0 }, { id: "cb-pc1", name: "pc1", actor: pc }, { isPlayerTurn: () => true, lockReactions: vi.fn(async () => true), whisper: vi.fn() });
    expect(readForcedActions(pc).spent).toBeTruthy();
    expect(readForcedActions(pc).immuneNoted).toBe(true);
  });
  it("clearing the dance clears the memory, so a later dance notes again", async () => {
    const pc = await withCount(dancer("pc1", { immunities: ["auditory"] }), 2);
    await run([combatantOf(pc)]);
    await clearForcedActions(pc);
    expect(readForcedActions(pc)).toBeNull();
    await withCount(pc, 1);
    expect(readForcedActions(pc).immuneNoted).toBeUndefined();
    expect((await run([combatantOf(pc)])).whisper).toHaveBeenCalledTimes(1);
  });
  it("a world actor (no token) gets the game.actors call", async () => {
    const pc = await withCount(dancer("pc1", { immunities: ["auditory"] }), 1);
    const c = combatantOf(pc);
    c.token = null;
    expect(text(await run([c]))).toContain('game.actors.get("pc1").setFlag("pf2e-dungeon-crawl", "forcedActions", null)');
  });
});

describe("what is left alone", () => {
  it("a creature not dancing, a dancer not immune and a dancer who can still hear are untouched (the save is rolled, no note)", async () => {
    const idle = dancer("idle", { immunities: ["auditory"] }); // immune, no record
    const live = await withCount(dancer("live"), 1); // dancing, not immune
    const deps = await run([combatantOf(idle), combatantOf(live)], { live: "failure" });
    expect(deps.whisper).not.toHaveBeenCalled();
    expect(deps.rollSave).toHaveBeenCalledTimes(1);
    expect(readForcedActions(live).count).toBe(2);
    expect(readForcedActions(idle)).toBeNull();
  });
  it("an unreadable immunity list adds no note and does not throw (it is still treated as not immune)", async () => {
    const pc = await withCount(dancer("pc1"), 1);
    pc.attributes = { immunities: "not a list" };
    const deps = await run([combatantOf(pc)]);
    expect(text(deps)).not.toContain("is now immune");
    expect(deps.rollSave).toHaveBeenCalledTimes(1);
  });
  it("the #3682 immune line still reads as before", async () => {
    const pc = await withCount(dancer("pc1", { immunities: ["auditory"] }), 1);
    const deps = await run([combatantOf(pc)]);
    expect(deps.post).toHaveBeenCalledWith(expect.stringContaining("pc1 is immune to auditory and is unaffected"));
  });
  it("a failing whisper still marks the dance noted and never throws", async () => {
    const pc = await withCount(dancer("pc1", { immunities: ["auditory"] }), 1);
    const deps = { targets: [combatantOf(pc)], rollSave: vi.fn(), applyDegree: vi.fn(), applyBasicSaveDamage: vi.fn(), getImmunityUntil: () => 0, post: vi.fn(async () => {}), whisper: vi.fn(async () => { throw new Error("x"); }) };
    await expect(runSaveStep({ id: "c" }, HAUNT, STEP, deps)).resolves.toBeDefined();
    expect(readForcedActions(pc).immuneNoted).toBe(true);
  });
});

describe("the record's memory", () => {
  it("markImmuneNoted keeps every other field (source, count, kind, fraction, spent)", async () => {
    const pc = await withCount(dancer("pc1"), 2);
    await spendDancingActions({ id: "cmb", round: 1, turn: 0 }, { id: "cb-pc1", name: "pc1", actor: pc }, { isPlayerTurn: () => true, lockReactions: vi.fn(async () => true), whisper: vi.fn() });
    const before = readForcedActions(pc);
    await markImmuneNoted(pc);
    expect(readForcedActions(pc)).toEqual({ ...before, immuneNoted: true });
  });
  it("markImmuneNoted on a creature with no record writes nothing", async () => {
    const pc = dancer("pc1");
    await markImmuneNoted(pc);
    expect(pc.setFlag).not.toHaveBeenCalled();
  });
});

describe("wiring", () => {
  it("the lang keys exist", () => {
    const lang = JSON.parse(readFileSync(new URL("../lang/en.json", import.meta.url), "utf8"));
    for (const k of ["Note", "Call"]) expect(lang[`PF2EDC.Hazard.DanceImmune.${k}`], k).toBeTruthy();
  });
});

// #3763 (live item 3, 2026-12-26): a plain Deafened dancer got no note live. The Deafened condition in the LIVE shape is a ConditionPF2e ITEM (a class
// instance whose `slug` is a prototype getter, so it is not an own key), found through `actor.conditions` (a Collection: `values()`) and
// `actor.itemTypes.condition`; an unlinked token's actor, the record written by the module's own writer.
describe("a Deafened dancer (live shape) is noted through the production path", () => {
  class ConditionItem { constructor(slug) { this._slug = slug; this.type = "condition"; this.system = { slug, value: { isValued: false, value: null } }; } get slug() { return this._slug; } }
  class ConditionCollection extends Map { bySlug(slug) { return [...this.values()].filter((c) => c.slug === slug); } }
  const deafenedDancer = (id, { viaCollection = true, viaItemTypes = true } = {}) => {
    const actor = dancer(id);
    const item = new ConditionItem("deafened");
    actor.itemTypes = { condition: viaItemTypes ? [item] : [], effect: [] };
    actor.conditions = new ConditionCollection(viaCollection ? [["c1", item]] : []);
    delete actor.getCondition;
    return actor;
  };
  it.each([["both the collection and itemTypes", {}], ["the collection only", { viaItemTypes: false }], ["itemTypes only", { viaCollection: false }]])("one 'auditory (Deafened)' note, %s", async (_l, opts) => {
    const pc = await withCount(deafenedDancer("pcd", opts), 3);
    const deps = await run([combatantOf(pc)]);
    expect(deps.whisper).toHaveBeenCalledTimes(1);
    expect(text(deps)).toContain("pcd is now immune to auditory (Deafened)");
    expect(deps.rollSave).not.toHaveBeenCalled();
    expect(readForcedActions(pc)).toMatchObject({ count: 3, immuneNoted: true });
  });
});

describe("the note's exits are traced (console.info, once per creature and exit)", () => {
  it("names 'no record', 'already noted' and 'neither immune nor Deafened' so a missing note can be told apart", async () => {
    const info = vi.spyOn(console, "info").mockImplementation(() => {});
    const noRec = dancer("tr-norec", { immunities: ["auditory"] }); // immune but no record
    await run([combatantOf(noRec)]);
    const noted = await withCount(dancer("tr-noted", { immunities: ["auditory"] }), 2);
    await run([combatantOf(noted)]);
    await run([combatantOf(noted)]);
    const plain = await withCount(dancer("tr-plain"), 2);
    await run([combatantOf(plain)]);
    await run([combatantOf(plain)]);
    const lines = info.mock.calls.map((c) => String(c[0]));
    info.mockRestore();
    expect(lines.filter((l) => l.includes("tr-norec") && l.includes("it has no forcedActions record"))).toHaveLength(1);
    expect(lines.filter((l) => l.includes("tr-noted") && l.includes("noting"))).toHaveLength(1);
    expect(lines.filter((l) => l.includes("tr-noted") && l.includes("already noted"))).toHaveLength(1);
    expect(lines.filter((l) => l.includes("tr-plain") && l.includes("neither immune nor Deafened"))).toHaveLength(1);
  });
});
