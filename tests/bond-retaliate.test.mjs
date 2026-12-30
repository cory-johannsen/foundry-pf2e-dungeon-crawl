import { readFileSync } from "node:fs";
import { describe, it, expect, beforeEach, vi } from "vitest";
import { rollAndApplyStrike, collectOtherTriggeredOptions } from "../scripts/dungeon-combat.mjs";
import { buildDerivedReactionDefs, classifyReactionItem } from "../scripts/npc-reaction-triggers.mjs";
import { findReactionOverride } from "../scripts/npc-reaction-overrides.mjs";
import { retaliateGate, applyRetaliateRiders } from "../scripts/bond-lifecycle.mjs";

// #2011: Retaliate (Chakanaj, Tattoo Guardian, Thorn Guardian) through the REAL reaction pipeline: the real pf2e 8.7.2 items
// (tests/fixtures/bond-lifecycle-slice.json) -> the reviewed override -> buildDerivedReactionDefs -> collectOtherTriggeredOptions
// -> executeCounterStrikeReaction (via rollAndApplyStrike). Fixtures carry the live shapes: the bond a plain-object actor flag,
// scene.tokens a Collection-like, a TokenDocument's `actor`, the guardian's token on its host's square (the co-location Bond
// writes).
const MODULE = "pf2e-dungeon-crawl";
const GRID = 100;
const SLICE = JSON.parse(readFileSync(new URL("./fixtures/bond-lifecycle-slice.json", import.meta.url), "utf8"));

let settings;
let idCounter;
let damageRolls;

function installFoundryStubs() {
  idCounter = 0;
  damageRolls = [];
  settings = { movementStepDelayMs: 0, agentServiceUrl: "", agentServiceApiKey: "k", dungeonRuns: {} };
  globalThis.foundry = { utils: { randomID: () => `rid${++idCounter}` } };
  globalThis.ChatMessage = {
    calls: [],
    create: async (data) => { ChatMessage.calls.push(data); return { id: `msg${ChatMessage.calls.length}`, ...data }; },
    getWhisperRecipients: () => [{ id: "gm1" }],
  };
  globalThis.CONFIG = {
    Dice: {
      rolls: [class DamageRoll {
        constructor(formula) { this.formula = formula; this.mult = 1; damageRolls.push(this); }
        async evaluate() { this.total = 7; return this; }
        async toMessage() {}
        async alter(mult) { const r = new this.constructor(this.formula); r.mult = mult; r.total = this.total * mult; return r; }
      }],
    },
  };
  globalThis.game = {
    user: { id: "gm1", isGM: true, flags: { pf2e: { settings: {} } }, update: async () => {} },
    users: { activeGM: { isSelf: true } },
    i18n: { format: (key, data) => `${key}|${JSON.stringify(data)}`, localize: (key) => key },
    messages: { contents: [], get(id) { return this.contents.find((m) => m.id === id) ?? null; } },
    combats: { contents: [], get(id) { return this.contents.find((c) => c.id === id) ?? null; } },
    settings: { get: (_m, key) => settings[key] },
    actors: { party: { members: [{ id: "pc-actor" }] } },
    pf2e: { Modifier: class { constructor(data) { Object.assign(this, data); } } },
  };
}
beforeEach(() => installFoundryStubs());

const d20 = (face) => ({ dice: [{ faces: 20, results: [{ result: face, active: true }] }] });

function strikeAction({ slug, label, outcome = "success", total = 25, dc = 20, natural = 10, damageTotal = 6 } = {}) {
  const rollCalls = [];
  return {
    type: "strike", ready: true, slug, label, traits: [],
    item: { slug, isRanged: false, system: { attackEffects: { value: [] } } },
    rollCalls,
    variants: [{
      roll: async (args) => {
        rollCalls.push(args);
        game.messages.contents.push({
          id: `atk${game.messages.contents.length}`,
          flags: { pf2e: { context: { type: "attack-roll", action: "strike", outcome, dc: { value: dc }, options: ["melee"] } } },
          rolls: [{ total, ...d20(natural) }],
        });
      },
    }],
    damage: async () => ({ total: damageTotal }),
    critical: async () => ({ total: damageTotal * 2 }),
  };
}

const realReaction = (guardian, id) => {
  const src = SLICE.actors.find((a) => a.name === guardian).items.find((i) => i.name === "Retaliate");
  return { ...structuredClone({ name: src.name, type: src.type, system: src.system }), id };
};

/** A combatant. `record`: the guardian's bond flag (a plain object). Its token has an id and an `actor` (live TokenDocument). */
function npc({ id, gx = 0, gy = 0, disposition = -1, items = [], strikes = [], record = null, agentControlled = true, name = id } = {}) {
  const flags = { agentControlled };
  const actorFlags = record ? { bond: record } : {};
  const applyDamageCalls = [];
  const actor = {
    id: `${id}-actor`, uuid: `Actor.${id}`, type: "npc", name, items, attributes: { shield: null },
    system: { actions: strikes, attributes: { hp: { value: 30 } }, movement: { speeds: { land: { value: 30 } } } },
    applyDamage: async (args) => applyDamageCalls.push(args),
    getFlag: (m, k) => (m === MODULE ? actorFlags[k] : undefined),
    unsetFlag: vi.fn(async (m, k) => { delete actorFlags[k]; }),
    flags: actorFlags,
  };
  const token = { id: `${id}-token`, x: gx * GRID, y: gy * GRID, width: 1, height: 1, disposition, hidden: false, move: async function (c) { Object.assign(this, c); }, actor };
  return { id, name, tokenId: token.id, isDefeated: false, token, getFlag: (_m, key) => flags[key], actor, applyDamageCalls };
}

function makeCombat(combatants) {
  const flags = { dungeonSlot: 1 };
  const byToken = new Map(combatants.map((c) => [c.token.id, c.token]));
  const combat = {
    id: "combat1", round: 1, turn: 0, started: true,
    combatants: Object.assign([...combatants], { get: (id) => combatants.find((c) => c.id === id) }),
    scene: { id: "scene1", grid: { size: GRID, distance: 5 }, walls: { contents: [] }, tokens: { get: (id) => byToken.get(id) ?? null, contents: [...byToken.values()], [Symbol.iterator]: () => byToken.values() } },
    getFlag: (_m, key) => flags[key],
    setFlag: async (_m, key, value) => { flags[key] = value; },
    flags,
  };
  game.combats.contents.push(combat);
  return combat;
}

const LIMB = { Chakanaj: ["leg", "Leg"], "Tattoo Guardian": ["ink-blade", "Ink Blade"], "Thorn Guardian": ["briar", "Briar"] };

/**
 * The board: the host at square (3,0); the guardian's token on the host's square; the attacker `gob` (hostile) at square
 * `attackerAt`; a bystander ally at (3,3). `record.hostTokenId` is the host's token id unless overridden.
 */
function setup(guardian, { state = "bonded", record = undefined, attackerAt = 2, strikeOutcome = "success", crit = false, withRecord = true } = {}) {
  const [slug, label] = LIMB[guardian];
  const strike = strikeAction({ slug, label, outcome: crit ? "criticalSuccess" : strikeOutcome });
  const host = npc({ id: "host", gx: 3, gy: 0, disposition: 1 });
  const g = npc({
    id: "g", gx: 3, gy: 0, disposition: 1, items: [realReaction(guardian, "g-retaliate")], strikes: [strike],
    record: record !== undefined ? record : withRecord ? { hostTokenId: "host-token", state } : null,
  });
  g.token.hidden = state === "bonded";
  const bystander = npc({ id: "bystander", gx: 3, gy: 3, disposition: 1 });
  const gob = npc({ id: "gob", gx: attackerAt, gy: 0, disposition: -1, strikes: [strikeAction({ slug: "claw", label: "Claw", total: 5, dc: 20, natural: 3, outcome: "failure" })] });
  const combat = makeCombat([gob, host, g, bystander]);
  return { combat, gob, host, g, bystander, strike };
}

describe("the three real Retaliate items through the reviewed override", () => {
  const CASES = [
    ["Chakanaj", "1cc2f8205abf64", "leg", "bonded"],
    ["Tattoo Guardian", "183b1f81b195c0", "ink blade", "bond"],
    ["Thorn Guardian", "1393f531e5c7a7", "briar", "bond"],
  ];
  it.each(CASES)("%s: the override matches its own text (hash %s) and classifies as an executable allyAttacked counter-Strike with limb %s", (guardian, hash, limb, gate) => {
    const item = realReaction(guardian, "x");
    const override = findReactionOverride(item);
    expect(override?.descriptionHash).toBe(hash);
    const classified = classifyReactionItem(item);
    expect(classified.executable).toBe(true);
    expect(classified.override).toBe(true);
    expect(classified.trigger).toEqual({ kind: "allyAttacked", params: { limb, rangeFeet: null, bondGate: gate } });
    expect(classified.effect.shape).toBe("counterStrike");
    expect(classified.effect.params.limb).toBe(limb);
    const [def] = buildDerivedReactionDefs({ items: [item] });
    expect(def).toMatchObject({ derived: true, triggers: ["allyAttacked"], limb, itemId: "x", triggerParams: { bondGate: gate } });
  });
  it("the Thorn Guardian's def carries the 2d6 bleed rider and the Chakanaj's the Impersonating note, the Tattoo Guardian's neither", () => {
    const riders = (g) => buildDerivedReactionDefs({ items: [realReaction(g, "x")] })[0].riders;
    expect(riders("Thorn Guardian")).toEqual({ onHitDamage: { formula: "2d6", type: "bleed" } });
    expect(riders("Chakanaj")).toEqual({ cardNote: expect.stringMatching(/Impersonat/i) });
    expect(riders("Tattoo Guardian")).toBeNull();
  });
  it.each(CASES)("%s: a changed text matches no override (the reaction is simply not recognized)", (guardian) => {
    const item = realReaction(guardian, "x");
    item.system.description.value = item.system.description.value.replace("Strike against the triggering creature", "Strike against any creature");
    expect(findReactionOverride(item)).toBeNull();
    expect(buildDerivedReactionDefs({ items: [item] })).toEqual([]);
    const tweaked = realReaction(guardian, "y");
    tweaked.system.description.value = `${tweaked.system.description.value}<p>Extra.</p>`;
    expect(findReactionOverride(tweaked)).toBeNull();
  });
  it("the pack's three Retaliate texts are the only ones: each is the slice's text (a drifted pack text would be unmatched)", () => {
    const root = process.env.PF2E_DATA_PACKS_DIR ?? `${process.env.HOME}/pf2e-data/packs/pf2e`;
    const files = { Chakanaj: "night-of-the-gray-death-bestiary/chakanaj.json", "Tattoo Guardian": "pathfinder-bestiary-3/tattoo-guardian.json", "Thorn Guardian": "strength-of-thousands-bestiary/book-6-shadows-of-the-ancients/thorn-guardian.json" };
    for (const [guardian, file] of Object.entries(files)) {
      const live = JSON.parse(readFileSync(`${root}/${file}`, "utf8")).items.find((i) => i.name === "Retaliate");
      expect(live.system.description.value, guardian).toBe(realReaction(guardian, "x").system.description.value);
    }
  });
});

describe("retaliateGate", () => {
  const w = (state) => setup("Chakanaj", { state });
  it("bonded-only mode (the Chakanaj): true for an attack on the bond's host while bonded, false while free", () => {
    const bonded = w("bonded");
    expect(retaliateGate(bonded.g.actor, bonded.combat.scene, "host-token", "bonded")).toBe(true);
    const free = w("free");
    expect(retaliateGate(free.g.actor, free.combat.scene, "host-token", "bonded")).toBe(false);
  });
  it("either-state mode (Tattoo and Thorn Guardian): true while bonded or free, only for the bond's own token", () => {
    for (const state of ["bonded", "free"]) {
      const s = w(state);
      expect(retaliateGate(s.g.actor, s.combat.scene, "host-token", "bond"), state).toBe(true);
      expect(retaliateGate(s.g.actor, s.combat.scene, "bystander-token", "bond"), state).toBe(false);
    }
  });
  it("is false with no record, a record whose host is gone, a defeated host, or an unknown mode", () => {
    const none = setup("Chakanaj", { withRecord: false });
    expect(retaliateGate(none.g.actor, none.combat.scene, "host-token", "bonded")).toBe(false);
    const gone = setup("Chakanaj", { record: { hostTokenId: "t-missing", state: "bonded" } });
    expect(retaliateGate(gone.g.actor, gone.combat.scene, "t-missing", "bonded")).toBe(false);
    const dead = w("bonded");
    dead.host.token.combatant = { isDefeated: true };
    expect(retaliateGate(dead.g.actor, dead.combat.scene, "host-token", "bonded")).toBe(false);
    const s = w("bonded");
    expect(retaliateGate(s.g.actor, s.combat.scene, "host-token", "sideways")).toBe(false);
    expect(retaliateGate(null, s.combat.scene, "host-token", "bond")).toBe(false);
  });
});

describe.each([["Chakanaj", "leg"], ["Tattoo Guardian", "ink-blade"], ["Thorn Guardian", "briar"]])("%s's Retaliate fires through the real collector and executor", (guardian, slug) => {
  it("an attack on the host by a creature in reach (measured from the host's square) draws the limb Strike, once per round", async () => {
    const s = setup(guardian, { attackerAt: 2 });
    await rollAndApplyStrike(s.combat, s.gob, s.host);
    expect(s.strike.rollCalls).toHaveLength(1);
    expect(s.combat.flags.reactionUsed).toEqual({ g: 1 });
    await rollAndApplyStrike(s.combat, s.gob, s.host);
    expect(s.strike.rollCalls).toHaveLength(1);
    expect(ChatMessage.calls.some((c) => String(c.content).includes("Retaliate"))).toBe(true);
    expect(slug).toBe(LIMB[guardian][0]);
  });
  it("is the real collector's option: the def, the reactor and the strike action it will use", () => {
    const s = setup(guardian, { attackerAt: 2 });
    const message = { flags: { pf2e: { context: { options: ["melee"], dc: { value: 20 } } } }, rolls: [{ total: 5, ...d20(3) }] };
    const options = collectOtherTriggeredOptions(s.combat, s.gob, s.host, message, "failure");
    expect(options.map((o) => [o.reactor.id, o.def.label, o.ctx.actionSlug])).toEqual([["g", "Retaliate", slug]]);
  });
  it("an attack on someone other than the host or ward is not answered", async () => {
    const s = setup(guardian, { attackerAt: 2 });
    await rollAndApplyStrike(s.combat, s.gob, s.bystander);
    expect(s.strike.rollCalls).toHaveLength(0);
    expect(s.combat.flags.reactionUsed).toBeUndefined();
  });
  it("an attacker beyond the guardian's reach from the host's square is not answered, one adjacent to it on the far side is", async () => {
    const s = setup(guardian, { attackerAt: 5 });
    await rollAndApplyStrike(s.combat, s.gob, s.host);
    expect(s.strike.rollCalls).toHaveLength(0);
    const near = setup(guardian, { attackerAt: 4 });
    await rollAndApplyStrike(near.combat, near.gob, near.host);
    expect(near.strike.rollCalls).toHaveLength(1);
  });
  it("an unbonded guardian (no record) does not answer an attack on a neighbour", async () => {
    const s = setup(guardian, { attackerAt: 2, withRecord: false });
    await rollAndApplyStrike(s.combat, s.gob, s.host);
    expect(s.strike.rollCalls).toHaveLength(0);
  });
  it("a guardian that is not agent-controlled or has already reacted this round does not answer", async () => {
    const s = setup(guardian, { attackerAt: 2 });
    s.g.getFlag = (_m, key) => (key === "agentControlled" ? false : undefined);
    await rollAndApplyStrike(s.combat, s.gob, s.host);
    expect(s.strike.rollCalls).toHaveLength(0);
    const used = setup(guardian, { attackerAt: 2 });
    used.combat.flags.reactionUsed = { g: 1 };
    await rollAndApplyStrike(used.combat, used.gob, used.host);
    expect(used.strike.rollCalls).toHaveLength(0);
  });
});

describe("free guardians", () => {
  it.each(["Tattoo Guardian", "Thorn Guardian"])("a free %s answers an attack on the ward it was bonded to", async (guardian) => {
    const s = setup(guardian, { state: "free", attackerAt: 2 });
    await rollAndApplyStrike(s.combat, s.gob, s.host);
    expect(s.strike.rollCalls).toHaveLength(1);
  });
  it("a free Chakanaj does not (its Retaliate requires it to be Bonded with a Host)", async () => {
    const s = setup("Chakanaj", { state: "free", attackerAt: 2 });
    await rollAndApplyStrike(s.combat, s.gob, s.host);
    expect(s.strike.rollCalls).toHaveLength(0);
  });
  it("a free guardian answers for its ward only: an attack on a bystander is not answered", async () => {
    const s = setup("Thorn Guardian", { state: "free", attackerAt: 2 });
    await rollAndApplyStrike(s.combat, s.gob, s.bystander);
    expect(s.strike.rollCalls).toHaveLength(0);
  });
});

describe("the Thorn Guardian's bleed", () => {
  it("a hit adds 2d6 bleed damage to the struck creature; a critical hit doubles it; a miss adds none", async () => {
    const hit = setup("Thorn Guardian", { attackerAt: 2 });
    await rollAndApplyStrike(hit.combat, hit.gob, hit.host);
    const bleed = damageRolls.filter((r) => r.formula.includes("bleed"));
    expect(bleed.map((r) => r.formula)).toEqual(["(2d6)[bleed]"]);
    // the creature struck is gob: its applyDamage saw the Strike's own damage and then the bleed roll
    expect(hit.gob.applyDamageCalls.some((c) => c.damage?.formula === "(2d6)[bleed]")).toBe(true);
    expect(hit.gob.applyDamageCalls.find((c) => c.damage?.formula === "(2d6)[bleed]").damage.mult).toBe(1);

    installFoundryStubs();
    const crit = setup("Thorn Guardian", { attackerAt: 2, crit: true });
    await rollAndApplyStrike(crit.combat, crit.gob, crit.host);
    expect(crit.gob.applyDamageCalls.find((c) => c.damage?.formula === "(2d6)[bleed]").damage.mult).toBe(2);

    installFoundryStubs();
    const miss = setup("Thorn Guardian", { attackerAt: 2, strikeOutcome: "failure" });
    await rollAndApplyStrike(miss.combat, miss.gob, miss.host);
    expect(miss.strike.rollCalls).toHaveLength(1);
    expect(damageRolls.filter((r) => r.formula.includes("bleed"))).toEqual([]);
  });
  it("the Tattoo Guardian and the Chakanaj add no bleed", async () => {
    for (const guardian of ["Tattoo Guardian", "Chakanaj"]) {
      installFoundryStubs();
      const s = setup(guardian, { attackerAt: 2 });
      await rollAndApplyStrike(s.combat, s.gob, s.host);
      expect(damageRolls.filter((r) => r.formula.includes("bleed")), guardian).toEqual([]);
    }
  });
  it("#3385: the Retaliate bleed hits the one attacker, so it passes no area-damage option", async () => {
    const applyBasicSaveDamage = vi.fn(async () => {});
    await applyRetaliateRiders({ onHitDamage: { formula: "2d6", type: "bleed" } }, { attacker: { name: "gob" }, reactor: { name: "g" }, outcome: "success" }, { applyBasicSaveDamage });
    expect(applyBasicSaveDamage).toHaveBeenCalledTimes(1);
    expect(applyBasicSaveDamage.mock.calls[0][4]).toEqual({ reactions: false }); // #4318: no area-damage option; the rider opts out of reactions
  });
  it("applyRetaliateRiders: no damage rolled for a miss or a missing rider, and a failing damage roll is a note, not a throw", async () => {
    const applyBasicSaveDamage = vi.fn(async () => {});
    const rider = { onHitDamage: { formula: "2d6", type: "bleed" } };
    expect(await applyRetaliateRiders(rider, { attacker: { name: "gob" }, reactor: { name: "g" }, outcome: "failure" }, { applyBasicSaveDamage })).toEqual([]);
    expect(await applyRetaliateRiders(null, { attacker: {}, reactor: {}, outcome: "success" }, { applyBasicSaveDamage })).toEqual([]);
    expect(applyBasicSaveDamage).not.toHaveBeenCalled();
    vi.spyOn(console, "error").mockImplementation(() => {});
    const notes = await applyRetaliateRiders(rider, { attacker: { name: "gob" }, reactor: { name: "g" }, outcome: "success" }, { applyBasicSaveDamage: async () => { throw new Error("boom"); } });
    expect(notes.join(" ")).toMatch(/bleed/i);
  });
});

describe("the Chakanaj's Impersonating note", () => {
  it("is on the reaction card (a GM note: Impersonation ends, not modelled); the other two cards carry none", async () => {
    const s = setup("Chakanaj", { attackerAt: 2 });
    await rollAndApplyStrike(s.combat, s.gob, s.host);
    const card = ChatMessage.calls.map((c) => String(c.content)).find((c) => c.includes("Retaliate"));
    expect(card).toMatch(/Impersonat/i);
    expect(card).toMatch(/not modelled/i);
    for (const guardian of ["Tattoo Guardian", "Thorn Guardian"]) {
      installFoundryStubs();
      const t = setup(guardian, { attackerAt: 2 });
      await rollAndApplyStrike(t.combat, t.gob, t.host);
      expect(ChatMessage.calls.map((c) => String(c.content)).find((c) => c.includes("Retaliate")), guardian).not.toMatch(/Impersonat/i);
    }
  });
});
