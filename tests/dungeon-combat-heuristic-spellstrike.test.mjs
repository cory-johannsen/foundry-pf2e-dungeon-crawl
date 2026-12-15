import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { bestSpellstrikeEntry } from "../scripts/heuristic-spellstrike.mjs";
import { armAgentTimeout, applyAgentDecision, getPendingAgentTurn } from "../scripts/dungeon-combat.mjs";
import { isSpellstrikeCharged } from "../scripts/agent-feature-state.mjs";
import { installGlobals, turnState, scriptedStrike, spellDoc, magusSetup, targetFixture } from "./helpers/magus-fixture.mjs";
import { makeCombatant, makeStrike, makeWeapon, makeCombat } from "./helpers/feat-execution-fixture.mjs";

// #2801: the agent service is down / timed out, so armAgentTimeout falls back to playHeuristicTurn. A Magus whose
// Spellstrike is OFFERED (charged, a prepared spell with a slot left, a foe in reach) plays it; otherwise the plain
// Strike as before. Driven through the REAL armAgentTimeout -> playHeuristicTurn path, no injected heuristic.

const MODULE = "pf2e-dungeon-crawl";
beforeEach(() => {
  installGlobals();
  globalThis.CONFIG.Dice.rolls = [class DamageRoll { constructor(formula) { this.formula = formula; } async evaluate() { this.total = 7; return this; } }];
  globalThis.ui = { notifications: { warn: vi.fn() } };
  globalThis.game.i18n.localize = (k) => k;
  vi.spyOn(console, "error").mockImplementation(() => {});
});
afterEach(() => vi.restoreAllMocks());

/** A prepared-entry Magus (live shape: slots.slotN.prepared = [{id, expended}]) with a charged Spellstrike next to an orc. */
function magus({ rank = 2, expended = false, outcomes = ["success"], charged = true, orcAt = 1 } = {}) {
  const strike = scriptedStrike("longsword", outcomes);
  const spell = spellDoc("ray-of-frost", { rank });
  const orc = targetFixture({ id: "orc", gx: orcAt, gy: 0 });
  const base = magusSetup({ strikes: [strike], spells: [spell], foes: [orc], picks: null, charged });
  base.entry.system.slots = { [`slot${rank}`]: { value: 1, max: 1, prepared: [{ id: spell.id, expended }] } };
  wire(base.combat, base.magus);
  return { ...base, strike, spell, orc };
}
function wire(combat, who) {
  combat.id = "combat-1";
  combat.nextTurn = vi.fn(async () => { combat.combatant = null; });
  globalThis.game.combats = { contents: [combat], has: (id) => id === combat.id };
  globalThis.game.combats.get = () => combat;
  void who;
}
const fire = (combat, who) => armAgentTimeout(combat, who, { delayMs: 0 });
const log = (combat) => combat.getFlag(MODULE, "agentLog") ?? [];

describe("heuristic fallback plays an offered Spellstrike (#2801)", () => {
  it("casts the spell, Strikes, spends the slot, logs a Spellstrike card record and ends the turn", async () => {
    const t = magus();
    await fire(t.combat, t.magus);
    expect(t.entry.cast).toHaveBeenCalledTimes(1);
    expect(t.strike.variants[0].roll).toHaveBeenCalledTimes(1);
    expect(isSpellstrikeCharged(t.combat, "mag")).toBe(false);
    const records = log(t.combat);
    expect(records).toHaveLength(1);
    expect(records[0].kind).toBe("spellstrike");
    expect(records[0].source).toBe("fallback");
    expect(t.combat.nextTurn).toHaveBeenCalledTimes(1);
  });

  it("does not also make the plain Strike (one Strike roll in all)", async () => {
    const t = magus();
    await fire(t.combat, t.magus);
    expect(t.strike.variants.reduce((n, v) => n + v.roll.mock.calls.length, 0)).toBe(1);
    expect(log(t.combat).some((r) => r.type === "strike")).toBe(false);
  });

  it("spends two actions (the second Strike variant is untouched, MAP is two attacks)", async () => {
    const t = magus();
    await fire(t.combat, t.magus);
    expect(turnState(t.combat).mapIncrement).toBe(2);
  });

  it("a foe two squares off: the Stride spends one action, so the Spellstrike's two leave none and the turn ends", async () => {
    const t = magus({ orcAt: 2 });
    await fire(t.combat, t.magus);
    expect(t.entry.cast).toHaveBeenCalledTimes(1);
    expect(turnState(t.combat).actionsRemaining).toBe(0);
    expect(log(t.combat).map((r) => r.type)).toEqual(["stride", "feat"]);
  });

  it("picks the highest-rank offered spell", async () => {
    const t = magus({ rank: 3 });
    const low = spellDoc("daze", { rank: 1 });
    t.entry.spells.contents.push(low);
    await fire(t.combat, t.magus);
    expect(log(t.combat)[0].kind).toBe("spellstrike");
    expect(t.spell.rollDamage).toHaveBeenCalledTimes(1);
    expect(low.rollDamage).not.toHaveBeenCalled();
  });
});

describe("heuristic fallback keeps the plain Strike when no Spellstrike is offered (#2801)", () => {
  it("no spell slot left: the plain Strike, no cast", async () => {
    const t = magus({ expended: true });
    await fire(t.combat, t.magus);
    expect(t.entry.cast).not.toHaveBeenCalled();
    expect(t.strike.variants[0].roll).toHaveBeenCalledTimes(1);
    expect(log(t.combat).map((r) => r.type)).toEqual(["strike"]);
    expect(t.combat.nextTurn).toHaveBeenCalledTimes(1);
  });

  it("Spellstrike spent (not charged): the plain Strike", async () => {
    const t = magus({ charged: false });
    await fire(t.combat, t.magus);
    expect(t.entry.cast).not.toHaveBeenCalled();
    expect(log(t.combat).map((r) => r.type)).toEqual(["strike"]);
  });

  it("a non-Magus is unchanged: the plain Strike and the turn ends", async () => {
    const weapon = makeWeapon({ id: "w", slug: "longsword" });
    const strike = makeStrike(weapon);
    const goblin = makeCombatant({ id: "gob", gx: 0, gy: 0, disposition: -1, actions: [strike] });
    const orc = targetFixture({ id: "orc", gx: 1, gy: 0 });
    const combat = makeCombat(goblin, [orc], { picks: null });
    wire(combat, goblin);
    await fire(combat, goblin);
    expect(strike.variants[0].roll).toHaveBeenCalledTimes(1);
    expect(log(combat).map((r) => r.type)).toEqual(["strike"]);
    expect(combat.nextTurn).toHaveBeenCalledTimes(1);
  });
});

describe("Spellstrike executor failure (#2801)", () => {
  it("a cast that fails to start falls back to ONE plain Strike and the turn ends once", async () => {
    const t = magus();
    t.entry.cast.mockRejectedValue(new Error("no slot"));
    await fire(t.combat, t.magus);
    expect(t.entry.cast).toHaveBeenCalledTimes(1); // tried once, never looped
    expect(t.strike.variants[0].roll).toHaveBeenCalledTimes(1);
    expect(log(t.combat).map((r) => r.type)).toEqual(["strike"]);
    expect(t.combat.nextTurn).toHaveBeenCalledTimes(1);
  });

  it("a throwing Spellstrike path still ends the turn with the plain Strike", async () => {
    const t = magus();
    t.magus.actor.spellcasting = { get contents() { throw new Error("boom"); } };
    await fire(t.combat, t.magus);
    expect(t.combat.nextTurn).toHaveBeenCalledTimes(1);
  });
});

describe("bestSpellstrikeEntry (#2801)", () => {
  const e = (over) => ({ type: "feat", kind: "spellstrike", baseSlug: "spellstrike", cost: 2, targetId: "a", spellRank: 1, slug: "x", ...over });
  it("takes the highest rank, then the preferred target, then list order", () => {
    const list = [e({ slug: "1" }), e({ slug: "2", spellRank: 3, targetId: "a" }), e({ slug: "3", spellRank: 3, targetId: "b" }), e({ slug: "4", spellRank: 3, targetId: "b" })];
    expect(bestSpellstrikeEntry(list, { preferTargetId: "b" }).slug).toBe("3");
    expect(bestSpellstrikeEntry(list, { preferTargetId: null }).slug).toBe("2");
  });
  it("ignores feat variants, recharges and entries over the budget", () => {
    expect(bestSpellstrikeEntry([e({ baseSlug: "spellstrike:spell-swipe" }), e({ kind: "spellstrikeRecharge" })])).toBeNull();
    expect(bestSpellstrikeEntry([e({ cost: 3 })], { budget: 2 })).toBeNull();
    expect(bestSpellstrikeEntry(undefined)).toBeNull();
  });
});

describe("the logged source (#2801 changed recordAgentAction's source to decisionInfo?.source ?? 'model')", () => {
  it("a normal model decision through applyAgentDecision still logs 'model'; the heuristic's Spellstrike logs 'fallback'", async () => {
    const t = magus({ outcomes: ["success", "success"] });
    const pending = await getPendingAgentTurn(t.combat);
    const strike = pending.candidates.find((c) => c.type === "strike");
    expect(strike).toBeTruthy();
    await applyAgentDecision(t.combat, "mag", strike.id, "r");
    expect(log(t.combat)[0].source).toBe("model");
    const h = magus();
    await fire(h.combat, h.magus);
    expect(log(h.combat)[0].source).toBe("fallback");
  });
});
