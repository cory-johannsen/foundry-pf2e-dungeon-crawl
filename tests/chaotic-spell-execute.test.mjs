// #2163: the Foundry-side steps of Chaotic Spell behind a `core` deps bag: the damage seam (`shapeDamageRoll`: one d6 per cast,
// the retype, the HP read before) and the effect seam (`applyChaoticEffect`: the effect on each creature that lost HP).
// Fixtures carry the LIVE shapes: actors with `system.attributes.hp` `{ value, max, temp }` numbers, a spell whose `system.damage`
// is an object keyed by id, a cast rank from the system's `rank` getter, and a DamageRoll whose JSON is the one a live
// `DamageRoll#toJSON()` prints (an InstancePool of DamageInstance rolls; the type derived from `options.flavor`).
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { shapeDamageRoll, applyChaoticEffect, retypeRoll, rollChaoticD6, createChaoticSpeedEffect, applyChaoticPersistent } from "../scripts/chaotic-spell.mjs";
import { stampEffectStart, isStampableEffect } from "../scripts/effect-start-stamp.mjs";
import { FakeDamageRoll } from "./helpers/fake-damage-roll.mjs";
import { CHAOTIC_SPELL_TABLE, CHAOTIC_FROM, applyModificationToCast, CHAOTIC_SPELL_MODIFICATION } from "../scripts/spellshape-state.mjs";

const FIRE_ROLL = () => FakeDamageRoll.of([{ formula: "(2d6)[fire]", flavor: "fire", total: 7 }]);

const actorOf = (id, hp = 20, temp = 0) => {
  const a = { id: `A-${id}`, name: id, system: { attributes: { hp: { value: hp, max: 40, temp } } } };
  a.applyDamage = vi.fn(async ({ damage }) => { const t = damage.total; const fromTemp = Math.min(temp, t); a.system.attributes.hp.temp -= fromTemp; a.system.attributes.hp.value -= t - fromTemp; });
  return a;
};
const targetOf = (id, hp = 20, temp = 0, extra = {}) => ({ id: `C-${id}`, name: id, actor: actorOf(id, hp, temp), token: { id: `T-${id}` }, isDefeated: false, ...extra });
const caster = { id: "C-wiz", name: "Wizard", actor: { id: "A-wiz", name: "Wizard" }, initiative: 17, combat: { round: 2, turn: 1 }, token: { id: "T-wiz" } };
// the compendium-shaped spell and the live-shaped one (damage object keyed by id; the rank from the system's getter)
const SPELL = { id: "S1", name: "Fireball", rank: 3, system: { damage: { 0: { formula: "6d6", type: "fire", kinds: {}, materials: [] } }, level: { value: 3 }, location: { heightenedLevel: 3 } } };

const makeCast = () => applyModificationToCast({ candidate: { type: "cast" }, modification: CHAOTIC_SPELL_MODIFICATION });
const makeCore = (d6, over = {}) => ({
  rollD6: vi.fn(async () => d6),
  applyDegree: vi.fn(async () => "applied"),
  createSpeedEffect: vi.fn(async () => true),
  applyPersistent: vi.fn(async () => true),
  castRank: vi.fn((s) => s?.rank ?? null),
  gmCard: vi.fn(async () => {}),
  ...over,
});

// runs one target of a cast the way the seams do: shape the roll, deal the damage, then the effect branch
async function runTarget({ cast, core, target, spell = SPELL, roll = FIRE_ROLL(), outcome = "failure", deal = true }) {
  const shaped = await shapeDamageRoll(roll, { castOptions: cast, combatant: caster, target, spell, core });
  if (deal && shaped) await target.actor.applyDamage({ damage: shaped, token: target.token, outcome });
  await applyChaoticEffect({ cast, combatant: caster, target, spell, outcome, core });
  return shaped;
}

beforeEach(() => { FakeDamageRoll.failFromData = false; });

describe("shapeDamageRoll: one d6 per cast", () => {
  it("rolls once for a three-target cast and the same row applies to all of them", async () => {
    const cast = makeCast(); const core = makeCore(4);
    const out = [];
    for (const n of ["a", "b", "c"]) out.push(await shapeDamageRoll(FIRE_ROLL(), { castOptions: cast, combatant: caster, target: targetOf(n), spell: SPELL, core }));
    expect(core.rollD6).toHaveBeenCalledTimes(1);
    expect(cast.chaotic.row.type).toBe("fire");
    expect(cast.chaotic.d6).toBe(4);
    expect(out.map((r) => r.instances[0].type)).toEqual(["fire", "fire", "fire"]);
  });
  it("a cast that deals no damage (a null roll) rolls nothing", async () => {
    const cast = makeCast(); const core = makeCore(2);
    expect(await shapeDamageRoll(null, { castOptions: cast, combatant: caster, target: targetOf("a"), spell: SPELL, core })).toBeNull();
    expect(core.rollD6).not.toHaveBeenCalled();
    expect(cast.chaotic.row).toBeUndefined();
  });
  it("retypes the roll to the rolled type and keeps the total", async () => {
    const cast = makeCast(); const core = makeCore(2);
    const shaped = await shapeDamageRoll(FIRE_ROLL(), { castOptions: cast, combatant: caster, target: targetOf("a"), spell: SPELL, core });
    expect(shaped.instances.map((i) => i.type)).toEqual(["cold"]);
    expect(shaped.total).toBe(7);
    expect(shaped.toJSON().terms[0].rolls[0].options.flavor).toBe("cold");
    expect(shaped.toJSON().terms[0].rolls[0].formula).toBe("(2d6)[cold]");
    expect(shaped.toJSON().formula).toBe("{(2d6)[cold]}");
  });
  it("records the target's HP plus temporary HP before the damage", async () => {
    const cast = makeCast(); const core = makeCore(1);
    const t = targetOf("a", 18, 4);
    await shapeDamageRoll(FIRE_ROLL(), { castOptions: cast, combatant: caster, target: t, spell: SPELL, core });
    expect(cast.chaotic.hpBefore).toEqual({ [t.id]: 22 });
  });
  it("a mixed acid plus force plus persistent roll retypes only the non-persistent acid part", async () => {
    const cast = makeCast(); const core = makeCore(6);
    const roll = FakeDamageRoll.of([{ formula: "(2d6)[acid]", flavor: "acid", total: 7 }, { formula: "(1d4)[force]", flavor: "force", total: 2 }, { formula: "3[persistent,acid]", flavor: "persistent,acid", total: 3 }]);
    const shaped = await shapeDamageRoll(roll, { castOptions: cast, combatant: caster, target: targetOf("a"), spell: SPELL, core });
    expect(shaped.instances.map((i) => i.type)).toEqual(["sonic", "force", "acid"]);
    expect(shaped.instances[2].persistent).toBe(true);
    expect(shaped.total).toBe(12);
    expect(shaped.toJSON().formula).toBe("{(2d6)[sonic],(1d4)[force],3[persistent,acid]}");
  });
  it("a roll with nothing to retype comes back unchanged", async () => {
    const cast = makeCast(); const core = makeCore(2);
    const roll = FakeDamageRoll.of([{ formula: "(2d6)[force]", flavor: "force", total: 7 }]);
    expect(await shapeDamageRoll(roll, { castOptions: cast, combatant: caster, target: targetOf("a"), spell: SPELL, core })).toBe(roll);
  });
});

describe("shapeDamageRoll: failures never lose the spell's own damage", () => {
  it("a failing d6 roll returns the roll unchanged, warns, and does not roll again for the next target", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const cast = makeCast(); const core = makeCore(null, { rollD6: vi.fn(async () => { throw new Error("no dice"); }) });
    const roll = FIRE_ROLL();
    expect(await shapeDamageRoll(roll, { castOptions: cast, combatant: caster, target: targetOf("a"), spell: SPELL, core })).toBe(roll);
    expect(await shapeDamageRoll(roll, { castOptions: cast, combatant: caster, target: targetOf("b"), spell: SPELL, core })).toBe(roll);
    expect(core.rollD6).toHaveBeenCalledTimes(1);
    expect(warn).toHaveBeenCalled();
    warn.mockRestore();
  });
  it("a d6 outside 1 to 6 returns the roll unchanged", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const cast = makeCast(); const roll = FIRE_ROLL();
    expect(await shapeDamageRoll(roll, { castOptions: cast, combatant: caster, target: targetOf("a"), spell: SPELL, core: makeCore(9) })).toBe(roll);
    warn.mockRestore();
  });
  it("a roll that cannot be rebuilt (fromData throws) comes back unchanged with a warning", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    FakeDamageRoll.failFromData = true;
    const cast = makeCast(); const roll = FIRE_ROLL();
    expect(await shapeDamageRoll(roll, { castOptions: cast, combatant: caster, target: targetOf("a"), spell: SPELL, core: makeCore(2) })).toBe(roll);
    expect(warn).toHaveBeenCalled();
    warn.mockRestore();
  });
  it("a rebuilt roll whose total changed is rejected", () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const roll = FIRE_ROLL();
    const Broken = class extends FakeDamageRoll { static fromData(json) { const r = new Broken(JSON.parse(JSON.stringify(json))); r.json.total = 1; return r; } };
    const broken = new Broken(roll.toJSON());
    expect(retypeRoll(broken, CHAOTIC_SPELL_TABLE[1], CHAOTIC_FROM)).toBe(broken);
    warn.mockRestore();
  });
});

describe("no chaotic options: both steps are no-ops", () => {
  it("shapeDamageRoll returns the same roll and touches nothing", async () => {
    const core = makeCore(4); const roll = FIRE_ROLL(); const before = JSON.stringify(roll.toJSON());
    for (const castOptions of [null, undefined, {}, { extraDamage: [] }]) {
      expect(await shapeDamageRoll(roll, { castOptions, combatant: caster, target: targetOf("a"), spell: SPELL, core })).toBe(roll);
    }
    expect(JSON.stringify(roll.toJSON())).toBe(before);
    for (const fn of Object.values(core)) expect(fn).not.toHaveBeenCalled();
  });
  it("applyChaoticEffect does nothing", async () => {
    const core = makeCore(4);
    for (const cast of [null, undefined, {}, { extraDamage: [] }]) await applyChaoticEffect({ cast, combatant: caster, target: targetOf("a"), spell: SPELL, outcome: "failure", core });
    for (const fn of Object.values(core)) expect(fn).not.toHaveBeenCalled();
  });
});

describe("applyChaoticEffect: the added effect per row", () => {
  it("1 Acid: Sickened 1 through applyDegree, flagged with the family", async () => {
    const cast = makeCast(); const core = makeCore(1); const t = targetOf("a");
    await runTarget({ cast, core, target: t });
    expect(core.applyDegree).toHaveBeenCalledTimes(1);
    const [combat, who, item, target, degree] = core.applyDegree.mock.calls[0];
    expect(combat).toBe(caster.combat); expect(who).toBe(caster); expect(target).toBe(t);
    expect(item.name).toBe("Chaotic Spell");
    expect(degree).toEqual({ none: false, conditions: [{ slug: "sickened", value: 1, sourceFamily: "chaotic-spell" }], immuneSeconds: null, penalties: [] });
  });
  it("6 Sonic: Deafened for 2 rounds (12 seconds)", async () => {
    const cast = makeCast(); const core = makeCore(6);
    await runTarget({ cast, core, target: targetOf("a") });
    expect(core.applyDegree.mock.calls[0][4].conditions).toEqual([{ slug: "deafened", value: null, durationSeconds: 12, sourceFamily: "chaotic-spell" }]);
  });
  it("3 Electricity: Off-Guard until the end of the caster's next turn", async () => {
    const cast = makeCast(); const core = makeCore(3);
    await runTarget({ cast, core, target: targetOf("a") });
    expect(core.applyDegree.mock.calls[0][4].conditions).toEqual([{ slug: "off-guard", value: null, durationSeconds: "actorNextTurnEnd", sourceFamily: "chaotic-spell" }]);
  });
  it("2 Cold: the -10 ft Speed effect is created with the caster's initiative", async () => {
    const cast = makeCast(); const core = makeCore(2); const t = targetOf("a");
    await runTarget({ cast, core, target: t });
    expect(core.applyDegree).not.toHaveBeenCalled();
    expect(core.createSpeedEffect).toHaveBeenCalledTimes(1);
    const [who, target, plan] = core.createSpeedEffect.mock.calls[0];
    expect(who).toBe(caster); expect(target).toBe(t);
    expect(plan).toMatchObject({ kind: "speedPenalty", feet: 10, effectUuid: "Compendium.pf2e.feat-effects.Item.sgK3JkyLbXLoNjPI" });
  });
  it("4 Fire: persistent fire of the cast rank (3, and a heightened 5) through applyPersistent", async () => {
    for (const rank of [3, 5]) {
      const cast = makeCast(); const core = makeCore(4); const t = targetOf("a");
      await runTarget({ cast, core, target: t, spell: { ...SPELL, rank } });
      expect(core.applyPersistent).toHaveBeenCalledTimes(1);
      expect(core.applyPersistent.mock.calls[0][1]).toMatchObject({ kind: "persistent", formula: `${rank}[persistent,fire]` });
      expect(core.applyPersistent.mock.calls[0][0]).toBe(t);
    }
  });
  it("5 Force: nothing is applied and no card line is posted", async () => {
    const cast = makeCast(); const core = makeCore(5);
    await runTarget({ cast, core, target: targetOf("a") });
    for (const k of ["applyDegree", "createSpeedEffect", "applyPersistent", "gmCard"]) expect(core[k]).not.toHaveBeenCalled();
  });
  it("posts one GM card line per creature that took an effect, naming the d6, the type and the effect", async () => {
    const cast = makeCast(); const core = makeCore(1);
    await runTarget({ cast, core, target: targetOf("Goblin") });
    expect(core.gmCard).toHaveBeenCalledTimes(1);
    expect(core.gmCard.mock.calls[0][0]).toMatch(/Chaotic Spell.*d6 1.*acid.*Goblin.*applied/s);
  });
});

describe("applyChaoticEffect: only a creature the spell damaged", () => {
  it("a creature whose HP did not change (missed, resisted to 0, saved) gets nothing and no line", async () => {
    const cast = makeCast(); const core = makeCore(1); const t = targetOf("a");
    await runTarget({ cast, core, target: t, deal: false });
    for (const k of ["applyDegree", "createSpeedEffect", "applyPersistent", "gmCard"]) expect(core[k]).not.toHaveBeenCalled();
  });
  it("a creature that never had its HP recorded (no damage seam ran) gets nothing", async () => {
    const cast = makeCast(); cast.chaotic.row = CHAOTIC_SPELL_TABLE[0]; cast.chaotic.d6 = 1;
    const core = makeCore(1);
    await applyChaoticEffect({ cast, combatant: caster, target: targetOf("a"), spell: SPELL, outcome: "failure", core });
    expect(core.applyDegree).not.toHaveBeenCalled();
  });
  it("damage absorbed by temporary HP still counts as damage", async () => {
    const cast = makeCast(); const core = makeCore(1); const t = targetOf("a", 10, 20);
    await runTarget({ cast, core, target: t });
    expect(t.actor.system.attributes.hp.value).toBe(10);
    expect(core.applyDegree).toHaveBeenCalledTimes(1);
  });
  it("in a three-target cast only the damaged creatures get the effect", async () => {
    const cast = makeCast(); const core = makeCore(1);
    const a = targetOf("a"); const b = targetOf("b"); const c = targetOf("c");
    await runTarget({ cast, core, target: a });
    await runTarget({ cast, core, target: b, deal: false });
    await runTarget({ cast, core, target: c });
    expect(core.rollD6).toHaveBeenCalledTimes(1);
    expect(core.applyDegree.mock.calls.map((x) => x[3].id)).toEqual([a.id, c.id]);
  });
  it("a creature reduced to 0 HP and defeated by the damage still takes the effect (it lost HP)", async () => {
    const cast = makeCast(); const core = makeCore(1); const t = targetOf("a", 5, 0, { isDefeated: true });
    await runTarget({ cast, core, target: t });
    expect(t.actor.system.attributes.hp.value).toBe(-2);
    expect(core.applyDegree).toHaveBeenCalledTimes(1);
  });
  it("a target whose actor is gone is skipped without throwing", async () => {
    const cast = makeCast(); const core = makeCore(1); const t = targetOf("a");
    await shapeDamageRoll(FIRE_ROLL(), { castOptions: cast, combatant: caster, target: t, spell: SPELL, core });
    t.actor = null;
    await expect(applyChaoticEffect({ cast, combatant: caster, target: t, spell: SPELL, outcome: "failure", core })).resolves.toBeUndefined();
    expect(core.applyDegree).not.toHaveBeenCalled();
  });
});

describe("applyChaoticEffect: a failing core call is caught", () => {
  it("logs and lets the spell's own result stand", async () => {
    const err = vi.spyOn(console, "error").mockImplementation(() => {});
    const cast = makeCast(); const core = makeCore(1, { applyDegree: vi.fn(async () => { throw new Error("boom"); }) });
    await expect(runTarget({ cast, core, target: targetOf("a") })).resolves.toBeDefined();
    expect(err).toHaveBeenCalled();
    err.mockRestore();
  });
  it("a failing d6 core call in shapeDamageRoll and a failing HP read never throw", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const cast = makeCast();
    const t = targetOf("a"); Object.defineProperty(t.actor, "system", { get() { throw new Error("no system"); } });
    await expect(shapeDamageRoll(FIRE_ROLL(), { castOptions: cast, combatant: caster, target: t, spell: SPELL, core: makeCore(2) })).resolves.toBeDefined();
    warn.mockRestore();
  });
});

// --- the default Foundry-side steps (globals faked with the live shapes) -----------------------------------------------

describe("the default core steps", () => {
  const saved = {};
  beforeEach(() => { for (const k of ["Roll", "ChatMessage", "fromUuid", "game", "CONFIG"]) saved[k] = globalThis[k]; });
  afterEach(() => { for (const k of Object.keys(saved)) { if (saved[k] === undefined) delete globalThis[k]; else globalThis[k] = saved[k]; } });

  it("rollChaoticD6 evaluates a 1d6, posts it as a roll message and returns the total", async () => {
    const posted = [];
    globalThis.Roll = class { constructor(f) { this.formula = f; } async evaluate() { this.total = 4; return this; } async toMessage(data) { posted.push({ roll: this, data }); } };
    globalThis.ChatMessage = { getSpeaker: ({ token }) => ({ token }) };
    const n = await rollChaoticD6(caster, { rollForActor: async (_actor, roll) => roll.evaluate() });
    expect(n).toBe(4);
    expect(posted).toHaveLength(1);
    expect(posted[0].roll.formula).toBe("1d6");
    expect(posted[0].data.flavor).toMatch(/Chaotic Spell/);
  });

  it("createChaoticSpeedEffect builds the system effect on the target with the caster's initiative as `start`", async () => {
    const source = { name: "Effect: Chaotic Spell", type: "effect", system: { start: { value: 0, initiative: null }, duration: { value: 1, unit: "rounds", expiry: "turn-end", sustained: false } }, flags: {} };
    globalThis.fromUuid = vi.fn(async () => ({ toObject: () => JSON.parse(JSON.stringify(source)) }));
    globalThis.game = { time: { worldTime: 1234 } };
    const t = targetOf("a"); t.actor.createEmbeddedDocuments = vi.fn(async () => [{}]);
    const ok = await createChaoticSpeedEffect(caster, t, { kind: "speedPenalty", feet: 10, effectUuid: "Compendium.pf2e.feat-effects.Item.sgK3JkyLbXLoNjPI" });
    expect(ok).toBe(true);
    expect(globalThis.fromUuid).toHaveBeenCalledWith("Compendium.pf2e.feat-effects.Item.sgK3JkyLbXLoNjPI");
    const [kind, docs] = t.actor.createEmbeddedDocuments.mock.calls[0];
    expect(kind).toBe("Item");
    expect(docs[0].system.start).toEqual({ value: 1234, initiative: 17 });
    expect(docs[0].system.duration).toEqual(source.system.duration);
  });
  // #3507: LIVE (ops-verifier, v0.134.467): the created Effect: Chaotic Spell carried the TARGET's initiative (goblin 15, caster 23) because pf2e's
  // EffectPF2e._preCreate overwrote system.start and effect-start-stamp.mjs only re-stamps effects carrying this module's flag. The real
  // pf2e pack effect has no module flag; the stamp must now accept the creation data and write the caster's initiative back.
  it("the Speed effect's creation data is stampable and the real stamp restores the CASTER's initiative over the target's (#3507)", async () => {
    const source = { name: "Effect: Chaotic Spell", type: "effect", system: { start: { value: 0, initiative: null }, duration: { value: 1, unit: "rounds", expiry: "turn-end", sustained: false } } }; // the pack shape: no flags at all
    globalThis.fromUuid = vi.fn(async () => ({ toObject: () => JSON.parse(JSON.stringify(source)) }));
    globalThis.game = { time: { worldTime: 1234 } };
    const t = targetOf("goblin"); t.actor.createEmbeddedDocuments = vi.fn(async () => [{}]);
    const wizard = { ...caster, initiative: 23 };
    await createChaoticSpeedEffect(wizard, t, { kind: "speedPenalty", feet: 10, effectUuid: "x" });
    const data = t.actor.createEmbeddedDocuments.mock.calls[0][1][0];
    const doc = { type: "effect", name: data.name, isOwned: true, parent: { uuid: "Actor.goblin" }, _source: { system: { start: { value: 1234, initiative: 15 } } }, updateSource: vi.fn() }; // pf2e wrote the target's 15
    expect(isStampableEffect(doc, data)).toBe(true);
    stampEffectStart(doc, data);
    expect(doc.updateSource).toHaveBeenCalledWith({ "system.start": { value: 1234, initiative: 23 } });
  });
  it("a caster with no initiative leaves the effect unstamped (fails open) and the flag keeps the combat-scoped sweep tag", async () => {
    const source = { name: "Effect: Chaotic Spell", type: "effect", system: { start: { value: 0, initiative: null }, duration: { value: 1, unit: "rounds", expiry: "turn-end", sustained: false } } };
    globalThis.fromUuid = vi.fn(async () => ({ toObject: () => JSON.parse(JSON.stringify(source)) }));
    globalThis.game = { time: { worldTime: 5 } };
    const t = targetOf("goblin"); t.actor.createEmbeddedDocuments = vi.fn(async () => [{}]);
    await createChaoticSpeedEffect({ ...caster, initiative: null }, t, { kind: "speedPenalty", feet: 10, effectUuid: "x" });
    const data = t.actor.createEmbeddedDocuments.mock.calls[0][1][0];
    expect(isStampableEffect({ type: "effect", isOwned: true }, data)).toBe(false);
    expect(data.flags["pf2e-dungeon-crawl"]).toMatchObject({ chaoticSpell: true, endsWithCombat: true });
  });
  // #3479: a troop target is several unlinked tokens with their own actors; LIVE: combatant.tokens holds ONE entry, the others only via actor.otherSegments
  const segmentOf = (id, { immune = false } = {}) => {
    const seg = { id: `A-${id}`, uuid: `Actor.${id}`, type: "npc", name: id, system: { traits: { value: ["troop"] } }, itemTypes: { effect: [] }, otherSegments: [] };
    seg.createEmbeddedDocuments = vi.fn(async (_t, sources) => (immune ? [] : sources.map((src, i) => { const d = { ...structuredClone(src), id: `${id}-fx${i}`, parent: seg }; seg.itemTypes.effect.push(d); return d; })));
    return seg;
  };
  const troopTarget = (n, { dropOwn = false } = {}) => {
    const t = targetOf("troop");
    const own = Object.assign(t.actor, { uuid: "Actor.troop", type: "npc", system: { ...t.actor.system, traits: { value: ["troop"] } }, itemTypes: { effect: [] } });
    const others = Array.from({ length: n - 1 }, (_, i) => segmentOf(`s${i + 1}`));
    own.otherSegments = others;
    const effectsRef = own.itemTypes.effect;
    own.createEmbeddedDocuments = vi.fn(async (_t, sources) => (dropOwn ? [] : sources.map((src, i) => { const d = { ...structuredClone(src), id: `own-fx${i}`, parent: own }; effectsRef.push(d); return d; })));
    return { t, own, others };
  };
  const speedSource = { name: "Effect: Chaotic Spell", type: "effect", system: { start: { value: 0, initiative: null }, duration: { value: 1, unit: "rounds", expiry: "turn-end", sustained: false } }, flags: {} };
  it("createChaoticSpeedEffect on a troop target: every segment actor gets the Speed effect", async () => {
    globalThis.fromUuid = vi.fn(async () => ({ toObject: () => JSON.parse(JSON.stringify(speedSource)) }));
    globalThis.game = { time: { worldTime: 1234 } };
    const { t, own, others } = troopTarget(3);
    expect(await createChaoticSpeedEffect(caster, t, { kind: "speedPenalty", feet: 10, effectUuid: "x" })).toBe(true);
    expect(own.itemTypes.effect).toHaveLength(1);
    for (const o of others) expect(o.itemTypes.effect.map((e) => e.name), o.id).toEqual(["Effect: Chaotic Spell"]);
  });
  it("createChaoticSpeedEffect: the own actor dropping it (resolves []) is false (not applied) and no other segment gets it", async () => {
    globalThis.fromUuid = vi.fn(async () => ({ toObject: () => JSON.parse(JSON.stringify(speedSource)) }));
    globalThis.game = { time: { worldTime: 1234 } };
    const { t, others } = troopTarget(3, { dropOwn: true });
    expect(await createChaoticSpeedEffect(caster, t, { effectUuid: "x" })).toBe(false);
    for (const o of others) expect(o.createEmbeddedDocuments).not.toHaveBeenCalled();
  });
  it("createChaoticSpeedEffect returns false when the effect cannot be found or built", async () => {
    globalThis.fromUuid = vi.fn(async () => null);
    globalThis.game = { time: { worldTime: 1 } };
    const t = targetOf("a"); t.actor.createEmbeddedDocuments = vi.fn();
    expect(await createChaoticSpeedEffect(caster, t, { effectUuid: "x" })).toBe(false);
    expect(t.actor.createEmbeddedDocuments).not.toHaveBeenCalled();
  });

  it("applyChaoticPersistent evaluates a flat persistent roll and applies it through applyDamage", async () => {
    const made = [];
    class DamageRoll { constructor(f) { this.formula = f; made.push(this); } async evaluate() { this.evaluated = true; return this; } }
    globalThis.CONFIG = { Dice: { rolls: [class Roll {}, DamageRoll] } };
    const t = targetOf("a"); t.actor.applyDamage = vi.fn(async () => {});
    const ok = await applyChaoticPersistent(t, { kind: "persistent", type: "fire", formula: "3[persistent,fire]" }, "failure");
    expect(ok).toBe(true);
    expect(made[0].formula).toBe("3[persistent,fire]");
    expect(made[0].evaluated).toBe(true);
    expect(t.actor.applyDamage).toHaveBeenCalledWith({ damage: made[0], token: t.token, outcome: "failure" });
  });
});
