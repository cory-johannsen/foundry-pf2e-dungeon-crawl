import { describe, it, expect, vi, beforeEach } from "vitest";
import {
  filterDuelOpponents, handleDuelTokenUpdate, stashDuelHp, handleDuelHpChange, runDuelClock, endDuelsFor, endDuelsAtDefeat, DUEL_HP_BEFORE, DUEL_TEMP_BEFORE, DUEL_REVERT,
} from "../scripts/fated-duel-guards.mjs";
import { makeDuel, readDuels, writeDuels } from "../scripts/fated-duel.mjs";
import { noteDamageSource, takeDamageSource, clearDamageSources } from "../scripts/npc-trigger-abilities.mjs";

// #2175 Task 3 and 4: the guards and the clock. Every case runs with plain shapes and live shapes: a Collection of combatants (Map with get/find/filter/contents,
// Combatant#tokenId / #actorId strings), TokenDocument x/y/width/height Numbers in pixels, the updateActor options the system passes (damageTaken), a damage
// ChatMessage with flags.pf2e.context { type, target { actor: "Actor.<id>", token: "Scene.<id>.Token.<id>" } }, speaker { actor, token } bare ids and a ms
// timestamp, and the Doomed condition read through actor.getCondition("doomed").value (verified read-only on the live world 2026-12-13; the live world had no
// active combat or mythic character to read the duel record and the feat from).
const MODULE = "pf2e-dungeon-crawl";
const G = 100;
const NOW_MS = 1_700_000_000_000;

const collection = (arr) => Object.assign(new Map(arr.map((x) => [x.id, x])), { [Symbol.iterator]: () => arr[Symbol.iterator](), filter: (f) => arr.filter(f), find: (f) => arr.find(f), contents: arr });

function mkActor(id, { hp = 50, temp, doomed = 0, live = false } = {}) {
  const cond = { doomed: doomed ? { value: doomed } : null };
  const actor = {
    id, name: id, type: "npc", system: { attributes: { hp: { value: hp, max: 100, ...(temp === undefined ? {} : { temp }) } } },
    update: vi.fn(async () => {}), decreaseCondition: vi.fn(async () => {}),
    getCondition: (slug) => cond[slug] ?? null,
    increaseCondition: vi.fn(async (slug) => { cond[slug] = { value: (cond[slug]?.value ?? 0) + 1 }; }),
    _cond: cond,
  };
  if (live) actor.getActiveTokens = () => [{ id: `tok-${id}` }];
  return actor;
}
const mkC = (id, gx, gy, actor, live) => {
  const token = { id: `tok-${id}`, x: gx * G, y: gy * G, width: 1, height: 1 };
  return { id, name: id, actorId: actor.id, tokenId: token.id, actor, token, isDefeated: false, live };
};
function mkCombat(members, duels = []) {
  const flags = { fatedDuels: duels };
  return {
    id: "k1", round: 1, combatants: collection(members), scene: { id: "s1", grid: { size: G, distance: 5 } },
    getFlag: (m, k) => (m === MODULE ? flags[k] : undefined), setFlag: vi.fn(async (m, k, v) => { if (m === MODULE) flags[k] = v; }),
  };
}
const duelAB = (over = {}) => makeDuel({ a: { id: "ca", actorId: "aa" }, b: { id: "cb", actorId: "ab" }, now: 1000, id: "d1", ...over });

/** a (5,5) and b (8,5) are the duelists, t (20,5) is a third party. */
function world({ live = false, duels = [duelAB()], gm = true } = {}) {
  const [aa, ab, at] = [mkActor("aa", { live }), mkActor("ab", { live }), mkActor("at", { live })];
  const ca = mkC("ca", 5, 5, aa, live), cb = mkC("cb", 8, 5, ab, live), ct = mkC("ct", 20, 5, at, live);
  const combat = mkCombat([ca, cb, ct], duels);
  const post = vi.fn(async () => {});
  const deps = { combat: () => combat, isActiveGm: () => gm, post, now: () => NOW_MS, messages: () => [], worldTime: 1000, userId: "u1" };
  return { combat, ca, cb, ct, aa, ab, at, deps, post };
}
const tokenDoc = (c) => ({ id: c.tokenId, x: c.token.x, y: c.token.y, width: 1, height: 1 });
const msg = (speakerActor, targetActor, ts = NOW_MS - 500) => ({
  timestamp: ts, speaker: { scene: "s1", actor: speakerActor, token: `tok-${speakerActor}`, alias: speakerActor },
  flags: { pf2e: { context: { type: "damage-roll", target: { actor: `Actor.${targetActor}`, token: `Scene.s1.Token.tok-${targetActor}` } } } },
});

beforeEach(() => { clearDamageSources(); vi.spyOn(console, "error").mockImplementation(() => {}); });

describe.each([["plain", false], ["live", true]])("the movement cap (%s shapes)", (_n, live) => {
  it("lets a move that ends 25 ft from the opponent through", () => {
    const w = world({ live });
    expect(handleDuelTokenUpdate(tokenDoc(w.ca), { x: 3 * G, y: 5 * G }, {}, "u1", w.deps)).toBeUndefined();
    expect(w.post).not.toHaveBeenCalled();
  });
  it("cancels a move that ends 35 ft away, with a note", () => {
    const w = world({ live });
    expect(handleDuelTokenUpdate(tokenDoc(w.ca), { x: 1 * G }, {}, "u1", w.deps)).toBe(false);
    expect(w.post).toHaveBeenCalledTimes(1);
    expect(w.post.mock.calls[0][0]).toContain("30 feet");
  });
  it("cancels a teleport 100 ft away, and the other duelist's move too", () => {
    const w = world({ live });
    expect(handleDuelTokenUpdate(tokenDoc(w.ca), { x: 25 * G, y: 5 * G }, { teleport: true }, "u1", w.deps)).toBe(false);
    expect(handleDuelTokenUpdate(tokenDoc(w.cb), { y: 40 * G }, {}, "u1", w.deps)).toBe(false);
  });
  it("leaves a non-duelist's move, a non-move change and a missing duel alone", () => {
    const w = world({ live });
    expect(handleDuelTokenUpdate(tokenDoc(w.ct), { x: 50 * G }, {}, "u1", w.deps)).toBeUndefined();
    expect(handleDuelTokenUpdate(tokenDoc(w.ca), { rotation: 90 }, {}, "u1", w.deps)).toBeUndefined();
    const none = world({ live, duels: [] });
    expect(handleDuelTokenUpdate(tokenDoc(none.ca), { x: 50 * G }, {}, "u1", none.deps)).toBeUndefined();
  });
  it("stops guarding once the record is deleted", async () => {
    const w = world({ live });
    expect(handleDuelTokenUpdate(tokenDoc(w.ca), { x: 50 * G }, {}, "u1", w.deps)).toBe(false);
    await writeDuels(w.combat, []);
    expect(handleDuelTokenUpdate(tokenDoc(w.ca), { x: 50 * G }, {}, "u1", w.deps)).toBeUndefined();
  });
  it("does nothing with no combat, when the other duelist has no token, or on a client that did not start the update", () => {
    const w = world({ live });
    expect(handleDuelTokenUpdate(tokenDoc(w.ca), { x: 50 * G }, {}, "u1", { ...w.deps, combat: () => null })).toBeUndefined();
    w.cb.token = null;
    expect(handleDuelTokenUpdate(tokenDoc(w.ca), { x: 50 * G }, {}, "u1", w.deps)).toBeUndefined();
    const v = world({ live });
    expect(handleDuelTokenUpdate(tokenDoc(v.ca), { x: 50 * G }, {}, "someone-else", { ...v.deps, currentUserId: "u1" })).toBeUndefined();
  });
  it("never throws on a malformed update", () => {
    const w = world({ live });
    expect(handleDuelTokenUpdate(null, { x: 1 }, {}, "u1", w.deps)).toBeUndefined();
    expect(handleDuelTokenUpdate(tokenDoc(w.ca), null, {}, "u1", w.deps)).toBeUndefined();
    expect(handleDuelTokenUpdate(tokenDoc(w.ca), { x: 50 * G }, {}, "u1", { ...w.deps, combat: () => { throw new Error("x"); } })).toBeUndefined();
  });
});

describe.each([["plain", false], ["live", true]])("the damage guard (%s shapes)", (_n, live) => {
  /** `actor` took damage from `before` to `after`; the options carry the stash the preUpdateActor half wrote. */
  const damage = (w, actor, { before = 50, after = 40, options = {}, extra = {} } = {}) => {
    actor.system.attributes.hp.value = after;
    return handleDuelHpChange({ actor, changes: { system: { attributes: { hp: { value: after } } } }, options: { [DUEL_HP_BEFORE]: before, ...options }, deps: { ...w.deps, ...extra } });
  };

  it("keeps damage from the other duelist", async () => {
    const w = world({ live });
    noteDamageSource("aa", { attackerCombatantId: "cb", damageTypes: ["slashing"], kind: "strike" });
    await damage(w, w.aa);
    expect(w.aa.update).not.toHaveBeenCalled();
    expect(w.post).not.toHaveBeenCalled();
  });
  it("reverts damage from a third party (the module's noted source) to the stashed HP, with a note, and leaves the note for the death seam", async () => {
    const w = world({ live });
    noteDamageSource("aa", { attackerCombatantId: "ct", damageTypes: ["fire"], kind: "save" });
    const res = await damage(w, w.aa, { before: 50, after: 30 });
    expect(res).toMatchObject({ reverted: true });
    expect(w.aa.update).toHaveBeenCalledWith({ "system.attributes.hp.value": 50, "system.attributes.hp.temp": 0 }, { [DUEL_REVERT]: true });
    expect(w.post).toHaveBeenCalledTimes(1);
    expect(takeDamageSource("aa")).toMatchObject({ attackerCombatantId: "ct" });
  });
  it("reverts damage a duelist deals to a third party, attributed by the speaker of the damage roll", async () => {
    const w = world({ live });
    await damage(w, w.at, { extra: { messages: () => [msg("aa", "at")] } });
    expect(w.at.update).toHaveBeenCalledWith({ "system.attributes.hp.value": 50, "system.attributes.hp.temp": 0 }, { [DUEL_REVERT]: true });
  });
  it("reverts a third party's damage to a duelist attributed by a damage roll", async () => {
    const w = world({ live });
    await damage(w, w.ab, { extra: { messages: () => [msg("at", "ab")] } });
    expect(w.ab.update).toHaveBeenCalledTimes(1);
  });
  it("keeps damage from the opponent attributed by a damage roll", async () => {
    const w = world({ live });
    await damage(w, w.ab, { extra: { messages: () => [msg("aa", "ab")] } });
    expect(w.ab.update).not.toHaveBeenCalled();
  });
  it("keeps damage with no attributable source (persistent, hazards, falling)", async () => {
    const w = world({ live });
    await damage(w, w.aa);
    expect(w.aa.update).not.toHaveBeenCalled();
    await damage(w, w.aa, { extra: { messages: () => [msg("at", "aa", NOW_MS - 60_000)] } });
    expect(w.aa.update).not.toHaveBeenCalled();
  });
  it("never touches healing or an unchanged HP", async () => {
    const w = world({ live });
    noteDamageSource("aa", { attackerCombatantId: "ct", damageTypes: [], kind: "save" });
    await damage(w, w.aa, { before: 30, after: 50 });
    await damage(w, w.aa, { before: 50, after: 50 });
    expect(w.aa.update).not.toHaveBeenCalled();
  });
  it("reads the system's own damageTaken when no stash exists", async () => {
    const w = world({ live });
    noteDamageSource("aa", { attackerCombatantId: "ct", damageTypes: [], kind: "save" });
    w.aa.system.attributes.hp.value = 35;
    await handleDuelHpChange({ actor: w.aa, changes: { system: { attributes: { hp: { value: 35 } } } }, options: { damageTaken: 15 }, deps: w.deps });
    expect(w.aa.update).toHaveBeenCalledWith({ "system.attributes.hp.value": 50, "system.attributes.hp.temp": 0 }, { [DUEL_REVERT]: true });
  });
  // #2020: temp HP absorbs harm too. Live shape (pf2e 8.7.2 applyDamage): hp.value unchanged, the diff holds only hp.temp, options.damageTaken > 0.
  it("reverts an illegal hit fully absorbed by temp HP: the temp HP is restored and HP is unchanged", async () => {
    const w = world({ live });
    noteDamageSource("aa", { attackerCombatantId: "ct", damageTypes: ["fire"], kind: "save" });
    w.aa.system.attributes.hp.temp = 3; // after the hit: 8 temp HP absorbed 5
    const res = await handleDuelHpChange({ actor: w.aa, changes: { system: { attributes: { hp: { temp: 3 } } } }, options: { damageTaken: 5, [DUEL_HP_BEFORE]: 50, [DUEL_TEMP_BEFORE]: 8 }, deps: w.deps });
    expect(res).toMatchObject({ reverted: true });
    expect(w.aa.update).toHaveBeenCalledWith({ "system.attributes.hp.value": 50, "system.attributes.hp.temp": 8 }, { [DUEL_REVERT]: true });
    expect(w.post).toHaveBeenCalledTimes(1);
  });
  it("an HP hit that also lowered temp HP restores both", async () => {
    const w = world({ live });
    noteDamageSource("aa", { attackerCombatantId: "ct", damageTypes: ["fire"], kind: "save" });
    w.aa.system.attributes.hp.value = 40; w.aa.system.attributes.hp.temp = 0;
    await handleDuelHpChange({ actor: w.aa, changes: { system: { attributes: { hp: { value: 40, temp: 0 } } } }, options: { damageTaken: 15, [DUEL_HP_BEFORE]: 50, [DUEL_TEMP_BEFORE]: 5 }, deps: w.deps });
    expect(w.aa.update).toHaveBeenCalledWith({ "system.attributes.hp.value": 50, "system.attributes.hp.temp": 5 }, { [DUEL_REVERT]: true });
  });
  it("a temp-absorbed hit from the other duelist, a temp raise with no damageTaken, and healing are left alone", async () => {
    const w = world({ live });
    noteDamageSource("aa", { attackerCombatantId: "cb", damageTypes: ["slashing"], kind: "strike" });
    w.aa.system.attributes.hp.temp = 3;
    await handleDuelHpChange({ actor: w.aa, changes: { system: { attributes: { hp: { temp: 3 } } } }, options: { damageTaken: 5, [DUEL_HP_BEFORE]: 50, [DUEL_TEMP_BEFORE]: 8 }, deps: w.deps });
    noteDamageSource("aa", { attackerCombatantId: "ct", damageTypes: [], kind: "save" });
    await handleDuelHpChange({ actor: w.aa, changes: { system: { attributes: { hp: { temp: 9 } } } }, options: { [DUEL_HP_BEFORE]: 50, [DUEL_TEMP_BEFORE]: 3 }, deps: w.deps });
    await handleDuelHpChange({ actor: w.aa, changes: { system: { attributes: { hp: { temp: 9 } } } }, options: { damageTaken: -6 }, deps: w.deps });
    expect(w.aa.update).not.toHaveBeenCalled();
  });
  it("ignores its own revert, an update that does not touch HP, a deleted record, a non-GM client and no combat", async () => {
    const w = world({ live });
    noteDamageSource("aa", { attackerCombatantId: "ct", damageTypes: [], kind: "save" });
    await damage(w, w.aa, { options: { [DUEL_REVERT]: true } });
    await handleDuelHpChange({ actor: w.aa, changes: { name: "x" }, options: { [DUEL_HP_BEFORE]: 50 }, deps: w.deps });
    await damage(w, w.aa, { extra: { isActiveGm: () => false } });
    await damage(w, w.aa, { extra: { combat: () => null } });
    await writeDuels(w.combat, []);
    await damage(w, w.aa);
    expect(w.aa.update).not.toHaveBeenCalled();
    expect(w.post).not.toHaveBeenCalled();
  });
  it("never throws when the revert itself fails", async () => {
    const w = world({ live });
    noteDamageSource("aa", { attackerCombatantId: "ct", damageTypes: [], kind: "save" });
    w.aa.update = vi.fn(async () => { throw new Error("denied"); });
    await expect(damage(w, w.aa)).resolves.toMatchObject({ reverted: false });
  });
});

describe("stashDuelHp temp HP (#2020)", () => {
  it("stashes HP and temp HP for a temp-only hit signalled by damageTaken, and never for a plain temp edit", () => {
    const w = world();
    w.aa.system.attributes.hp.temp = 8;
    const hit = {};
    stashDuelHp(w.aa, { system: { attributes: { hp: { temp: 3 } } } }, hit, { ...w.deps, });
    expect(hit).toEqual({});
    const withDamage = { damageTaken: 5 };
    stashDuelHp(w.aa, { system: { attributes: { hp: { temp: 3 } } } }, withDamage, w.deps);
    expect(withDamage[DUEL_HP_BEFORE]).toBe(50);
    expect(withDamage[DUEL_TEMP_BEFORE]).toBe(8);
  });
});

describe("stashDuelHp", () => {
  it("records the HP before an update that sets HP, only while a duel exists", () => {
    const w = world();
    const options = {};
    stashDuelHp(w.aa, { system: { attributes: { hp: { value: 10 } } } }, options, w.deps);
    expect(options[DUEL_HP_BEFORE]).toBe(50);
    const o2 = {};
    stashDuelHp(w.aa, { name: "x" }, o2, w.deps);
    expect(o2).toEqual({});
    const none = world({ duels: [] });
    const o3 = {};
    stashDuelHp(none.aa, { system: { attributes: { hp: { value: 10 } } } }, o3, none.deps);
    expect(o3).toEqual({});
    stashDuelHp(w.aa, { system: { attributes: { hp: { value: 10 } } } }, undefined, w.deps);
  });
});

describe("filterDuelOpponents", () => {
  it("leaves only the other duelist for a duelist, and the whole list for anyone else", () => {
    const w = world();
    const all = [w.cb, w.ct];
    expect(filterDuelOpponents(w.combat, w.ca, all)).toEqual([w.cb]);
    expect(filterDuelOpponents(w.combat, w.cb, [w.ca, w.ct])).toEqual([w.ca]);
    expect(filterDuelOpponents(w.combat, w.ct, all)).toBe(all);
  });
  it("holds nothing when the other duelist is not among the opponents, and everything once the record is deleted", async () => {
    const w = world();
    expect(filterDuelOpponents(w.combat, w.ca, [w.ct])).toEqual([]);
    await writeDuels(w.combat, []);
    const all = [w.cb, w.ct];
    expect(filterDuelOpponents(w.combat, w.ca, all)).toBe(all);
  });
  it("is safe on junk input", () => {
    expect(filterDuelOpponents(null, null, [1])).toEqual([1]);
    expect(filterDuelOpponents(world().combat, { id: "ca" }, undefined)).toEqual([]);
  });
});

describe.each([["plain", false], ["live", true]])("the doom clock (%s shapes)", (_n, live) => {
  const tick = (w, t) => runDuelClock(w.combat, t, w.deps);
  it("does nothing at 59 s, gives both Doomed 1 at 60 s, still 1 at 90 s, 2 at 120 s", async () => {
    const w = world({ live });
    await tick(w, 1000 + 59);
    expect(w.aa.increaseCondition).not.toHaveBeenCalled();
    await tick(w, 1000 + 60);
    expect(w.aa._cond.doomed.value).toBe(1);
    expect(w.ab._cond.doomed.value).toBe(1);
    expect(w.at.increaseCondition).not.toHaveBeenCalled();
    await tick(w, 1000 + 90);
    expect(w.aa._cond.doomed.value).toBe(1);
    await tick(w, 1000 + 120);
    expect(w.aa._cond.doomed.value).toBe(2);
    expect(w.ab._cond.doomed.value).toBe(2);
    expect(readDuels(w.combat)[0].doomed).toBe(2);
  });
  it("raises nothing twice for the same time, and never lowers a higher Doomed", async () => {
    const w = world({ live });
    w.aa._cond.doomed = { value: 3 };
    await tick(w, 1060);
    await tick(w, 1060);
    expect(w.aa._cond.doomed.value).toBe(3);
    expect(w.ab._cond.doomed.value).toBe(1);
    expect(w.ab.increaseCondition).toHaveBeenCalledTimes(1);
  });
  it("runs two overlapping ticks once", async () => {
    const w = world({ live });
    await Promise.all([tick(w, 1060), tick(w, 1060)]);
    expect(w.aa.increaseCondition).toHaveBeenCalledTimes(1);
  });
  it("ends the record when a duelist is defeated or at 0 HP, without doom", async () => {
    const w = world({ live });
    w.cb.isDefeated = true;
    await tick(w, 1200);
    expect(readDuels(w.combat)).toEqual([]);
    expect(w.aa.increaseCondition).not.toHaveBeenCalled();
    const v = world({ live });
    v.aa.system.attributes.hp.value = 0;
    await tick(v, 1200);
    expect(readDuels(v.combat)).toEqual([]);
  });
  it("does nothing on a client that is not the active GM, with no combat, or when time runs backwards", async () => {
    const w = world({ live });
    await runDuelClock(w.combat, 2000, { ...w.deps, isActiveGm: () => false });
    await runDuelClock(null, 2000, w.deps);
    await tick(w, 500);
    expect(w.aa.increaseCondition).not.toHaveBeenCalled();
  });
  it("a duel whose combatant is gone ends rather than throwing", async () => {
    const w = world({ live, duels: [{ ...duelAB(), bId: "gone" }] });
    await tick(w, 5000);
    expect(readDuels(w.combat)).toEqual([]);
  });
  it("tells the table when the doom comes", async () => {
    const w = world({ live });
    await tick(w, 1060);
    expect(w.post.mock.calls.map((c) => c[0]).join(" ")).toContain("Doomed 1");
  });
});

describe("endDuelsFor and endDuelsAtDefeat", () => {
  it("removes the records naming a combatant and says so; other duels stay", async () => {
    const other = makeDuel({ a: { id: "cx", actorId: "ax" }, b: { id: "cy", actorId: "ay" }, now: 0, id: "d2" });
    const w = world({ duels: [duelAB(), other] });
    expect(await endDuelsFor(w.combat, "ca", w.deps)).toBe(1);
    expect(readDuels(w.combat).map((d) => d.id)).toEqual(["d2"]);
    expect(w.post).toHaveBeenCalledTimes(1);
    expect(await endDuelsFor(w.combat, "ca", w.deps)).toBe(0);
  });
  it("endDuelsAtDefeat reads the combat from the defeated combatant and only acts on the active GM", async () => {
    const w = world();
    w.cb.parent = w.combat;
    await endDuelsAtDefeat(w.cb, { ...w.deps, isActiveGm: () => false });
    expect(readDuels(w.combat)).toHaveLength(1);
    await endDuelsAtDefeat(w.cb, w.deps);
    expect(readDuels(w.combat)).toEqual([]);
  });
  it("is safe on junk and never throws", async () => {
    await expect(endDuelsAtDefeat(null)).resolves.toBeUndefined();
    await expect(endDuelsAtDefeat({ id: "x" }, { isActiveGm: () => true })).resolves.toBeUndefined();
    const w = world();
    w.combat.setFlag = vi.fn(async () => { throw new Error("denied"); });
    await expect(endDuelsFor(w.combat, "ca", w.deps)).resolves.toBe(0);
  });
});
