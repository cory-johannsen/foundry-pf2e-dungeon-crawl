// #2827: Share Life halves BEFORE the host's immunities/weaknesses/resistances (RAW; pf2e's own half-damage button order). The seam wraps the original applyDamage.
// Pack text (pf2e 8.7.2, Share Life): "The target takes half damage from all effects that deal Hit Point damage, and you take the remainder of the damage. When you
// take damage through this link, you don't apply any resistances, weaknesses, or other abilities you have to that damage; you simply take that amount of damage."
// Live shapes (pf2e.mjs 8.7.2): applyDamage({ damage: DamageRoll | number, token, rollOptions: Set, skipIWR, final }); a number or skipIWR/final skips IWR; the HP
// write is this.update(updates, { damageTaken }); DamageRoll#alter(0.5, 0) returns a halved roll with its own `.total`. The IWR double below mirrors applyIWR
// for the module's resistance/weakness/immunity of fire. rollOptions is a Set.
import { describe, it, expect, vi, beforeEach } from "vitest";
import { shareLifeApplyDamage, isSeamInFlight } from "../scripts/share-life-seam.mjs";
import { registerBondHooks } from "../scripts/bond-lifecycle.mjs";
import { SHARE_LIFE_GUARDIAN } from "../scripts/share-life.mjs";

const MODULE = "pf2e-dungeon-crawl";
let hooks;
let whispers;
const expand = (changes) => {
  const out = {};
  for (const [k, v] of Object.entries(changes)) {
    const parts = k.split(".");
    let o = out;
    parts.slice(0, -1).forEach((p) => { o = o[p] ??= {}; });
    o[parts.at(-1)] = v;
  }
  return out;
};

/** A DamageRoll double: `total`, `alter(multiplier, addend)` giving a halved roll (floor per the system's instance rounding). */
const roll = (total, kind = "fire") => ({ total, kind, alter: vi.fn((m) => roll(Math.floor(total * m), kind)) });

function makeActor(id, { hp = 100, temp = 0, bond = null, iwr = {} } = {}) {
  const flags = bond ? { bond } : {};
  const actor = {
    id, name: id, type: "npc", hasPlayerOwner: false, statuses: new Set(),
    system: { attributes: { hp: { value: hp, max: 100, temp } } },
    getFlag: (m, k) => (m === MODULE ? flags[k] : undefined), flags, tokens: [], getActiveTokens: () => actor.tokens, calls: [],
  };
  actor.update = vi.fn(async (data, options = {}) => {
    const changes = expand(data);
    for (const fn of hooks.reg.preUpdateActor ?? []) fn(actor, changes, options, "u1");
    Object.assign(actor.system.attributes.hp, changes.system?.attributes?.hp ?? {});
    for (const fn of hooks.reg.updateActor ?? []) await fn(actor, changes, options, "u1");
    return actor;
  });
  /** The original applyDamage: IWR on a roll (resistance/weakness/immunity of fire), none for a number or skipIWR/final; temp HP first. */
  actor.original = vi.fn(async function (args) {
    actor.calls.push(args);
    const { damage, skipIWR = false, final = false } = args;
    let amount;
    if (typeof damage === "number") amount = Math.trunc(damage);
    else if (skipIWR || final) amount = damage.total;
    else {
      amount = damage.total;
      if (iwr.immune) amount = 0;
      else { amount = amount - (iwr.resistance ?? 0) + (iwr.weakness ?? 0); amount = Math.max(0, amount); }
    }
    const h = actor.system.attributes.hp;
    const absorbed = amount > 0 ? Math.min(h.temp, amount) : 0;
    const upd = { "system.attributes.hp.value": Math.min(Math.max(h.value - (amount - absorbed), 0), h.max) };
    if (absorbed) upd["system.attributes.hp.temp"] = h.temp - absorbed;
    if (amount !== 0) await actor.update(upd, { damageTaken: amount });
    return actor;
  });
  return actor;
}

function makeScene({ host = {}, guardians = [{}], hostTokenId = "hostTok" } = {}) {
  const map = new Map();
  const scene = { id: "scene1", tokens: { get: (i) => map.get(i) ?? null, get contents() { return [...map.values()]; }, [Symbol.iterator]: () => map.values() } };
  const add = (id, actor, extra = {}) => { const t = { id, name: id, parent: scene, actor, hidden: false, combatant: null, ...extra }; actor.tokens = [t]; actor.token = null; map.set(id, t); return t; };
  const hostActor = makeActor("host", host);
  add(hostTokenId, hostActor);
  const gs = guardians.map((g, i) => {
    const ga = makeActor(`guardian${i}`, { ...g, bond: g.bond === undefined ? { hostTokenId, state: "bonded" } : g.bond });
    add(`gTok${i}`, ga, { hidden: true });
    return ga;
  });
  return { hostActor, guardians: gs };
}

const hit = (w, args, deps = {}) => shareLifeApplyDamage(w.hostActor, { token: w.hostActor.tokens[0], rollOptions: new Set(), ...args }, (a) => w.hostActor.original(a), { whisper: async (h) => { whispers.push(h); }, ...deps });
const hpv = (a) => a.system.attributes.hp.value;

beforeEach(() => {
  hooks = { reg: {}, on(n, fn) { (this.reg[n] ??= []).push(fn); } };
  registerBondHooks(hooks);
  whispers = [];
  vi.spyOn(console, "warn").mockImplementation(() => {});
  vi.spyOn(console, "error").mockImplementation(() => {});
  globalThis.game = { users: { activeGM: { isSelf: true } }, user: { isGM: true } };
  globalThis.ChatMessage = { getWhisperRecipients: () => [{ id: "gm1" }], create: vi.fn(async () => {}) };
});

describe("halve first, then the host's IWR, the guardian takes the remainder with none", () => {
  it("the ticket example: fire resistance 5, 20 fire: the host's half is 10, resists 5, loses 5; the guardian loses 10", async () => {
    const w = makeScene({ host: { iwr: { resistance: 5 } } });
    await hit(w, { damage: roll(20) });
    expect(hpv(w.hostActor)).toBe(95);
    expect(hpv(w.guardians[0])).toBe(90);
    expect(w.hostActor.calls[0].damage.total).toBe(10); // the original saw the HALVED roll, not the 20
  });
  it("fire weakness 5, 20 damage: the host's 10 + 5 = 15, the guardian 10", async () => {
    const w = makeScene({ host: { iwr: { weakness: 5 } } });
    await hit(w, { damage: roll(20) });
    expect(hpv(w.hostActor)).toBe(85);
    expect(hpv(w.guardians[0])).toBe(90);
  });
  it("a host immune to the damage takes 0; the guardian still takes the unreduced other half (the specifier's reading)", async () => {
    const w = makeScene({ host: { iwr: { immune: true } } });
    await hit(w, { damage: roll(20) });
    expect(hpv(w.hostActor)).toBe(100);
    expect(hpv(w.guardians[0])).toBe(90);
  });
  it("an odd total: 21 gives the host 10 (the system's alter) and the guardian the remaining 11", async () => {
    const w = makeScene();
    await hit(w, { damage: roll(21) });
    expect(hpv(w.hostActor)).toBe(90);
    expect(hpv(w.guardians[0])).toBe(89);
  });
  it("the guardian's write is the marked plain write and the pair did not split it again (exactly one GM card)", async () => {
    const w = makeScene({ host: { iwr: { resistance: 5 } } });
    await hit(w, { damage: roll(20) });
    expect(w.guardians[0].update).toHaveBeenCalledTimes(1);
    expect(w.guardians[0].update.mock.calls[0][1]).toEqual({ [SHARE_LIFE_GUARDIAN]: true });
    expect(w.hostActor.update).toHaveBeenCalledTimes(1); // only the original's own write: no put-back
    expect(whispers).toHaveLength(1);
    expect(whispers[0]).toMatch(/host/);
  });
});

describe("shapes that skip IWR halve with floor(n / 2) and no IWR", () => {
  it.each([
    ["a number", { damage: 21 }],
    ["skipIWR", { damage: roll(21), skipIWR: true }],
    ["final: true", { damage: roll(21), final: true }],
  ])("%s: the host takes 10, the guardian 11, the host's resistance never applies", async (_n, args) => {
    const w = makeScene({ host: { iwr: { resistance: 5 } } });
    await hit(w, args);
    expect(hpv(w.hostActor)).toBe(90);
    expect(hpv(w.guardians[0])).toBe(89);
  });
});

describe("skipIWR / final never alter the roll", () => {
  it("the roll's alter() is not called for skipIWR or final: the host receives the plain floor(n / 2) number", async () => {
    for (const extra of [{ skipIWR: true }, { final: true }]) {
      const w = makeScene();
      const r = roll(21);
      await hit(w, { damage: r, ...extra });
      expect(r.alter).not.toHaveBeenCalled();
      expect(w.hostActor.calls[0].damage).toBe(10);
    }
  });
});

describe("passthrough: nothing changes", () => {
  it("healing (a negative number), zero damage, and a zero roll go straight to the original with the same args", async () => {
    for (const damage of [-8, 0, roll(0)]) {
      const w = makeScene();
      const args = { damage };
      await hit(w, args);
      expect(w.hostActor.calls[0].damage).toBe(damage);
      expect(w.guardians[0].update).not.toHaveBeenCalled();
    }
  });
  it("a host with no bonded guardian, a released bond, a defeated guardian and a non-GM client", async () => {
    for (const make of [() => makeScene({ guardians: [] }), () => makeScene({ guardians: [{ bond: { hostTokenId: "hostTok", state: "released" } }] }), () => makeScene({ guardians: [{ hp: 0 }] })]) {
      const w = make();
      await hit(w, { damage: roll(20) });
      expect(w.hostActor.calls[0].damage.total).toBe(20);
    }
    const w = makeScene();
    globalThis.game = { users: { activeGM: { isSelf: false } }, user: { isGM: false } }; // this client is not the active GM: the pair stands down too
    await hit(w, { damage: roll(20) }, { isActiveGm: () => false });
    expect(w.hostActor.calls[0].damage.total).toBe(20);
    expect(w.guardians[0].update).not.toHaveBeenCalled();
  });
  it("a damage object with no alter() (an unexpected shape) is passed through untouched", async () => {
    const w = makeScene();
    await hit(w, { damage: { total: 20 } });
    expect(w.hostActor.calls[0].damage.total).toBe(20);
  });
});

describe("temporary HP, zero HP and failures", () => {
  it("temp HP first on each side: host temp 3 + guardian temp 2 on a 20 hit (10 and 10)", async () => {
    const w = makeScene({ host: { temp: 3 }, guardians: [{ temp: 2 }] });
    await hit(w, { damage: roll(20) });
    expect(w.hostActor.system.attributes.hp).toMatchObject({ value: 93, temp: 0 });
    expect(w.guardians[0].system.attributes.hp).toMatchObject({ value: 92, temp: 0 });
  });
  it("a side reaching 0 HP ends the spell: the card says so, the shares are still resolved in full", async () => {
    const w = makeScene({ host: { hp: 4 }, guardians: [{ hp: 100 }] });
    await hit(w, { damage: roll(20) });
    expect(hpv(w.hostActor)).toBe(0);
    expect(hpv(w.guardians[0])).toBe(90);
    expect(whispers.join()).toMatch(/Share Life ends/);
    const g = makeScene({ host: { hp: 100 }, guardians: [{ hp: 6 }] });
    await hit(g, { damage: roll(20) });
    expect(hpv(g.guardians[0])).toBe(0);
    expect(whispers.join()).toMatch(/gTok0 is at 0/);
  });
  it("a throwing guardian write does not lose the host's damage: a GM note, the result still returned", async () => {
    const w = makeScene();
    w.guardians[0].update = vi.fn(async () => { throw new Error("locked"); });
    const result = await hit(w, { damage: roll(20) });
    expect(result).toBe(w.hostActor);
    expect(hpv(w.hostActor)).toBe(90);
    expect(whispers.join()).toMatch(/could not be applied/);
  });
  it("a throwing original propagates and writes nothing to the guardian; the in-flight mark is cleared", async () => {
    const w = makeScene();
    w.hostActor.original = vi.fn(async () => { throw new Error("boom"); });
    await expect(hit(w, { damage: roll(20) })).rejects.toThrow("boom");
    expect(w.guardians[0].update).not.toHaveBeenCalled();
    expect(isSeamInFlight(w.hostActor)).toBe(false);
  });
});

describe("the old pair stands down during the seam call and stays the fallback", () => {
  it("a hit through the seam is split once; a direct HP write afterwards still splits through the pair, exactly once", async () => {
    const w = makeScene();
    await hit(w, { damage: roll(20) });
    expect(hpv(w.hostActor)).toBe(90);
    expect(hpv(w.guardians[0])).toBe(90);
    whispers.length = 0;
    await w.hostActor.update({ "system.attributes.hp.value": 80 }); // a GM's direct edit: no applyDamage, no seam
    expect(hpv(w.hostActor)).toBe(85);
    expect(hpv(w.guardians[0])).toBe(85);
    expect(w.guardians[0].update).toHaveBeenCalledTimes(2); // one seam write + one pair write
  });
  it("the in-flight mark is set while the original runs and cleared after", async () => {
    const w = makeScene();
    let during = null;
    w.hostActor.original = vi.fn(async () => { during = isSeamInFlight(w.hostActor); });
    await hit(w, { damage: roll(20) });
    expect(during).toBe(true);
    expect(isSeamInFlight(w.hostActor)).toBe(false);
  });
});

// #4071: the seam used to call DamageRoll#alter(0.5, 0) on EVERY applyDamage before it looked for a bond; on a live roll with no instances alter() rebuilds the roll
// and pf2e's DamageRoll.parse logs 'Failed to parse damage formula ""' / '{}' (12 console errors on 3 Strikes, live 0.134.655). The bond is now looked up first and the
// roll is only altered for a host that has a live guardian; a roll with no formula is never altered.
describe("#4071: no alter() and no parse unless the host has a live bonded guardian", () => {
  it("a host with no bond (no guardians, a released bond, a defeated guardian): the roll's alter() is never called", async () => {
    for (const make of [() => makeScene({ guardians: [] }), () => makeScene({ guardians: [{ bond: { hostTokenId: "hostTok", state: "released" } }] }), () => makeScene({ guardians: [{ hp: 0 }] })]) {
      const w = make();
      const r = roll(20);
      await hit(w, { damage: r });
      expect(r.alter).not.toHaveBeenCalled();
      expect(w.hostActor.calls[0].damage).toBe(r);
    }
  });
  it("a non-GM client never alters the roll either", async () => {
    const w = makeScene();
    const r = roll(20);
    await hit(w, { damage: r }, { isActiveGm: () => false });
    expect(r.alter).not.toHaveBeenCalled();
  });
  it("a roll with an empty formula (no instances) is not altered even for a bonded host: the original gets it unchanged", async () => {
    for (const extra of [{ formula: "" }, { formula: "{}" }, { instances: [] }]) { // each signal alone, as a live roll may carry only one
      const w = makeScene();
      const r = { ...roll(20), ...extra };
      await hit(w, { damage: r });
      expect(r.alter).not.toHaveBeenCalled();
      expect(w.hostActor.calls[0].damage).toBe(r);
    }
  });
  it("the bonded case is unchanged: 20 fire vs resistance 5 gives the host 5 and the guardian 10 (alter called once)", async () => {
    const w = makeScene({ host: { iwr: { resistance: 5 } } });
    const r = { ...roll(20), formula: "20[fire]", instances: [{}] };
    await hit(w, { damage: r });
    expect(r.alter).toHaveBeenCalledTimes(1);
    expect(hpv(w.hostActor)).toBe(95);
    expect(hpv(w.guardians[0])).toBe(90);
  });
});

// #4071 remainder: pf2e's own DamageRoll#alter rebuilds an evaluated roll through Foundry's Roll.fromTerms (an empty formula), so the system logs 'Failed to parse damage
// formula ""' (once per DamageInstance) and '"{}"' (the DamageRoll) on EVERY alter, however well-formed the roll is. Its own half-damage button does the same
// (chat-message/helpers.ts: `roll.alter(multiplier, addend)`). The module does not suppress a dependency's logging (owner/dispatcher decision); what it owns is the NUMBER of alters.
describe("#4071 remainder: the bonded path alters the roll once per application, and never without terms", () => {
  const multi = (total, n) => ({ ...roll(total), formula: "10[fire] + 10[cold] + 5[acid]", instances: Array.from({ length: n }, () => ({})) });
  it("one bonded application calls alter exactly once, however many instances the roll has (so pf2e's own logging is 1 + instances lines, not more)", async () => {
    for (const n of [1, 3]) {
      const w = makeScene({ host: { iwr: { resistance: 5 } } });
      const r = multi(20, n);
      await hit(w, { damage: r });
      expect(r.alter, `${n} instances`).toHaveBeenCalledTimes(1);
      expect(r.alter).toHaveBeenCalledWith(0.5, 0);
    }
  });
  it("two applications alter two rolls once each; a hit with no bond or no terms alters nothing", async () => {
    const w = makeScene();
    const a = multi(20, 1);
    const b = multi(8, 1);
    await hit(w, { damage: a });
    await hit(w, { damage: b });
    expect([a.alter.mock.calls.length, b.alter.mock.calls.length]).toEqual([1, 1]);
    const bare = makeScene({ guardians: [] });
    const c = multi(20, 1);
    await hit(bare, { damage: c });
    const d = { ...multi(20, 0) };
    await hit(makeScene(), { damage: d });
    expect([c.alter.mock.calls.length, d.alter.mock.calls.length]).toEqual([0, 0]);
  });
});
