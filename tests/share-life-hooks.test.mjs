import { describe, it, expect, vi, beforeEach } from "vitest";
import { readFileSync } from "node:fs";
import { registerBondHooks, guardiansBondedTo } from "../scripts/bond-lifecycle.mjs";
import { stashShareLifeHp, handleShareLifeHpChange, SHARE_LIFE_BEFORE, SHARE_LIFE_REVERT, SHARE_LIFE_GUARDIAN } from "../scripts/share-life.mjs";
import { checkPf2eDataDir, resolvePf2eDataDir } from "../tools/lib/pf2e-data-dir.mjs";

// #2359: Share Life while bonded, driven through the REAL registration (registerBondHooks) by an actor.update double that fires preUpdateActor and
// updateActor the way Foundry 14 + pf2e 8.7.2 do. RECORDED DEVIATION D1 (owner, 2026-12-14): the split is of the damage that LANDED on the host after its own IWR.
//
// Live shapes (pf2e.mjs 8.7.2, read from the system source):
//  - ActorPF2e#applyDamage (~33860-33930): calculateHealthDelta puts temp HP first, sets `system.attributes.hp.value` (clamped 0..max) and `.temp`, and
//    `this.update(updates, { damageTaken: totalApplied })` on ANY actor (NPC or PC, owned or not); totalApplied includes the temp HP absorbed and is not clamped
//    to the remaining HP (a hit of 20 on 6 HP gives damageTaken 20).
//  - ActorPF2e#_preUpdate (#e, ~34228) sets options.damageTaken from the HP change ONLY for actors with a player owner, and only when it is not already set,
//    so a GM's direct HP edit on an unowned NPC carries no damageTaken (the stashed net drop is the source there).
//  - Hooks are called with the SAME options object in preUpdateActor and updateActor, and the actor in updateActor is already updated.
const { packsDir } = resolvePf2eDataDir();
const havePack = checkPf2eDataDir().ok;
const REAL = [
  ["Chakanaj", "night-of-the-gray-death-bestiary/chakanaj.json", "Bond with Host"],
  ["Tattoo Guardian", "pathfinder-bestiary-3/tattoo-guardian.json", "Bond with Ward"],
  ["Thorn Guardian", "strength-of-thousands-bestiary/book-6-shadows-of-the-ancients/thorn-guardian.json", "Bond with Ward"],
];
const MODULE = "pf2e-dungeon-crawl";
const expand = (changes) => {
  const out = {};
  for (const [k, v] of Object.entries(changes)) {
    if (!k.includes(".")) { out[k] = v; continue; }
    const parts = k.split(".");
    let o = out;
    parts.slice(0, -1).forEach((p) => { o = o[p] ??= {}; });
    o[parts.at(-1)] = v;
  }
  return out;
};

let hooks;
let whispers;
let updates;
function fakeHooks() {
  const reg = {};
  return { reg, on: (name, fn) => { (reg[name] ??= []).push(fn); } };
}

/** An actor double: update() runs pf2e's #e, the preUpdateActor hooks, applies, then awaits the updateActor hooks; applyDamage mirrors calculateHealthDelta. */
function makeActor(id, { hp = 100, max = 100, temp = 0, playerOwned = false, type = "npc", bond = null } = {}) {
  const flags = bond ? { bond } : {};
  const actor = {
    id, name: id, type, hasPlayerOwner: playerOwned, statuses: new Set(),
    system: { attributes: { hp: { value: hp, max, temp } } },
    getFlag: (m, k) => (m === MODULE ? flags[k] : undefined),
    unsetFlag: vi.fn(async (m, k) => { if (m === MODULE) delete flags[k]; }),
    flags,
    tokens: [],
    getActiveTokens: () => actor.tokens,
  };
  actor.update = vi.fn(async (data, options = {}) => {
    const changes = expand(data);
    updates.push({ id, changes: structuredClone(changes), options });
    const before = actor.system.attributes.hp.value;
    const newValue = changes.system?.attributes?.hp?.value;
    if (!options.damageTaken && actor.hasPlayerOwner && before && typeof newValue === "number" && newValue !== before) options.damageTaken = -1 * (newValue - before);
    for (const fn of hooks.reg.preUpdateActor ?? []) if (fn(actor, changes, options, "u1") === false) return actor;
    Object.assign(actor.system.attributes.hp, changes.system?.attributes?.hp ?? {});
    for (const fn of hooks.reg.updateActor ?? []) await fn(actor, changes, options, "u1");
    return actor;
  });
  /** pf2e applyDamage after IWR: `landed` is the delta (negative heals). */
  actor.takeLanded = async (landed) => {
    const hpObj = actor.system.attributes.hp;
    const absorbed = hpObj.temp && landed > 0 ? Math.min(hpObj.temp, landed) : 0;
    const upd = {};
    if (absorbed) upd["system.attributes.hp.temp"] = hpObj.temp - absorbed;
    upd["system.attributes.hp.value"] = Math.min(Math.max(hpObj.value - (landed - absorbed), 0), hpObj.max);
    await actor.update(upd, { damageTaken: landed });
  };
  return actor;
}

/** A scene (tokens Collection-like) with a host token and guardian tokens bonded to it; every actor's tokens point at its token. */
function makeScene({ host = {}, guardians = [{}], hostTokenId = "hostTok" } = {}) {
  const map = new Map();
  const scene = { id: "scene1", tokens: { get: (i) => map.get(i) ?? null, get contents() { return [...map.values()]; }, [Symbol.iterator]: () => map.values() } };
  const add = (id, actor, extra = {}) => { const t = { id, name: id, parent: scene, actor, hidden: false, combatant: null, ...extra }; actor.tokens = [t]; actor.token = null; map.set(id, t); return t; };
  const hostActor = makeActor("host", host);
  const hostToken = add(hostTokenId, hostActor);
  const gs = guardians.map((g, i) => {
    const ga = makeActor(`guardian${i}`, { ...g, bond: g.bond === undefined ? { hostTokenId, state: "bonded" } : g.bond });
    const t = add(`gTok${i}`, ga, { hidden: true });
    return { actor: ga, token: t };
  });
  return { scene, hostActor, hostToken, guardians: gs };
}

beforeEach(() => {
  hooks = fakeHooks();
  registerBondHooks(hooks);
  whispers = [];
  updates = [];
  vi.spyOn(console, "warn").mockImplementation(() => {});
  vi.spyOn(console, "error").mockImplementation(() => {});
  globalThis.game = { users: { activeGM: { isSelf: true } }, user: { isGM: true } };
  globalThis.ChatMessage = { getWhisperRecipients: () => [{ id: "gm1" }], create: vi.fn(async (d) => { whispers.push(d); }) };
});

const hp = (a) => ({ value: a.system.attributes.hp.value, temp: a.system.attributes.hp.temp });

describe("registerBondHooks registers the Share Life pair", () => {
  it("adds preUpdateActor and updateActor beside the three bond hooks and the #2360 guardian-defense hooks", () => {
    expect(Object.keys(hooks.reg).sort()).toEqual(["createItem", "createMeasuredTemplate", "createRegion", "deleteCombatant", "deleteItem", "deleteToken", "preUpdateActor", "updateActor", "updateCombatant", "updateItem", "updateToken"]);
  });
});

describe("a hit on a bonded host through the real hooks (damageTaken as applyDamage sets it)", () => {
  it("NPC host (no player owner): a landed 10 leaves the host at 95 and the guardian at 25, with a GM whisper naming both and the shares", async () => {
    const w = makeScene({ host: { hp: 100 }, guardians: [{ hp: 30 }] });
    await w.hostActor.takeLanded(10);
    expect(hp(w.hostActor)).toEqual({ value: 95, temp: 0 });
    expect(hp(w.guardians[0].actor)).toEqual({ value: 25, temp: 0 });
    expect(whispers).toHaveLength(1);
    expect(whispers[0].whisper).toEqual(["gm1"]);
    for (const s of ["hostTok", "gTok0", "10", "5"]) expect(whispers[0].content).toContain(s);
  });
  it("odd D: 5 landed gives the host 2 and the guardian 3", async () => {
    const w = makeScene({ host: { hp: 50 }, guardians: [{ hp: 30 }] });
    await w.hostActor.takeLanded(5);
    expect(hp(w.hostActor).value).toBe(48);
    expect(hp(w.guardians[0].actor).value).toBe(27);
  });
  it("PC host (player owner): applyDamage's damageTaken drives it the same way", async () => {
    const w = makeScene({ host: { hp: 60, max: 60, playerOwned: true, type: "character" }, guardians: [{ hp: 50 }] });
    await w.hostActor.takeLanded(20);
    expect(hp(w.hostActor).value).toBe(50);
    expect(hp(w.guardians[0].actor).value).toBe(40);
  });
  it("D1 fire-resistance example: resistance 5 to fire, 20 fire dealt, 15 lands: the host loses 7 and the guardian 8 (RAW would be 5 and 10)", async () => {
    const w = makeScene({ host: { hp: 100 }, guardians: [{ hp: 100 }] });
    await w.hostActor.takeLanded(20 - 5);
    expect(hp(w.hostActor).value).toBe(93);
    expect(hp(w.guardians[0].actor).value).toBe(92);
  });
  it("temp HP first on each side: host { 100, temp 3 } and guardian { 30, temp 2 } with 20 landed", async () => {
    const w = makeScene({ host: { hp: 100, temp: 3 }, guardians: [{ hp: 30, temp: 2 }] });
    await w.hostActor.takeLanded(20);
    expect(hp(w.hostActor)).toEqual({ value: 93, temp: 0 });
    expect(hp(w.guardians[0].actor)).toEqual({ value: 22, temp: 0 });
  });
  it("the guardian's remainder is a plain HP write: no damageTaken option, only the guardian option", async () => {
    const w = makeScene({ host: { hp: 100 }, guardians: [{ hp: 30 }] });
    await w.hostActor.takeLanded(10);
    const g = updates.filter((u) => u.id === "guardian0");
    expect(g).toHaveLength(1);
    expect(g[0].options).toEqual({ [SHARE_LIFE_GUARDIAN]: true });
    const put = updates.filter((u) => u.id === "host" && u.options[SHARE_LIFE_REVERT]);
    expect(put).toHaveLength(1);
    expect(put[0].options).toEqual({ [SHARE_LIFE_REVERT]: true });
  });
  it("neither write is split again: one hit gives exactly three updates (the hit, the put-back, the guardian)", async () => {
    const w = makeScene({ host: { hp: 100 }, guardians: [{ hp: 30 }] });
    await w.hostActor.takeLanded(10);
    expect(updates.map((u) => u.id)).toEqual(["host", "host", "guardian0"]);
  });
});

describe("the net-drop fallback (a direct HP edit with no damageTaken)", () => {
  it("an unowned NPC host's direct HP edit carries no damageTaken, so the stashed net drop is split", async () => {
    const w = makeScene({ host: { hp: 100 }, guardians: [{ hp: 30 }] });
    await w.hostActor.update({ "system.attributes.hp.value": 90 });
    expect(updates[0].options.damageTaken).toBeUndefined();
    expect(hp(w.hostActor).value).toBe(95);
    expect(hp(w.guardians[0].actor).value).toBe(25);
  });
  it("a player-owned host's direct edit gets damageTaken from pf2e's own _preUpdate (live shape) and splits the same", async () => {
    const w = makeScene({ host: { hp: 60, max: 60, playerOwned: true, type: "character" }, guardians: [{ hp: 30 }] });
    await w.hostActor.update({ "system.attributes.hp.value": 50 });
    expect(updates[0].options.damageTaken).toBe(10);
    expect(hp(w.hostActor).value).toBe(55);
    expect(hp(w.guardians[0].actor).value).toBe(25);
  });
  it("temp HP in the net drop: { 20, temp 4 } to { 20, temp 0 } is D 4", async () => {
    const w = makeScene({ host: { hp: 20, temp: 4 }, guardians: [{ hp: 30 }] });
    await w.hostActor.update({ "system.attributes.hp.temp": 0 });
    expect(hp(w.hostActor)).toEqual({ value: 20, temp: 2 });
    expect(hp(w.guardians[0].actor).value).toBe(28);
  });
});

describe("#2833: the shares are recorded as damage taken (a direct NPC HP write carries no damageTaken)", () => {
  const withCombat = (w) => {
    const all = [w.hostActor, ...w.guardians.map((g) => g.actor)];
    for (const a of all) a.setFlag = vi.fn(async (_m, k, v) => { a.flags[k] = v; });
    const combat = { id: "combatA", round: 3, combatants: all.map((actor) => ({ actor, actorId: actor.id })) };
    globalThis.game.combats = [combat];
    return combat;
  };
  it("the guardian's share and the host's own share are both recorded for the combat", async () => {
    const w = makeScene({ host: { hp: 100 }, guardians: [{ hp: 30 }] });
    withCombat(w);
    await w.hostActor.takeLanded(10);
    expect(w.guardians[0].actor.flags.tookDamage).toEqual({ combatId: "combatA", round: 3 });
    expect(w.hostActor.flags.tookDamage).toEqual({ combatId: "combatA", round: 3 });
  });
  it("a share of 0 records nothing (D 1: the host takes 0, the guardian 1)", async () => {
    const w = makeScene({ host: { hp: 100 }, guardians: [{ hp: 30 }] });
    withCombat(w);
    await w.hostActor.takeLanded(1);
    expect(w.guardians[0].actor.flags.tookDamage).toEqual({ combatId: "combatA", round: 3 });
    expect(w.hostActor.flags.tookDamage).toBeUndefined();
  });
  it("a heal records nothing, and with no combat nothing is recorded", async () => {
    const w = makeScene({ host: { hp: 50 }, guardians: [{ hp: 30 }] });
    withCombat(w);
    await w.hostActor.takeLanded(-10);
    expect(w.guardians[0].actor.flags.tookDamage).toBeUndefined();
    globalThis.game.combats = [];
    await w.hostActor.takeLanded(10);
    expect(w.guardians[0].actor.flags.tookDamage).toBeUndefined();
  });
});

describe("what is never split", () => {
  it("a heal (negative damageTaken and a rise), a temp HP gain and a non-HP update change nothing", async () => {
    const w = makeScene({ host: { hp: 50 }, guardians: [{ hp: 30 }] });
    await w.hostActor.takeLanded(-10);
    await w.hostActor.update({ "system.attributes.hp.temp": 5 });
    await w.hostActor.update({ name: "renamed" });
    expect(hp(w.hostActor)).toEqual({ value: 60, temp: 5 });
    expect(hp(w.guardians[0].actor)).toEqual({ value: 30, temp: 0 });
    expect(whispers).toHaveLength(0);
    expect(updates.filter((u) => u.options[SHARE_LIFE_REVERT] || u.options[SHARE_LIFE_GUARDIAN])).toHaveLength(0);
  });
  it("the stash is not written on an update that does not set HP, or on a host with no bonded guardian", () => {
    const w = makeScene({ host: { hp: 50 }, guardians: [{ hp: 30 }] });
    const o1 = {};
    stashShareLifeHp(w.hostActor, { name: "x" }, o1, { guardiansBondedTo });
    expect(o1[SHARE_LIFE_BEFORE]).toBeUndefined();
    const lone = makeScene({ host: { hp: 50 }, guardians: [] });
    const o2 = {};
    stashShareLifeHp(lone.hostActor, { system: { attributes: { hp: { value: 40 } } } }, o2, { guardiansBondedTo });
    expect(o2[SHARE_LIFE_BEFORE]).toBeUndefined();
    const o3 = {};
    stashShareLifeHp(w.hostActor, { system: { attributes: { hp: { value: 40 } } } }, o3, { guardiansBondedTo });
    expect(o3[SHARE_LIFE_BEFORE]).toEqual({ value: 50, temp: 0 });
  });
  it("a free guardian, a guardian with no bond and a guardian at 0 HP have no effect", async () => {
    for (const g of [{ hp: 30, bond: { hostTokenId: "hostTok", state: "free" } }, { hp: 30, bond: null }, { hp: 0 }]) {
      updates = [];
      const w = makeScene({ host: { hp: 100 }, guardians: [g] });
      await w.hostActor.takeLanded(10);
      expect(hp(w.hostActor).value).toBe(90);
      expect(updates.map((u) => u.id)).toEqual(["host"]);
    }
  });
  it("a defeated guardian (combatant) and a dead guardian (status) have no effect", async () => {
    const w = makeScene({ host: { hp: 100 }, guardians: [{ hp: 30 }, { hp: 30 }] });
    w.guardians[0].token.combatant = { isDefeated: true };
    w.guardians[1].actor.statuses.add("dead");
    await w.hostActor.takeLanded(10);
    expect(hp(w.hostActor).value).toBe(90);
    expect(hp(w.guardians[1].actor).value).toBe(30);
  });
  it("a bonded record whose host token is another token is not this host's guardian", async () => {
    const w = makeScene({ host: { hp: 100 }, guardians: [{ hp: 30, bond: { hostTokenId: "somebodyElse", state: "bonded" } }] });
    await w.hostActor.takeLanded(10);
    expect(hp(w.hostActor).value).toBe(90);
  });
  it("a non-GM client changes nothing (the stash is set, the handler acts only on the active GM)", async () => {
    globalThis.game = { users: { activeGM: { isSelf: false } }, user: { isGM: false } };
    const w = makeScene({ host: { hp: 100 }, guardians: [{ hp: 30 }] });
    await w.hostActor.takeLanded(10);
    expect(hp(w.hostActor).value).toBe(90);
    expect(hp(w.guardians[0].actor).value).toBe(30);
  });
  it("a hit carrying this module's own option is never split (a guardian that is also a host)", async () => {
    const w = makeScene({ host: { hp: 100 }, guardians: [{ hp: 30 }] });
    const options = { [SHARE_LIFE_GUARDIAN]: true, damageTaken: 10, [SHARE_LIFE_BEFORE]: { value: 100, temp: 0 } };
    w.hostActor.system.attributes.hp.value = 90;
    const r = await handleShareLifeHpChange({ actor: w.hostActor, changes: { system: { attributes: { hp: { value: 90 } } } }, options });
    expect(r.handled).toBe(false);
    expect(updates).toHaveLength(0);
    for (const own of [SHARE_LIFE_REVERT]) {
      const r2 = await handleShareLifeHpChange({ actor: w.hostActor, changes: { system: { attributes: { hp: { value: 90 } } } }, options: { [own]: true, damageTaken: 10, [SHARE_LIFE_BEFORE]: { value: 100, temp: 0 } }, deps: { guardiansBondedTo } });
      expect(r2.handled).toBe(false);
    }
    expect(updates).toHaveLength(0);
  });
  it("an update with no stash (the guardian was not bonded when the hit started) is not split, even with a damageTaken", async () => {
    const w = makeScene({ host: { hp: 100 }, guardians: [{ hp: 30 }] });
    w.hostActor.system.attributes.hp.value = 90;
    const r = await handleShareLifeHpChange({ actor: w.hostActor, changes: { system: { attributes: { hp: { value: 90 } } } }, options: { damageTaken: 10 }, deps: { guardiansBondedTo } });
    expect(r.handled).toBe(false);
    expect(updates).toHaveLength(0);
  });
  it("a defeated host token (combatant) is not a live host: no split", async () => {
    const w = makeScene({ host: { hp: 100 }, guardians: [{ hp: 30 }] });
    w.hostToken.combatant = { isDefeated: true };
    await w.hostActor.takeLanded(10);
    expect(hp(w.hostActor).value).toBe(90);
    expect(hp(w.guardians[0].actor).value).toBe(30);
  });
});

describe("a side reaching 0 HP", () => {
  it("the host reaching 0 resolves the split in full; once #2011 frees the guardian the next hit is not split", async () => {
    const w = makeScene({ host: { hp: 6 }, guardians: [{ hp: 30 }] });
    await w.hostActor.takeLanded(20);
    expect(hp(w.hostActor).value).toBe(0);
    expect(hp(w.guardians[0].actor).value).toBe(20);
    w.guardians[0].actor.flags.bond.state = "free";
    updates = [];
    await w.hostActor.takeLanded(10);
    expect(hp(w.guardians[0].actor).value).toBe(20);
  });
  it("the guardian reaching 0 resolves in full (no overkill carried back) and later hits are not split", async () => {
    const w = makeScene({ host: { hp: 100 }, guardians: [{ hp: 3 }] });
    await w.hostActor.takeLanded(10);
    expect(hp(w.hostActor).value).toBe(95);
    expect(hp(w.guardians[0].actor).value).toBe(0);
    expect(whispers[0].content).toMatch(/gTok0 is at 0 Hit Points: Share Life ends/);
    await w.hostActor.takeLanded(10);
    expect(hp(w.hostActor).value).toBe(85);
  });
});

describe("two bonded guardians, and an unlinked (synthetic) host", () => {
  it("the first live guardian takes the remainder; the second is untouched; a dead first passes it to the second", async () => {
    const w = makeScene({ host: { hp: 100 }, guardians: [{ hp: 30 }, { hp: 30 }] });
    await w.hostActor.takeLanded(10);
    expect(hp(w.guardians[0].actor).value).toBe(25);
    expect(hp(w.guardians[1].actor).value).toBe(30);
    w.guardians[0].actor.system.attributes.hp.value = 0;
    await w.hostActor.takeLanded(10);
    expect(hp(w.guardians[1].actor).value).toBe(25);
  });
  it("an unlinked token's synthetic actor (actor.token set, getActiveTokens absent) is found through actor.token", async () => {
    const w = makeScene({ host: { hp: 100 }, guardians: [{ hp: 30 }] });
    w.hostActor.token = w.hostToken;
    delete w.hostActor.getActiveTokens;
    await w.hostActor.takeLanded(10);
    expect(hp(w.hostActor).value).toBe(95);
    expect(hp(w.guardians[0].actor).value).toBe(25);
  });
});

describe("failures never throw", () => {
  it("a failed guardian write leaves the host put back and whispers a GM note", async () => {
    const w = makeScene({ host: { hp: 100 }, guardians: [{ hp: 30 }] });
    const g = w.guardians[0].actor;
    g.update = vi.fn(async () => { throw new Error("denied"); });
    await expect(w.hostActor.takeLanded(10)).resolves.toBeUndefined();
    expect(hp(w.hostActor).value).toBe(95);
    expect(hp(g).value).toBe(30);
    expect(whispers).toHaveLength(1);
    expect(whispers[0].content).toMatch(/could not|by hand/i);
  });
  it("a failed host put-back skips the guardian write and whispers a GM note", async () => {
    const w = makeScene({ host: { hp: 100 }, guardians: [{ hp: 30 }] });
    const realUpdate = w.hostActor.update;
    w.hostActor.update = vi.fn(async (data, options = {}) => {
      if (options[SHARE_LIFE_REVERT]) throw new Error("denied");
      return realUpdate(data, options);
    });
    await expect(w.hostActor.takeLanded(10)).resolves.toBeUndefined();
    expect(hp(w.guardians[0].actor).value).toBe(30);
    expect(whispers).toHaveLength(1);
    expect(whispers[0].content).toMatch(/could not|by hand/i);
  });
  it("garbage input resolves to not handled", async () => {
    await expect(handleShareLifeHpChange()).resolves.toMatchObject({ handled: false });
    await expect(handleShareLifeHpChange({ actor: {}, changes: null, options: null })).resolves.toMatchObject({ handled: false });
    expect(() => stashShareLifeHp(null, null, null)).not.toThrow();
  });
});

describe.skipIf(!havePack)("the three real guardians (pack text and HP)", () => {
  it.each(REAL)("%s: the pack Bond entry establishes a constant Share Life effect, and its real HP takes the remainder", async (_n, file, bond) => {
    const j = JSON.parse(readFileSync(`${packsDir}/${file}`, "utf8"));
    const entry = j.items.find((i) => i.name === bond);
    expect(entry.system.description.value.replace(/<[^>]+>/g, " ")).toMatch(/constant @UUID\[Compendium\.pf2e\.spells-srd\.Item\.Share Life\] effect with its (host|ward)/);
    const real = j.system.attributes.hp;
    const w = makeScene({ host: { hp: 100 }, guardians: [{ hp: real.value, max: real.max, temp: real.temp ?? 0 }] });
    await w.hostActor.takeLanded(21);
    expect(hp(w.hostActor).value).toBe(90);
    expect(hp(w.guardians[0].actor).value).toBe(real.value - 11);
  });
});
