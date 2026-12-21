import { readFileSync } from "node:fs";
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { setSuspendBrandTable, validateSuspendBrandTable } from "../scripts/suspend-soul.mjs";
import {
  BRAND_FAMILY, BRAND_FLAG, REPENT_FLAG, brandDuration, brandEffectSource, isBranded, brandEntries, executeBrand, setRepentFailed, repentFailed, repentMenuItem,
} from "../scripts/brand-of-impenitent.mjs";
import { adjustmentsFor, applyViewAdjustments, effectAdjustments, summarize } from "../scripts/iwr-adjustments.mjs";
import { actorOf, brandPackEffect, combatOf, liveItem, packItem, pack, MODULE } from "./helpers/suspend-brand-world.mjs";

// #2766 Task 2: Brand of the Impenitent on the REAL pf2e 8.7.2 Balisse item and the REAL pack effect, plain and live-shaped actors.
const table = validateSuspendBrandTable(JSON.parse(readFileSync(new URL("../data/npc-suspend-brand.json", import.meta.url), "utf8"))).entries;
const entry = table.find((e) => e.ability === "brand");
const NOW = 7000;
const DAY = 86400;
const EFFECT_UUID = "Compendium.pf2e.bestiary-effects.Item.BmAw66zEkifSvOtg";

beforeEach(() => {
  setSuspendBrandTable(table);
  globalThis.game = { time: { worldTime: NOW }, users: { activeGM: { isSelf: true } } };
  globalThis.fromUuid = vi.fn(async (uuid) => (uuid === EFFECT_UUID ? { toObject: () => brandPackEffect() } : null));
  vi.spyOn(console, "error").mockImplementation(() => {});
});
afterEach(() => { setSuspendBrandTable(null); vi.restoreAllMocks(); delete globalThis.game; delete globalThis.fromUuid; });

describe("brandDuration: the save degree sets the duration (real text: Critical Success unaffected, Success 1 round, Failure 1 day, Critical Failure unlimited)", () => {
  it.each([
    ["criticalSuccess", null],
    ["success", { value: 1, unit: "rounds", seconds: 6 }],
    ["failure", { value: 1, unit: "days", seconds: DAY }],
    ["criticalFailure", { value: -1, unit: "unlimited", seconds: null }],
  ])("%s", (outcome, expected) => {
    expect(brandDuration(entry, outcome)).toEqual(expected);
  });
  it("an unknown outcome gives no effect", () => {
    expect(brandDuration(entry, "weird")).toBeNull();
    expect(brandDuration(entry, undefined)).toBeNull();
  });
});

describe.runIf(pack.ok)("brandEffectSource (the real pack effect plus the resistance cut)", () => {
  const src = (outcome) => brandEffectSource(brandPackEffect(), { entry, outcome, now: NOW, sourceActorId: "b" });
  it("keeps the pack effect's -1 status penalty to AC and saves and weakness 2 to holy", () => {
    const e = src("failure");
    expect(e.name).toBe("Effect: Brand of the Impenitent");
    expect(e.system.rules).toEqual(brandPackEffect().system.rules);
    expect(e._id).toBeUndefined();
  });
  it("carries the 2-point cut to all resistances as an effect-carried IWR adjustment", () => {
    const e = src("failure");
    expect(e.flags[MODULE].iwrAdjustments).toEqual([{ source: "Brand of the Impenitent", stackKey: "brand-of-the-impenitent", kind: "resistanceReduction", amount: 2, types: "all", appliesTo: "creatures" }]);
    expect(e.flags[MODULE][BRAND_FLAG]).toMatchObject({ sourceActorId: "b" });
  });
  it.each([
    ["success", { value: 1, unit: "rounds", expiry: null }, NOW + 6],
    ["failure", { value: 1, unit: "days", expiry: null }, NOW + DAY],
    ["criticalFailure", { value: -1, unit: "unlimited", expiry: null }, undefined],
  ])("%s: the duration and the stamp", (outcome, duration, stamp) => {
    const e = src(outcome);
    expect(e.system.duration).toMatchObject(duration);
    expect(e.flags[MODULE].iwrAdjustmentsUntil).toBe(stamp);
  });
  it("is not combat-scoped (a day is world time) and not agent-tagged", () => {
    const e = src("failure");
    expect(e.flags[MODULE].endsWithCombat).toBeUndefined();
    expect(e.flags[MODULE].agentSelfEffect).toBeUndefined();
  });
  it("returns null for a critical success", () => {
    expect(src("criticalSuccess")).toBeNull();
  });
});

describe.runIf(pack.ok)("the resistance cut through the IWR machinery", () => {
  const branded = (outcome, extra = {}) => {
    const fx = brandEffectSource(brandPackEffect(), { entry, outcome, now: NOW, sourceActorId: "b" });
    const t = actorOf("t", { type: "character", resistances: [{ type: "fire", value: 5 }, { type: "physical", value: 10 }], effects: [fx], ...extra });
    t.attributes.resistances = [{ type: "fire", value: 5 }, { type: "physical", value: 10 }];
    return t;
  };
  const view = (t, worldTime) => {
    const { combat, who } = combatOf([{ id: "t", actor: t }]);
    return { adj: adjustmentsFor(combat, who("t"), { worldTime }), t };
  };
  it("reduces ALL resistances by 2 while the effect exists, then not after it is deleted", () => {
    const t = branded("failure");
    const { adj } = view(t, NOW + 10);
    expect(summarize(adj, "resistanceReduction", { type: "fire" })).toBe(2);
    const v = applyViewAdjustments(t, adj);
    expect(t.attributes.resistances.map((r) => [r.type, r.value])).toEqual([["fire", 3], ["physical", 8]]);
    v.restore();
    t.itemTypes.effect[0].delete();
    expect(effectAdjustments(t, NOW + 10)).toEqual([]);
  });
  it("a target with no resistances has nothing to cut and no error", () => {
    const t = branded("failure");
    t.attributes.resistances = [];
    const { adj } = view(t, NOW + 10);
    expect(() => applyViewAdjustments(t, adj).restore()).not.toThrow();
  });
  it("does not apply after the stamp (a 1 round Brand whose own expiry has not run yet) or when pf2e marks the effect expired", () => {
    const t = branded("success");
    expect(effectAdjustments(t, NOW + 5)).toHaveLength(1);
    expect(effectAdjustments(t, NOW + 6)).toEqual([]);
    const expired = branded("criticalFailure");
    expired.itemTypes.effect[0].isExpired = true;
    expect(effectAdjustments(expired, NOW + 1)).toEqual([]);
  });
  it("an unlimited Brand never lapses by the clock", () => {
    const t = branded("criticalFailure");
    expect(effectAdjustments(t, NOW + 10 * DAY)).toHaveLength(1);
  });
});

describe.runIf(pack.ok)("the offer (real Balisse Brand of the Impenitent)", () => {
  const real = () => liveItem(packItem("Balisse", "Brand of the Impenitent"));
  const world = ({ squares = 1, repent = true, live = false, uses = 1, effects = [], mutate, remaining = 3 } = {}) => {
    const item = real();
    item.system.frequency.value = uses;
    if (mutate) mutate(item);
    const b = actorOf("b", { name: "Balisse", items: [item], live });
    const t = actorOf("t", { type: "character", live, effects });
    const w = combatOf([{ id: "b", square: 0, actor: b }, { id: "t", square: squares, actor: t, disposition: 1, flags: repent ? { [MODULE]: { [REPENT_FLAG]: true } } : {} }]);
    return { item, b, t, ...w, remaining };
  };
  const offer = (w) => brandEntries(w.combat, w.who("b"), w.item, w.remaining, {});
  it.each([false, true])("is offered only with the repent toggle on, to a creature in the confessor's aura (live shape %s)", async (live) => {
    const [e, ...rest] = await offer(world({ live }));
    expect(rest).toEqual([]);
    expect(e).toMatchObject({ family: BRAND_FAMILY, cost: 2, targetId: "t", affectedIds: ["t"] });
    expect(e.summary).toMatch(/Will DC 26/);
    expect(e.summary).toMatch(/1 round/);
    expect(e.summary).toMatch(/1 day/);
    expect(e.summary).toMatch(/unlimited/);
    expect(e.summary).toMatch(/all its resistances reduced by 2/);
  });
  it("is not offered without the toggle", async () => {
    expect(await offer(world({ repent: false }))).toEqual([]);
  });
  it("is not offered to a creature outside the aura, one already branded, with no use left or fewer than 2 actions", async () => {
    expect(await offer(world({ squares: 5 }))).toEqual([]); // 25 ft, past the 20 ft aura
    const fx = brandEffectSource(brandPackEffect(), { entry, outcome: "failure", now: NOW, sourceActorId: "b" });
    expect(await offer(world({ effects: [fx] }))).toEqual([]);
    expect(await offer(world({ uses: 0 }))).toEqual([]);
    expect(await offer(world({ remaining: 1 }))).toEqual([]);
  });
  it("a drifted text, another holder or another item is null (the caller parses as usual)", async () => {
    expect(await offer(world({ mutate: (i) => { i.system.description.value = i.system.description.value.replace("dc:26", "dc:27"); } }))).toBeNull();
    const other = world();
    other.b.name = "Vanth";
    expect(await offer(other)).toBeNull();
  });
});

// #3278: Brand marks "a creature within their confessor's aura" (pf2e 8.7.2, Balisse; Confessor's Aura is 20 ft); the text has no touch attack and no reach.
// The aura distance is the reviewed entry's auraFeet, and the wall check is the module's aura sight line (`hasLineOfSight`, the same `sightLineClear`
// over `sceneWallBlockedEdges` that `haloBoard` hands the aura helpers as `lineOfEffect`), which dungeon-combat passes as `deps.lineOfSight`.
// UNVERIFIED LIVE (plan Task 1 Step 1, the ops-verifier's read-only query): that helper's answer between two zz tokens with and without a wall.
describe.runIf(pack.ok)("#3278: the whole aura, not only reach", () => {
  const real = () => liveItem(packItem("Balisse", "Brand of the Impenitent"));
  const world = ({ squares = 3, repent = true, defeated = false, branded = false } = {}) => {
    const item = real();
    item.system.frequency.value = 1;
    const fx = branded ? [brandEffectSource(brandPackEffect(), { entry, outcome: "failure", now: NOW, sourceActorId: "b" })] : [];
    const b = actorOf("b", { name: "Balisse", items: [item] });
    const t = actorOf("t", { type: "character", effects: fx });
    const w = combatOf([{ id: "b", square: 0, actor: b }, { id: "t", square: squares, actor: t, disposition: 1, flags: repent ? { [MODULE]: { [REPENT_FLAG]: true } } : {} }]);
    if (defeated) w.who("t").isDefeated = true;
    return { item, ...w };
  };
  const offered = async (w, deps = {}) => (await brandEntries(w.combat, w.who("b"), w.item, 3, deps)).map((e) => e.targetId);
  it("15 ft (outside the 5 ft reach, inside the aura) is offered, exactly auraFeet is offered, 25 ft is not", async () => {
    expect(await offered(world({ squares: 3 }))).toEqual(["t"]);
    expect(await offered(world({ squares: 4 }))).toEqual(["t"]); // 20 ft = entry.auraFeet
    expect(await offered(world({ squares: 5 }))).toEqual([]);
  });
  it("the boundary is the entry's auraFeet, nothing hard-coded: a 30 ft entry offers 25 ft and refuses 35 ft", async () => {
    setSuspendBrandTable(table.map((e) => (e.ability === "brand" ? { ...e, auraFeet: 30 } : e)));
    expect(await offered(world({ squares: 6 }))).toEqual(["t"]);
    expect(await offered(world({ squares: 7 }))).toEqual([]);
  });
  it("a creature in the aura behind a wall (no line of effect) is not offered; the helper is asked with the combat and both tokens", async () => {
    const w = world({ squares: 3 });
    const lineOfSight = vi.fn(() => false);
    expect(await offered(w, { lineOfSight })).toEqual([]);
    expect(lineOfSight).toHaveBeenCalledWith(w.combat, w.who("b").token, w.who("t").token);
    expect(await offered(w, { lineOfSight: () => true })).toEqual(["t"]);
  });
  it("a helper that answers nothing (not a clear yes) does not put the target in line of effect", async () => {
    expect(await offered(world(), { lineOfSight: () => undefined })).toEqual([]);
  });
  it("a throwing helper treats the target as out of line of effect and never throws", async () => {
    expect(await offered(world(), { lineOfSight: () => { throw new Error("boom"); } })).toEqual([]);
  });
  it("still excludes an untoggled, an already branded and a defeated creature, and the user", async () => {
    expect(await offered(world({ repent: false }))).toEqual([]);
    expect(await offered(world({ branded: true }))).toEqual([]);
    expect(await offered(world({ defeated: true }))).toEqual([]);
    const w = world();
    await w.who("b").setFlag(MODULE, REPENT_FLAG, true);
    expect(await offered(w)).toEqual(["t"]);
  });
  it("the offer says the creature is in the aura, not within reach", async () => {
    const [e] = await brandEntries(...(() => { const w = world(); return [w.combat, w.who("b"), w.item, 3, {}]; })());
    expect(e.summary).toMatch(/in the aura/);
    expect(e.summary).not.toMatch(/within reach/);
  });
  it("executeBrand re-reads at execution: a target outside reach but inside the aura is branded; a wall refuses it and spends nothing", async () => {
    const w = world({ squares: 3 });
    const cand = { family: BRAND_FAMILY, itemId: w.item.id, cost: 2, targetId: "t" };
    const walled = await executeBrand(w.combat, w.who("b"), cand, w.item, { rollSave: vi.fn(async () => "failure"), worldTime: () => NOW, lineOfSight: () => false });
    expect(walled.performed).toBe(false);
    expect(w.item.system.frequency.value).toBe(1);
    const ok = await executeBrand(w.combat, w.who("b"), cand, w.item, { rollSave: vi.fn(async () => "failure"), worldTime: () => NOW, lineOfSight: () => true });
    expect(ok.performed).toBe(true);
  });
});

describe.runIf(pack.ok)("executeBrand", () => {
  const real = () => liveItem(packItem("Balisse", "Brand of the Impenitent"));
  const world = () => {
    const item = real();
    item.system.frequency.value = 1;
    const b = actorOf("b", { name: "Balisse", items: [item] });
    const t = actorOf("t", { type: "character", resistances: [{ type: "fire", value: 5 }] });
    const w = combatOf([{ id: "b", square: 0, actor: b }, { id: "t", square: 1, actor: t, flags: { [MODULE]: { [REPENT_FLAG]: true } } }]);
    return { item, b, t, ...w };
  };
  const cand = (w) => ({ family: BRAND_FAMILY, itemId: w.item.id, cost: 2, targetId: "t" });
  const run = (w, outcome) => executeBrand(w.combat, w.who("b"), cand(w), w.item, { rollSave: vi.fn(async () => outcome), worldTime: () => NOW });
  const brandOn = (t) => t.itemTypes.effect.filter((e) => e.flags[MODULE]?.[BRAND_FLAG]);

  it.each([
    ["success", "rounds", 1],
    ["failure", "days", 1],
    ["criticalFailure", "unlimited", -1],
  ])("a %s creates the pack effect with its duration", async (outcome, unit, value) => {
    const w = world();
    const r = await run(w, outcome);
    expect(r.performed).toBe(true);
    const [fx] = brandOn(w.t);
    expect(fx.system.duration).toMatchObject({ unit, value });
    expect(r.text).toMatch(/Will DC 26/);
  });
  it("a critical success leaves the creature unaffected", async () => {
    const w = world();
    const r = await run(w, "criticalSuccess");
    expect(r.performed).toBe(true);
    expect(brandOn(w.t)).toEqual([]);
    expect(r.text).toMatch(/unaffected/);
  });
  it("every use spends the once-per-day frequency and clears the repent toggle", async () => {
    const w = world();
    await run(w, "criticalSuccess");
    expect(w.item.system.frequency.value).toBe(0);
    expect(repentFailed(w.who("t"))).toBe(false);
    expect(await brandEntries(w.combat, w.who("b"), w.item, 3, {})).toEqual([]);
  });
  it("re-checks live: no toggle, outside the aura or already branded is not performed and spends nothing", async () => {
    const w = world();
    await w.who("t").unsetFlag(MODULE, REPENT_FLAG);
    expect((await run(w, "failure")).performed).toBe(false);
    const far = world();
    far.who("t").token.x = 500;
    expect((await run(far, "failure")).performed).toBe(false);
    expect(far.item.system.frequency.value).toBe(1);
    const twice = world();
    await run(twice, "failure");
    await twice.who("t").setFlag(MODULE, REPENT_FLAG, true);
    twice.item.system.frequency.value = 1;
    expect((await run(twice, "failure")).performed).toBe(false);
  });
  it("without the pack effect it is not performed and nothing is spent", async () => {
    globalThis.fromUuid = vi.fn(async () => null);
    const w = world();
    const r = await run(w, "failure");
    expect(r.performed).toBe(false);
    expect(w.item.system.frequency.value).toBe(1);
  });
  it("no save result: the use is spent and the GM resolves it by hand", async () => {
    const w = world();
    const r = await run(w, null);
    expect(r.performed).toBe(true);
    expect(r.gmNote).toMatch(/resolve/i);
    expect(brandOn(w.t)).toEqual([]);
  });
  it("isBranded reads the flag or the pack slug", () => {
    expect(isBranded(actorOf("x", { effects: [{ type: "effect", name: "n", system: { slug: "effect-brand-of-the-impenitent" }, flags: {} }] }))).toBe(true);
    expect(isBranded(actorOf("y"))).toBe(false);
    expect(isBranded(null)).toBe(false);
  });
});

describe("the repent toggle", () => {
  it("sets and clears the flag on the combatant; repentFailed reads a combatant without flags as off", async () => {
    const { who } = combatOf([{ id: "t", actor: actorOf("t") }]);
    const c = who("t");
    expect(repentFailed(c)).toBe(false);
    await setRepentFailed(c, true);
    expect(repentFailed(c)).toBe(true);
    await setRepentFailed(c, false);
    expect(repentFailed(c)).toBe(false);
    expect(repentFailed(null)).toBe(false);
    expect(repentFailed({})).toBe(false);
  });
  it("the combatant context menu entry is GM only and toggles the flag of the combatant it is opened on", async () => {
    const { combat, who } = combatOf([{ id: "t", actor: actorOf("t") }]);
    globalThis.game.combat = { combatants: { get: (id) => who(id) } };
    globalThis.game.user = { isGM: true };
    const item = repentMenuItem();
    expect(item.name).toBe("PF2EDC.Dungeon.Combat.RepentFailedLabel");
    const li = { dataset: { combatantId: "t" } };
    expect(item.condition(li)).toBe(true);
    await item.callback(li);
    expect(repentFailed(who("t"))).toBe(true);
    await item.callback(li);
    expect(repentFailed(who("t"))).toBe(false);
    globalThis.game.user.isGM = false;
    expect(item.condition(li)).toBe(false);
    expect(combat).toBeTruthy();
  });
});
