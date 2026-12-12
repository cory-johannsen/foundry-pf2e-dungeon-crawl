// #1859 (live failure on 0.134.79): the trigger read `strikeDamaged`, which the sequence runner dropped, so
// no ally was ever offered the reaction. These tests drive the REAL path: the shipped Coordinated Charge
// entry -> executeTargetedActionFeat -> runSequence -> the real stride/strike step executors -> the real
// trigger, with the Strike's damage changing the target's live hit points (`system.attributes.hp.value`,
// read as value + temp) and its outcome read from the chat message's `flags.pf2e.context.outcome`.
import { readFileSync } from "node:fs";
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { applyAgentDecision } from "../scripts/dungeon-combat.mjs";
import { FEAT_ACTION_OVERRIDES } from "../scripts/feat-action-overrides.mjs";
import { runSequence } from "../scripts/feat-action-sequences.mjs";
import { installGlobals, makeCombatant, makeCombat, makeStrike, makeWeapon, MODULE_ID } from "./helpers/feat-execution-fixture.mjs";

const SHIPPED = new Map(FEAT_ACTION_OVERRIDES);
const SLUG = "coordinated-charge";
// the REAL feat text and traits (the shipped entry pins its description), from the audit fixture
const ROW = JSON.parse(readFileSync(new URL("./fixtures/archetype-mythic-feat-audit.json", import.meta.url), "utf8")).entries.find((e) => e.slug === SLUG);

const feat = () => ({
  id: "cc1", slug: SLUG, name: ROW.name, uuid: "Actor.atk.Item.cc1", type: ROW.type, img: "f.webp",
  system: { actionType: { value: ROW.actionType }, actions: { value: ROW.actions }, traits: { value: [...ROW.traits] }, frequency: ROW.frequency, selfEffect: null, rules: [], description: { value: ROW.description } },
  flags: { pf2e: { rulesSelections: {} } },
  toMessage: vi.fn(async () => {}),
  update: vi.fn(async () => {}),
});

function strike({ outcome = "success", damage = 7 } = {}) {
  const weapon = makeWeapon({ id: "w-sword", slug: "longsword" });
  weapon.system.damage = { damageType: "slashing" };
  weapon.system.range = null;
  const s = makeStrike(weapon);
  s.totalModifier = 10;
  for (const variant of s.variants) {
    variant.roll = vi.fn(async () => {
      game.messages.contents.push({ flags: { pf2e: { context: { outcome } } }, rolls: [{ total: 20, dice: [{ faces: 20, results: [{ result: 12, active: true }] }] }] });
    });
  }
  s.damage = vi.fn(async () => ({ total: damage, alter: async () => ({ total: damage * 2 }) }));
  s.critical = vi.fn(async (...a) => s.damage(...a));
  return s;
}

function foeAt(gx, { dmgToHp = true, damage = 7, resist = false } = {}) {
  const c = makeCombatant({ id: "foe", gx, gy: 1, disposition: 1 });
  c.actor.armorClass = { value: 18 };
  c.actor.size = "med";
  c.toggleDefeated = vi.fn(async () => {});
  c.actor.isImmuneTo = vi.fn(() => false);
  c.actor.items = [];
  // live shape: hp is { value, max, temp } under system.attributes.hp
  c.actor.system.attributes.hp = { value: 30, max: 30, temp: 0 };
  c.actor.applyDamage = vi.fn(async () => {
    if (resist || !dmgToHp) return; // fully resisted or absorbed: no HP lost
    c.actor.system.attributes.hp.value -= damage;
  });
  return c;
}

function ally(id, gx, gy = 1) {
  const c = makeCombatant({ id, gx, gy, disposition: -1, type: "npc", speed: 30 });
  return c;
}

function setup({ outcome = "success", foeOptions = {}, allies = [ally("ally", 2)] } = {}) {
  const item = feat();
  const strikes = [strike({ outcome })];
  const attacker = makeCombatant({ id: "atk", gx: 0, gy: 1, disposition: -1, type: "character", feat: [item], actions: strikes, speed: 40 });
  attacker.actor.level = 14;
  attacker.actor.getActiveTokens = () => [{}];
  const foe = foeAt(9, foeOptions);
  const combat = makeCombat(attacker, [foe, ...allies], { actionsRemaining: 3, picks: [{ type: "feat", slug: SLUG, targetId: foe.id, rationale: "r" }], width: 40 });
  combat.turns = [attacker, foe, ...allies];
  for (const c of [attacker, foe, ...allies]) c.parent = combat;
  return { attacker, foe, combat, allies, item };
}

beforeEach(() => {
  installGlobals();
  globalThis.game.settings = { get: () => undefined };
  FEAT_ACTION_OVERRIDES.clear();
  for (const [slug, entry] of SHIPPED) FEAT_ACTION_OVERRIDES.set(slug, entry);
});
afterEach(() => vi.restoreAllMocks());

const allyReacted = (a) => a.token.move.mock.calls.length > 0;

describe("Coordinated Charge through the real sequence run (#1859)", () => {
  it("a hit that takes HP raises the reaction: the AI ally Strides closer and its reaction is spent", async () => {
    const { attacker, foe, combat, allies } = setup();
    const startX = allies[0].token.x;
    await applyAgentDecision(combat, "atk", "feat:cc1:foe", "r");
    expect(foe.actor.system.attributes.hp.value).toBeLessThan(30); // the Strike really damaged
    expect(allyReacted(allies[0])).toBe(true);
    expect(allies[0].token.x).toBeGreaterThan(startX);
    void attacker;
  });

  it("a miss raises nothing", async () => {
    const { combat, allies } = setup({ outcome: "failure" });
    await applyAgentDecision(combat, "atk", "feat:cc1:foe", "r");
    expect(allyReacted(allies[0])).toBe(false);
  });

  it("a hit whose damage is fully absorbed (HP unchanged) raises nothing", async () => {
    const { foe, combat, allies } = setup({ foeOptions: { resist: true } });
    await applyAgentDecision(combat, "atk", "feat:cc1:foe", "r");
    expect(foe.actor.system.attributes.hp.value).toBe(30);
    expect(allyReacted(allies[0])).toBe(false);
  });

  it("a critical hit raises it too", async () => {
    const { combat, allies } = setup({ outcome: "criticalSuccess" });
    await applyAgentDecision(combat, "atk", "feat:cc1:foe", "r");
    expect(allyReacted(allies[0])).toBe(true);
  });
});

describe("runSequence's result carries the Strike's damage flag (#1859)", () => {
  const run = (strikeResult) =>
    runSequence({
      descriptor: { slug: SLUG, params: SHIPPED.get(SLUG).params },
      combat: {}, combatant: {}, target: {},
      deps: { stride: async () => ({ started: true, text: "strides" }), strike: async () => strikeResult },
    });
  it("strikeDamaged runs parallel to strikeOutcomes, as the real strike step reports it", async () => {
    const result = await run({ started: true, performed: true, attacks: 1, strikeOutcomes: ["success"], strikeDamaged: [true], text: "hit" });
    expect(result.strikeOutcomes).toEqual(["success"]);
    expect(result.strikeDamaged).toEqual([true]);
  });
  it("a Strike that took no HP reports false; an outcome with no flag reports null, never damage", async () => {
    expect((await run({ started: true, attacks: 1, strikeOutcomes: ["success"], strikeDamaged: [false] })).strikeDamaged).toEqual([false]);
    expect((await run({ started: true, attacks: 1, strikeOutcomes: ["success"] })).strikeDamaged).toEqual([null]);
  });
  it("a sequence that never resolved a Strike has an empty array", async () => {
    const result = await runSequence({ descriptor: { slug: SLUG, params: SHIPPED.get(SLUG).params }, combat: {}, combatant: {}, target: {}, deps: { stride: async () => ({ started: false, text: "no route" }), strike: async () => ({}) } });
    expect(result.strikeDamaged).toEqual([]);
  });
});
