import { describe, it, expect, vi } from "vitest";
import { readFileSync } from "node:fs";
import { endOngoingRecord } from "../scripts/ongoing-schedule.mjs";
import { endFascinatedOnHostile, isLuringCrySource, fascinatedCardLine } from "../scripts/fascinated-ends.mjs";

// #3297: the native Fascinated condition ends when a creature attacks the carrier or one of its allies (pf2e conditions/fascinated.json:
// "This condition ends if a creature uses hostile actions against you or any of your allies"). Luring Cry's own attacks keep its record's rule.
const MODULE = "pf2e-dungeon-crawl";

/** A combatant whose (unlinked, synthetic) actor carries the native Fascinated condition ITEM, read live through getCondition. */
function mk(id, { fascinated = false, records = [], side = "foe", token = true } = {}) {
  const conditions = fascinated ? [{ id: `cond-${id}`, slug: "fascinated", system: { slug: "fascinated" } }] : [];
  const effects = records.map((record, i) => ({ id: `eff-${id}-${i}`, flags: { [MODULE]: { ongoing: record } } }));
  const actor = {
    id: `act-${id}`, isToken: true, conditions, effects,
    itemTypes: { effect: effects },
    getCondition: vi.fn((slug) => conditions.find((c) => c.slug === slug) ?? null),
    decreaseCondition: vi.fn(async (slug) => { const i = conditions.findIndex((c) => c.slug === slug); if (i >= 0) conditions.splice(i, 1); }),
  };
  return { id, side, actor, token: token ? { id: `tok-${id}` } : null, isDefeated: false };
}

/** Deps as combat-leaves-4.mjs builds them, over fakes. `ended` collects what endRecord took out. */
function depsFor(all, { entries = {} } = {}) {
  const ended = [];
  return {
    ended,
    alliesOf: (c) => all.filter((o) => o.id !== c.id && o.side === c.side && o.token),
    removeFascinated: vi.fn(async (actor) => actor.decreaseCondition("fascinated", { forceRemove: true })),
    endRecord: vi.fn(async (_combat, carrier, effect, record) => {
      ended.push(record.key);
      const i = carrier.actor.effects.indexOf(effect);
      if (i >= 0) carrier.actor.effects.splice(i, 1);
      const c = carrier.actor.conditions.findIndex((x) => x.slug === "fascinated");
      if (c >= 0) carrier.actor.conditions.splice(c, 1);
    }),
    entryByKey: (key) => entries[key] ?? null,
  };
}
const asCollection = (arr) => Object.assign(Object.create({ [Symbol.iterator]: function* () { yield* arr; } }), { contents: arr, filter: (f) => arr.filter(f), get: (id) => arr.find((c) => c.id === id) });
const luringRecord = (src) => ({ key: "luring", sourceAbility: "Luring Cry", sourceCombatantId: src, grants: [{ slug: "fascinated", value: null }], grantedItemIds: ["cond-v1"], outcome: "failure", attacked: { failure: "free", criticalFailure: "free" } });

describe.each([["a plain array", (a) => a], ["a Collection-like", asCollection]])("endFascinatedOnHostile (#3297), combatants as %s", (_n, wrap) => {
  const board = (extra = {}) => {
    const v = mk("v1", { fascinated: true, ...extra.v });
    const ally = mk("ally", { fascinated: false, ...extra.ally });
    const foe = mk("foe", { side: "pc" });
    const other = mk("other", { side: "pc" });
    const all = [v, ally, foe, other];
    return { v, ally, foe, other, all, combat: { combatants: wrap(all) }, deps: depsFor(all, extra.deps) };
  };
  it("an attack on the Fascinated creature ends it", async () => {
    const b = board();
    const out = await endFascinatedOnHostile(b.combat, b.v, "foe", b.deps);
    expect(out.endedIds).toEqual(["v1"]);
    expect(b.v.actor.getCondition("fascinated")).toBeNull();
  });
  it("an attack on an ALLY of the Fascinated creature ends it", async () => {
    const b = board();
    const out = await endFascinatedOnHostile(b.combat, b.ally, "foe", b.deps);
    expect(out.endedIds).toEqual(["v1"]);
    expect(b.v.actor.getCondition("fascinated")).toBeNull();
  });
  it("an attack on an unrelated creature (the other side) does not", async () => {
    const b = board();
    const out = await endFascinatedOnHostile(b.combat, b.other, "foe", b.deps);
    expect(out.endedIds).toEqual([]);
    expect(b.v.actor.getCondition("fascinated")).toBeTruthy();
  });
  it("the Fascinated creature's own attack on its ally never ends its OWN condition (never against itself)", async () => {
    const b = board();
    const out = await endFascinatedOnHostile(b.combat, b.ally, "v1", b.deps);
    expect(out.endedIds).toEqual([]);
    expect(b.v.actor.getCondition("fascinated")).toBeTruthy();
  });
  it("an attacker that is itself Fascinated still counts against a THIRD creature's ally but never against itself", async () => {
    const b = board({ ally: { fascinated: true } });
    // ally (fascinated) attacks v1 (fascinated): v1 ends, ally (the attacker) does not
    const out = await endFascinatedOnHostile(b.combat, b.v, "ally", b.deps);
    expect(out.endedIds).toEqual(["v1"]);
    expect(b.ally.actor.getCondition("fascinated")).toBeTruthy();
  });
  it("a GM-applied Fascinated (no module record) ends on the first hostile act", async () => {
    const b = board();
    expect(b.v.actor.itemTypes.effect).toEqual([]);
    await endFascinatedOnHostile(b.combat, b.v, "foe", b.deps);
    expect(b.deps.endRecord).not.toHaveBeenCalled();
    expect(b.v.actor.decreaseCondition).toHaveBeenCalledTimes(1);
    expect(b.v.actor.decreaseCondition).toHaveBeenCalledWith("fascinated", { forceRemove: true });
  });
  it("a Luring Cry victim: the leucrotta's attack on a DIFFERENT victim leaves this one Fascinated and its record intact", async () => {
    const entries = {};
    const b = board({ v: { records: [luringRecord("foe")] }, deps: { entries } });
    b.foe.side = "pc"; // the leucrotta
    const out = await endFascinatedOnHostile(b.combat, b.ally, "foe", b.deps); // attacks an ALLY of v1: not v1, so the specific rule keeps v1
    expect(out.endedIds).toEqual([]);
    expect(b.v.actor.getCondition("fascinated")).toBeTruthy();
    expect(b.v.actor.effects).toHaveLength(1);
    expect(b.deps.endRecord).not.toHaveBeenCalled();
  });
  it("the leucrotta's attack on THIS victim is left to the record's own attacked rule (the general handler does nothing)", async () => {
    const b = board({ v: { records: [luringRecord("foe")] } });
    const out = await endFascinatedOnHostile(b.combat, b.v, "foe", b.deps);
    expect(out.endedIds).toEqual([]);
    expect(b.v.actor.getCondition("fascinated")).toBeTruthy();
  });
  it("ANOTHER creature's attack on a Luring Cry victim ends the condition and the record", async () => {
    const b = board({ v: { records: [luringRecord("foe")] } });
    const out = await endFascinatedOnHostile(b.combat, b.v, "other", b.deps);
    expect(out.endedIds).toEqual(["v1"]);
    expect(b.deps.ended).toEqual(["luring"]);
    expect(b.v.actor.getCondition("fascinated")).toBeNull();
    expect(b.v.actor.effects).toHaveLength(0);
  });
  it("a record the table owns (entryByKey) with an attacked rule also keeps its specific rule for its own source", async () => {
    const rec = { key: "ongoing|x", sourceAbility: "Spray Pollen", sourceCombatantId: "foe", grants: [{ slug: "fascinated", value: null }], outcome: "criticalFailure" };
    const b = board({ v: { records: [rec] }, deps: { entries: { "ongoing|x": { attacked: { by: "anyone", failure: "free", criticalFailure: "keep" } } } } });
    const out = await endFascinatedOnHostile(b.combat, b.v, "foe", b.deps);
    expect(out.endedIds).toEqual([]);
    expect(b.v.actor.getCondition("fascinated")).toBeTruthy();
  });
  it("a record that did NOT grant Fascinated does not exempt the attacker's hit from the general rule", async () => {
    const rec = { key: "curse", sourceAbility: "Other", sourceCombatantId: "foe", grants: [{ slug: "stupefied", value: 1 }], attacked: { failure: "free" } };
    const b = board({ v: { records: [rec] } });
    const out = await endFascinatedOnHostile(b.combat, b.v, "foe", b.deps);
    expect(out.endedIds).toEqual(["v1"]);
    expect(b.deps.endRecord).not.toHaveBeenCalled(); // not a record that granted Fascinated: the condition alone is removed
    expect(b.v.actor.getCondition("fascinated")).toBeNull();
  });
  it("a sustained-effect Fascinated already removed by the effect's own path is not removed twice", async () => {
    const b = board();
    b.v.actor.conditions.length = 0; // endSustainedOnTarget took the condition away first
    const out = await endFascinatedOnHostile(b.combat, b.v, "foe", b.deps);
    expect(out.endedIds).toEqual([]);
    expect(b.v.actor.decreaseCondition).not.toHaveBeenCalled();
  });
  it("two Fascinated carriers (the victim and an ally) are each removed exactly once", async () => {
    const b = board({ ally: { fascinated: true } });
    const out = await endFascinatedOnHostile(b.combat, b.v, "foe", b.deps);
    expect(out.endedIds.sort()).toEqual(["ally", "v1"]);
    expect(b.v.actor.decreaseCondition).toHaveBeenCalledTimes(1);
    expect(b.ally.actor.decreaseCondition).toHaveBeenCalledTimes(1);
  });
  it("an attacker that cannot be matched (null) ends the victim's and allies' Fascinated on the attack signal alone", async () => {
    const b = board({ ally: { fascinated: true } });
    const out = await endFascinatedOnHostile(b.combat, b.v, null, b.deps);
    expect(out.endedIds.sort()).toEqual(["ally", "v1"]);
  });
  it("a troop victim (a token-less combatant that is not in anyone's alliesOf) still resolves, and its Fascinated allies are found through the carrier's own allies", async () => {
    const troop = mk("troop", { side: "foe", token: false });
    const b = board();
    b.all.push(troop);
    const deps = depsFor(b.all);
    const out = await endFascinatedOnHostile(b.combat, troop, "foe", deps);
    expect(out.endedIds).toEqual(["v1"]); // v1 is on the troop's side: found via alliesOf(troop)
  });
  it("a Fascinated TROOP carrier (token-less, so in nobody's alliesOf) is freed when an ally on its side is attacked", async () => {
    const troop = mk("troop", { side: "foe", token: false, fascinated: true });
    const b = board();
    b.all.push(troop);
    const out = await endFascinatedOnHostile({ combatants: wrap(b.all) }, b.ally, "foe", depsFor(b.all));
    expect(out.endedIds).toContain("troop");
  });
  it("a record's own endRecord that took the condition leaves nothing for removeFascinated (once, not twice)", async () => {
    const b = board({ v: { records: [luringRecord("foe")] } });
    await endFascinatedOnHostile(b.combat, b.v, "other", b.deps);
    expect(b.deps.endRecord).toHaveBeenCalledTimes(1);
    expect(b.deps.removeFascinated).not.toHaveBeenCalled();
  });
  it("the reason names the creature, or its ally, that was attacked", async () => {
    const own = board({ v: { records: [luringRecord("foe")] } });
    await endFascinatedOnHostile(own.combat, own.v, "other", own.deps);
    expect(own.deps.endRecord.mock.calls[0][4]).toBe("the creature was attacked");
    const ally = board({ v: { records: [luringRecord("foe")] } });
    await endFascinatedOnHostile(ally.combat, ally.ally, "other", ally.deps);
    expect(ally.deps.endRecord.mock.calls[0][4]).toBe("its ally was attacked");
  });
  it("a record recognised only by its grantedItemIds (no grants list) is ended through endRecord", async () => {
    const rec = { key: "k", sourceAbility: "X", sourceCombatantId: "foe", grantedItemIds: ["cond-v1"], outcome: "failure" };
    const b = board({ v: { records: [rec] } });
    await endFascinatedOnHostile(b.combat, b.v, "other", b.deps);
    expect(b.deps.endRecord).toHaveBeenCalledTimes(1);
  });
  it("never throws: a failing remove or a missing combat returns what it could", async () => {
    const b = board();
    b.deps.removeFascinated = vi.fn(async () => { throw new Error("boom"); });
    const spy = vi.spyOn(console, "error").mockImplementation(() => {});
    await expect(endFascinatedOnHostile(b.combat, b.v, "foe", b.deps)).resolves.toEqual({ endedIds: [] });
    await expect(endFascinatedOnHostile(null, null, "foe", b.deps)).resolves.toEqual({ endedIds: [] });
    await expect(endFascinatedOnHostile(b.combat, b.v, "foe", undefined)).resolves.toEqual({ endedIds: [] });
    spy.mockRestore();
  });
});

describe("isLuringCrySource (#3297)", () => {
  it("true only for a carrier holding a Fascinated-granting record from the attacker that has an attacked rule", () => {
    const v = mk("v1", { fascinated: true, records: [luringRecord("foe")] });
    expect(isLuringCrySource(v, "foe", {})).toBe(true);
    expect(isLuringCrySource(v, "other", {})).toBe(false);
    expect(isLuringCrySource(v, null, {})).toBe(false);
    expect(isLuringCrySource(mk("v2", { fascinated: true }), "foe", {})).toBe(false);
    const ownerless = mk("v3", { fascinated: true, records: [{ ...luringRecord(undefined), sourceCombatantId: null }] });
    expect(isLuringCrySource(ownerless, null, {})).toBe(false); // an unmatched attacker is nobody's source
  });
});

describe("wiring (#3297)", () => {
  const src = readFileSync(new URL("../scripts/combat-leaves-4.mjs", import.meta.url), "utf8");
  const handler = src.slice(src.indexOf("export async function handleAttackEndsCompulsion"), src.indexOf("export async function handleAttackEndsCompulsion") + 2500);
  it("handleAttackEndsCompulsion calls endFascinatedOnHostile once, after the sustained loop, before handleOngoingAttack, and no longer removes the condition inline", () => {
    expect(handler).not.toMatch(/decreaseCondition\("fascinated"/);
    const loop = handler.indexOf("entriesEndedByAttack");
    const general = handler.indexOf("endFascinatedOnHostile(");
    const ongoing = handler.indexOf("handleOngoingAttack(");
    expect(loop).toBeGreaterThan(-1);
    expect(general).toBeGreaterThan(loop);
    expect(ongoing).toBeGreaterThan(general);
    expect(handler.match(/endFascinatedOnHostile\(/g)).toHaveLength(1);
    expect(handler).toMatch(/endRecord: endOngoingRecord,/); // a granting record ends through the ongoing path, not a bare condition removal
  });
  it("the new module imports nothing from the combat core", () => {
    const mod = readFileSync(new URL("../scripts/fascinated-ends.mjs", import.meta.url), "utf8");
    expect([...mod.matchAll(/^import .* from "(.+)"/gm)].map((m) => m[1])).not.toContain("./dungeon-combat.mjs");
    expect(mod).not.toMatch(/combat-leaves|combat-primitives/);
  });
  it("the card line says what the module sees and what is the GM's call", () => {
    expect(fascinatedCardLine).toBe("Fascinated ends when a creature attacks it or an ally or damages it; other hostile acts are the GM's call.");
  });
});

describe("endOngoingRecord (#3297)", () => {
  it("drops the record's condition-expiry entries, deletes the effect and the condition it granted, and posts the line", async () => {
    const flags = { npcAbilityExpiry: [{ targetId: "v1", source: "Luring Cry" }, { targetId: "v1", source: "Other" }] };
    const combat = { getFlag: (_m, k) => flags[k], setFlag: vi.fn(async (_m, k, v) => { flags[k] = v; }) };
    const deleted = [];
    const actor = { id: "a", name: "Victim", items: { get: (id) => ({ id }) }, deleteEmbeddedDocuments: vi.fn(async (_t, ids) => { deleted.push(...ids); }), getCondition: () => null };
    globalThis.ChatMessage = { create: vi.fn(async () => {}) };
    await endOngoingRecord(combat, { id: "v1", actor }, { id: "eff1" }, { sourceAbility: "Luring Cry", grantedItemIds: ["cond-v1"], grants: [] }, "its ally was attacked");
    expect(flags.npcAbilityExpiry).toEqual([{ targetId: "v1", source: "Other" }]);
    expect(deleted).toEqual(["eff1", "cond-v1"]);
    expect(globalThis.ChatMessage.create.mock.calls[0][0].content).toMatch(/Luring Cry on <strong>Victim<\/strong> ends \(its ally was attacked\)/);
  });
});
