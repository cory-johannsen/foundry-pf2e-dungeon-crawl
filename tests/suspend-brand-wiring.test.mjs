import { readFileSync } from "node:fs";
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { computeNpcSelfEntries, executeNpcSelfCandidate } from "../scripts/dungeon-combat.mjs";
import { computeReadyNpcAbilities } from "../scripts/combat-leaves-3.mjs";
import { buildNpcSelfVocabulary, buildNpcSelfCandidates } from "../scripts/agent-candidates.mjs";
import { validateSuspendBrandTable, setSuspendBrandTable, registerSuspendHooks, installSuspendHealingWrapper, suspensionsOn } from "../scripts/suspend-soul.mjs";
import { repentFailed, REPENT_FLAG, BRAND_FLAG } from "../scripts/brand-of-impenitent.mjs";
import { adjustmentsFor, applyViewAdjustments } from "../scripts/iwr-adjustments.mjs";
import { installGlobals } from "./helpers/feat-execution-fixture.mjs";
import { actorOf, brandPackEffect, combatOf, foundryUpdate, liveItem, makeHooks, packItem, pack, MODULE } from "./helpers/suspend-brand-world.mjs";
import { readScriptText } from "./helpers/combat-source.mjs";

// #2766 wiring: the REAL Quintessivore and Balisse items (pf2e 8.7.2) through the real offer (computeNpcSelfEntries / buildNpcSelfVocabulary /
// buildNpcSelfCandidates), the real executor (executeNpcSelfCandidate), the real reviewed table, the real guard hooks, the real applyDamage wrapper and
// the real IWR adjustment layer. Only Foundry (actors, the save roll, the compendium lookup) is faked. Written BEFORE the wiring.
const load = (rel) => JSON.parse(readFileSync(new URL(`../${rel}`, import.meta.url), "utf8"));
const read = (rel) => readScriptText(new URL(`../${rel}`, import.meta.url), "utf8");
const TABLE = validateSuspendBrandTable(load("data/npc-suspend-brand.json")).entries;
const EFFECT_UUID = "Compendium.pf2e.bestiary-effects.Item.BmAw66zEkifSvOtg";
const hasPack = pack.ok;

let willOutcomes;
beforeEach(() => {
  installGlobals();
  setSuspendBrandTable(TABLE);
  willOutcomes = {};
  globalThis.game.time.worldTime = 1000;
  globalThis.game.users = { activeGM: { isSelf: true } };
  globalThis.fromUuid = vi.fn(async (uuid) => (uuid === EFFECT_UUID ? { toObject: () => brandPackEffect() } : null));
});
afterEach(() => { setSuspendBrandTable(null); vi.restoreAllMocks(); });

const withWill = (actor) => {
  actor.saves = { will: { dc: { value: 20 }, roll: vi.fn(async () => { globalThis.game.messages.contents.push({ flags: { pf2e: { context: { outcome: willOutcomes[actor.id] ?? "failure" } } } }); return { total: 18, dice: [] }; }) } };
  return actor;
};
const turnFlags = { agentTurnState: { combatantId: "q", round: 2, turn: 0, mapIncrement: 0, actionsRemaining: 3, lastAction: null }, abilityRecharge: {} };

describe.runIf(hasPack)("Quintessivore: Suspend Soul through the real offer, executor, guard and healing wrapper", () => {
  const world = ({ dying = 3, square = 2 } = {}) => {
    const item = liveItem(packItem("Quintessivore", "Suspend Soul"));
    const q = actorOf("q", { name: "Quintessivore", hp: 180, max: 180, items: [item] });
    const t = withWill(actorOf("t", { type: "character", hp: 0, dying }));
    const w = combatOf([{ id: "q", square: 0, actor: q }, { id: "t", square, actor: t, disposition: 1 }], { flags: turnFlags });
    return { item, q, t, ...w };
  };
  const cand = (w) => ({ type: "npcSelf", family: "suspendSoul", itemId: w.item.id, targetId: "t", cost: 1 });

  it("is offered for a dying creature in range, with a candidate through the vocabulary, and is NOT also offered as a report-only save", async () => {
    const w = world();
    const entries = (await computeNpcSelfEntries(w.combat, w.who("q"), 3)).filter((e) => e.family === "suspendSoul");
    expect(entries).toHaveLength(1);
    const vocabulary = buildNpcSelfVocabulary({ npcSelfEntries: entries, turnState: null });
    const candidate = buildNpcSelfCandidates({ npcSelfVocabulary: vocabulary, picks: [{ type: "npcSelf", slug: "suspend-soul", targetId: "t" }] }).find((c) => c.family === "suspendSoul");
    expect(candidate).toMatchObject({ itemId: w.item.id, targetId: "t", cost: 1 });
    expect(computeReadyNpcAbilities(w.combat, w.who("q"), [w.who("t")]).readySingleTargetAbilities.map((a) => a.name)).not.toContain("Suspend Soul");
    expect((await computeNpcSelfEntries(world({ dying: 0 }).combat, world({ dying: 0 }).who("q"), 3)).filter((e) => e.family === "suspendSoul")).toEqual([]);
  });

  it("a failed Will save freezes the target; damage, a rest and a non-magical heal do not move HP or dying; a magical heal rolls a new save", async () => {
    const w = world();
    const r = await executeNpcSelfCandidate(w.combat, w.who("q"), cand(w));
    expect(r.performed).toBe(true);
    expect(suspensionsOn(w.t, 1001)).toHaveLength(1);

    const hooks = makeHooks();
    registerSuspendHooks(hooks, { isActiveGm: () => true });
    await foundryUpdate(hooks, w.t, { system: { attributes: { hp: { value: 0 } } } }, { damageTaken: 12 });
    await foundryUpdate(hooks, w.t, { system: { attributes: { hp: { value: 40 } } } }, {});
    expect(w.t.system.attributes.hp.value).toBe(0);
    expect(hooks.callSync("preUpdateItem", w.t.dyingItem(), { system: { value: { value: 4 } } }, {}, "u1")).toBe(false);

    const original = vi.fn(async function () { return "applied"; });
    const documentClass = { prototype: { applyDamage: original } };
    installSuspendHealingWrapper({ documentClass, whisper: vi.fn(), rollSave: async () => ({ outcome: willOutcomes.t === "success" ? "success" : "failure" }) });
    const spell = { type: "spell", system: { traits: { value: ["healing", "vitality"], traditions: ["divine"] } } };
    const wrapped = documentClass.prototype.applyDamage;
    expect(await wrapped.call(w.t, { damage: -20, item: spell })).toBe(w.t); // failed new save: blocked
    expect(original).not.toHaveBeenCalled();
    expect(suspensionsOn(w.t, 1001)).toHaveLength(1);
    willOutcomes.t = "success";
    expect(await wrapped.call(w.t, { damage: -20, item: spell })).toBe("applied"); // passed: the effect ends, the heal goes through
    expect(suspensionsOn(w.t, 1001)).toEqual([]);
    await foundryUpdate(hooks, w.t, { system: { attributes: { hp: { value: 20 } } } }, { damageTaken: -20 });
    expect(w.t.system.attributes.hp.value).toBe(20);
  });

  it("a successful save leaves the target alone", async () => {
    const w = world();
    willOutcomes.t = "criticalSuccess";
    const r = await executeNpcSelfCandidate(w.combat, w.who("q"), cand(w));
    expect(r.performed).toBe(true);
    expect(suspensionsOn(w.t, 1001)).toEqual([]);
  });
});

describe.runIf(hasPack)("Balisse: Brand of the Impenitent through the real offer, executor and IWR layer", () => {
  const world = ({ repent = true } = {}) => {
    const item = liveItem(packItem("Balisse", "Brand of the Impenitent"));
    item.system.frequency.value = 1;
    const b = actorOf("b", { name: "Balisse", hp: 145, max: 145, items: [item] });
    const t = withWill(actorOf("t", { type: "character", resistances: [{ type: "fire", value: 5 }] }));
    t.attributes.resistances = [{ type: "fire", value: 5 }];
    const w = combatOf([{ id: "b", square: 0, actor: b }, { id: "t", square: 1, actor: t, disposition: 1, flags: repent ? { [MODULE]: { [REPENT_FLAG]: true } } : {} }], { flags: { ...turnFlags, agentTurnState: { ...turnFlags.agentTurnState, combatantId: "b" } } });
    return { item, b, t, ...w };
  };
  const cand = (w) => ({ type: "npcSelf", family: "brand", itemId: w.item.id, targetId: "t", cost: 2 });

  it("is offered only with the repent toggle, and is not a report-only save either", async () => {
    const off = world({ repent: false });
    expect((await computeNpcSelfEntries(off.combat, off.who("b"), 3)).filter((e) => e.family === "brand")).toEqual([]);
    const on = world();
    expect((await computeNpcSelfEntries(on.combat, on.who("b"), 3)).filter((e) => e.family === "brand")).toHaveLength(1);
  });

  it("a failed Will save brands the target for a day: the pack effect, all resistances down 2, the use spent, the toggle cleared, then no longer offered", async () => {
    const w = world();
    const r = await executeNpcSelfCandidate(w.combat, w.who("b"), cand(w));
    expect(r.performed).toBe(true);
    const fx = w.t.itemTypes.effect.find((e) => e.flags[MODULE]?.[BRAND_FLAG]);
    expect(fx.name).toBe("Effect: Brand of the Impenitent");
    expect(fx.system.duration).toMatchObject({ unit: "days", value: 1 });
    expect(w.item.system.frequency.value).toBe(0);
    expect(repentFailed(w.who("t"))).toBe(false);
    const adj = adjustmentsFor(w.combat, w.who("t"), { worldTime: 1100 });
    const view = applyViewAdjustments(w.t, adj);
    expect(w.t.attributes.resistances.map((x) => [x.type, x.value])).toEqual([["fire", 3]]);
    view.restore();
    await fx.delete();
    expect(adjustmentsFor(w.combat, w.who("t"), { worldTime: 1100 })).toEqual([]);
    await w.who("t").setFlag(MODULE, REPENT_FLAG, true);
    expect((await computeNpcSelfEntries(w.combat, w.who("b"), 3)).filter((e) => e.family === "brand")).toEqual([]); // once per day: the use is spent
  });
});

describe("the wiring lines are present", () => {
  it("module.mjs registers the hooks, the wrapper and the repent menu entry; the combat core offers and dispatches both families; the report-only save skips Suspend Soul", () => {
    const mod = read("scripts/module.mjs");
    expect(mod).toMatch(/safeRegister\("registerSuspendHooks"/);
    expect(mod).toMatch(/safeRegister\("installSuspendHealingWrapper"/);
    expect(mod).toMatch(/items\.push\(repentMenuItem\(\)\)/);
    const core = read("scripts/dungeon-combat.mjs");
    expect(core).toMatch(/suspendSoulEntries\(combat, combatant, item, actionsRemaining\)/);
    expect(core).toMatch(/brandEntries\(combat, combatant, item, actionsRemaining, costScaledDeps\(\)\)/);
    expect(core).toMatch(/candidate\.family === SUSPEND_SOUL_FAMILY\) return executeSuspendSoul/);
    expect(core).toMatch(/candidate\.family === BRAND_FAMILY\) return executeBrand/);
    expect(read("scripts/combat-leaves-3.mjs")).toMatch(/suspendBrandEntryFor\(combatant\.actor, item, getSuspendBrandTable\(\)\)\) continue/);
    expect(load("lang/en.json")["PF2EDC.Dungeon.Combat.RepentFailedLabel"]).toBeTruthy();
  });
});
