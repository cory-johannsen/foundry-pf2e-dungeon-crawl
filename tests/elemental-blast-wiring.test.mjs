// #2494: Elemental Blast through the REAL seams: getPendingAgentTurn (entries -> vocabulary -> candidates) and
// applyAgentDecision (the feat dispatch -> executor -> damage seam). Only the Foundry document layer and the system's
// `game.pf2e.ElementalBlast` class are faked. Everything the fake class does is "unverified live" except its handle,
// the config shape and the damage-formula behaviour read by the ops-verifier (see tests/helpers/elemental-blast-fixture.mjs).
import { describe, it, expect, vi, beforeEach } from "vitest";
import { readFileSync } from "node:fs";
import { applyAgentDecision, getPendingAgentTurn } from "../scripts/dungeon-combat.mjs";
import { installGlobals, makeCombatant, makeCombat, makeStrike, makeWeapon, turnState } from "./helpers/feat-execution-fixture.mjs";
import { kineticist, liveAirConfig, blastItem } from "./helpers/elemental-blast-fixture.mjs";
import { readCombatSource } from "./helpers/combat-source.mjs";

const SLUG = (el, dt, rng, cost) => `elemental-blast-${el}-${dt}-${rng}-${cost}`;
class Targets extends Set { first() { return [...this].at(0) ?? null; } }
const tokenObject = (id) => ({ id, setTarget: vi.fn(function (state, opts = {}) { const t = game.user.targets; if (opts.releaseOthers) t.clear(); state ? t.add(this) : t.delete(this); }) });

function setup({ aura = true, handle = true, picks, outcome = "success", foeGx = 4, attackNull = false } = {}) {
  installGlobals();
  globalThis.game.settings = { get: () => undefined };
  const log = [];
  const prior = tokenObject("prior");
  game.user.targets = new Targets([prior]);
  const foeToken = tokenObject("foe-tok");
  if (handle) {
    game.pf2e = { ElementalBlast: class {
      constructor(actor) { this.actor = actor; this.item = blastItem(); this.configs = [liveAirConfig()]; }
      async attack(a) {
        log.push(["attack", a, game.user.targets.first()?.id]);
        if (attackNull) return null;
        game.messages.contents.push({ flags: { pf2e: { context: { outcome } } } });
        return { degreeOfSuccess: outcome === "criticalSuccess" ? 3 : outcome === "success" ? 2 : 1 };
      }
      async damage(a) { log.push(["damage", a, game.user.targets.first()?.id]); return { total: 7, instances: [{ type: a.damageType }] }; }
    } };
  }
  const weapon = makeWeapon({ id: "w", slug: "fist" });
  const attacker = makeCombatant({ id: "atk", gx: 0, gy: 0, disposition: -1, type: "character", actions: [makeStrike(weapon)] });
  attacker.initiative = 17;
  const base = kineticist({ aura, live: true });
  Object.assign(attacker.actor, { items: base.items, flags: base.flags, rollOptions: base.rollOptions, level: 5, getActiveTokens: () => [{}], getFlag: () => undefined, setFlag: vi.fn(async () => {}), unsetFlag: vi.fn(async () => {}) });
  attacker.actor.itemTypes.feat = base.itemTypes.feat;
  attacker.actor.itemTypes.action = base.itemTypes.action;
  attacker.actor.itemTypes.effect = base.itemTypes.effect;
  const foeC = makeCombatant({ id: "opp", gx: foeGx, gy: 0, disposition: 1 });
  Object.assign(foeC.actor, { conditions: [], getCondition: () => null, armorClass: { value: 18 }, size: "med", isImmuneTo: () => false });
  foeC.actor.attributes = { immunities: [], weaknesses: [], resistances: [], hp: { value: 20, max: 20 } };
  foeC.token.object = foeToken;
  const combat = makeCombat(attacker, [foeC], { picks: picks ?? [{ type: "feat", slug: SLUG("air", "electricity", "ranged", 1), targetId: "opp", rationale: "r" }] });
  combat.turns = [attacker, foeC];
  for (const c of [attacker, foeC]) c.parent = combat;
  attacker.actor.combat = combat;
  return { combat, attacker, foeC, log, prior, foeToken };
}
const ids = async (combat) => (await getPendingAgentTurn(combat)).candidates.map((c) => c.id);

describe("Elemental Blast: the vocabulary reaches the candidates", () => {
  it("is a real candidate while the aura is up, and only then", async () => {
    expect(await ids(setup().combat)).toContain("feat:eb1:opp:elemental-blast-air-electricity-ranged-1");
    expect(await ids(setup({ aura: false }).combat)).not.toContain("feat:eb1:opp:elemental-blast-air-electricity-ranged-1");
  });
  it("offers nothing (and does not throw) without the system handle", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    expect((await ids(setup({ handle: false }).combat)).some((i) => i.includes("elemental-blast"))).toBe(false);
  });
});

describe("Elemental Blast: the dispatch runs the executor and the damage seam", () => {
  const go = async (opts = {}) => {
    const s = setup(opts);
    await getPendingAgentTurn(s.combat);
    await applyAgentDecision(s.combat, "atk", "feat:eb1:opp:elemental-blast-air-electricity-ranged-1", "r");
    return s;
  };
  it("a hit: one attack call and one damage call at the enemy, the damage applied, 1 action spent, the user's target restored", async () => {
    const s = await go();
    expect(s.log.map((l) => l[0])).toEqual(["attack", "damage"]);
    expect(s.log[0][1]).toEqual({ element: "air", damageType: "electricity", melee: false, mapIncreases: 0 });
    expect(s.log[0][2]).toBe("foe-tok");
    expect(s.log[1][1]).toEqual({ element: "air", damageType: "electricity", melee: false, outcome: "success", actionCost: 1 });
    expect(s.foeC.actor.applyDamage).toHaveBeenCalledTimes(1);
    expect(s.foeC.actor.applyDamage.mock.calls[0][0]).toMatchObject({ outcome: "success", token: s.foeC.token });
    expect(turnState(s.combat).actionsRemaining).toBe(2);
    expect([...game.user.targets].map((t) => t.id)).toEqual(["prior"]);
  });
  it("a blast that drops the enemy to 0 HP runs the defeat seam (the dispatcher's defeat step reached the executor)", async () => {
    const s = setup();
    s.foeC.actor.applyDamage = vi.fn(async () => { s.foeC.actor.system.attributes.hp.value = 0; });
    s.foeC.toggleDefeated = vi.fn(async () => {});
    await getPendingAgentTurn(s.combat);
    await applyAgentDecision(s.combat, "atk", "feat:eb1:opp:elemental-blast-air-electricity-ranged-1", "r");
    expect(s.foeC.actor.applyDamage).toHaveBeenCalledTimes(1);
    expect(s.foeC.toggleDefeated).toHaveBeenCalledTimes(1);
  });
  it("a critical success passes criticalSuccess through", async () => {
    const s = await go({ outcome: "criticalSuccess" });
    expect(s.log[1][1].outcome).toBe("criticalSuccess");
    expect(s.foeC.actor.applyDamage.mock.calls[0][0].outcome).toBe("criticalSuccess");
  });
  it("a miss deals no damage but the target is still restored", async () => {
    const s = await go({ outcome: "failure" });
    expect(s.log.map((l) => l[0])).toEqual(["attack"]);
    expect(s.foeC.actor.applyDamage).not.toHaveBeenCalled();
    expect([...game.user.targets].map((t) => t.id)).toEqual(["prior"]);
  });
  it("a null attack (out of range) spends no action", async () => {
    const s = await go({ attackNull: true });
    expect(turnState(s.combat).actionsRemaining).toBe(3);
    expect([...game.user.targets].map((t) => t.id)).toEqual(["prior"]);
  });
  it("the 2-action variant spends 2 actions and passes actionCost 2", async () => {
    const s = setup({ picks: [{ type: "feat", slug: SLUG("air", "slashing", "ranged", 2), targetId: "opp", rationale: "r" }] });
    await getPendingAgentTurn(s.combat);
    await applyAgentDecision(s.combat, "atk", "feat:eb1:opp:elemental-blast-air-slashing-ranged-2", "r");
    expect(s.log[1][1]).toMatchObject({ damageType: "slashing", actionCost: 2 });
    expect(turnState(s.combat).actionsRemaining).toBe(1);
  });
});

describe("dungeon-combat.mjs keeps only the call-throughs (#2388)", () => {
  const src = readCombatSource().split("\n");
  const hits = src.filter((l) => /elemental-blast|blastEntries|executeElementalBlast|elementalBlast/.test(l));
  // #2169: the entries line is now the `...blastVocabulary(...)` spread (tests/two-element-infusion-wiring.test.mjs asserts it): it returns
  // the single-element list as `elementalBlastEntries` together with the Two-Element Infusion lists.
  it("has exactly one import and one dispatch line, each a single line (the entries come through blastVocabulary, #2169)", () => {
    // #2728 PR 10: the combined source (core + series modules) now holds two import lines, one per file that uses the module: the core's
    // `executeElementalBlast` and combat-self-and-casts.mjs's `blastUnlockEntries` (the entries code moved with the NPC self vocabulary).
    expect(hits.length).toBe(3);
    expect(hits.filter((l) => /^import /.test(l)).length).toBe(2);
    expect(hits.filter((l) => /^import \{ executeElementalBlast \} from/.test(l)).length).toBe(1);
    expect(hits.filter((l) => /^import \{ blastUnlockEntries \} from/.test(l)).length).toBe(1);
    expect(hits.filter((l) => /candidate\.kind === "elementalBlast".*executeElementalBlast\(/.test(l)).length).toBe(1);
    expect(src.filter((l) => /blastEntries\(/.test(l)).length).toBe(0);
  });
});
