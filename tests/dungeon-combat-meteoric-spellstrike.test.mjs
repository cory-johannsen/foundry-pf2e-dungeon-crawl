import { describe, it, expect, beforeEach, vi } from "vitest";
import { applyAgentDecision, computeSpellstrikeVocabularyEntries, executeSpellstrike } from "../scripts/dungeon-combat.mjs";
import { isSpellstrikeCharged } from "../scripts/agent-feature-state.mjs";
import { makeCombatant } from "./helpers/feat-execution-fixture.mjs";
import { installGlobals, turnState, scriptedStrike, spellDoc, magusSetup, targetFixture, real } from "./helpers/magus-fixture.mjs";

// #2225: Meteoric Spellstrike through the real vocabulary, decision path and executor. The Magus holds a ranged weapon (the item's
// `system.range` a bare Number, as a weapon item has it); the spell is a 3rd-rank ray of frost (heightened, so neither cantrip nor focus) (neither cantrip nor focus), so the
// trail is 2 x 3 = 6 to each creature between the Magus (0,0) and the target. The stance effect has the live shape: no `system.slug`,
// the derived `slug` getter.

const MODULE = "pf2e-dungeon-crawl";
class FakeDamageRoll {
  constructor(formula) { this.formula = formula; this.total = Number.parseInt(String(formula).replace(/[()]/g, ""), 10); }
  async evaluate() { return this; }
}
beforeEach(() => {
  installGlobals();
  globalThis.CONFIG.Dice.rolls = [FakeDamageRoll];
  globalThis.ChatMessage.create = vi.fn(async () => {});
});

const stanceEffect = { slug: "stance-arcane-cascade", name: "Stance: Arcane Cascade", type: "effect" };
const asFoe = (c, d) => ({ id: c.id, name: c.id, hasLineOfSight: true, distanceSquares: d, distanceFeet: d * 5, token: c.token, actor: c.actor });
const trail = (c) => c.actor.applyDamage.mock.calls.map(([a]) => a).filter((a) => a.damage instanceof FakeDamageRoll && /^6\[/.test(a.damage.formula));

/** Magus (0,0) with a ranged weapon of `range` feet, target `orc` at `targetAt` squares, creatures on and off the line. */
function meteoric({ range = 60, targetAt = 4, spell = null, outcome = "success", stance = null, flag, charged = true, melee = false, actions = 3, feats = [real("meteoric-spellstrike")] } = {}) {
  const strike = scriptedStrike(melee ? "longsword" : "shortbow", [outcome]);
  if (!melee) strike.item.system.range = range;
  const sp = spell ?? spellDoc("ray-of-frost", { rank: 3 });
  const orc = targetFixture({ id: "orc", gx: targetAt, gy: 0 });
  const ally = makeCombatant({ id: "ally", gx: 1, gy: 0, disposition: -1 });
  const mid = targetFixture({ id: "mid", gx: 2, gy: 0 });
  const neutral = targetFixture({ id: "neutral", gx: 3, gy: 0 });
  neutral.token.disposition = 0;
  const off = targetFixture({ id: "off", gx: 2, gy: 2 });
  const dead = targetFixture({ id: "dead", gx: 3, gy: 0 });
  dead.isDefeated = true;
  const foes = [orc, ally, mid, neutral, off, dead];
  const base = magusSetup({ strikes: [strike], spells: [sp], feats, foes, picks: [], charged, actionsRemaining: actions });
  base.magus.actor.system.details = { level: { value: 10 } };
  base.magus.actor.itemTypes.effect = stance ? [stance] : [];
  base.magus.actor.getFlag = (_m, key) => (key === "arcaneCascadeType" ? flag : undefined);
  const entries = computeSpellstrikeVocabularyEntries(base.magus.actor, [asFoe(orc, targetAt)], actions, {
    featureCtx: { spellstrikeCharged: charged, lastAction: null, lastSpellstrike: null }, gridDistanceFt: 5, adjacent: () => true,
  });
  const entry = entries.find((e) => e.baseSlug === "spellstrike:meteoric-spellstrike");
  const ts = base.combat.getFlag(MODULE, "agentTurnState");
  if (entry) ts.maneuverPicks = [{ type: "feat", slug: entry.slug, targetId: "orc", rationale: "r" }];
  const candidate = entry && { type: "feat", kind: "spellstrike", slug: entry.baseSlug, itemId: entry.itemId, cost: entry.cost, targetId: "orc", weaponSlug: entry.weaponSlug, spellId: entry.spellId, entryId: entry.entryId, spellRank: entry.spellRank };
  return { ...base, strike, spell: sp, orc, ally, mid, neutral, off, dead, entries, entry, candidate, id: entry ? `feat:${entry.itemId}:orc:${entry.slug}` : null };
}

describe("Meteoric Spellstrike vocabulary", () => {
  it("is offered for a ranged weapon against a target inside its first increment, at the item's 2 actions", () => {
    const t = meteoric();
    expect(t.entry).toBeTruthy();
    expect(t.entry.cost).toBe(2);
    expect(t.entry.weaponSlug).toBe("shortbow");
  });
  it("the first increment is inclusive: a target exactly at the increment is offered, one square further is not", () => {
    expect(meteoric({ range: 20, targetAt: 4 }).entry).toBeTruthy();
    expect(meteoric({ range: 15, targetAt: 4 }).entry).toBeUndefined();
  });
  it("is not offered to a melee-only Magus", () => {
    expect(meteoric({ melee: true }).entry).toBeUndefined();
  });
  it("is not offered for a cantrip or a focus spell", () => {
    expect(meteoric({ spell: spellDoc("ray-of-frost", { rank: 0 }) }).entry).toBeUndefined();
    const focus = spellDoc("ray-of-frost", { rank: 3 });
    focus.system.traits.value = [...focus.system.traits.value, "focus"];
    expect(meteoric({ spell: focus }).entry).toBeUndefined();
  });
  it("is not offered with the Spellstrike spent or with one action left", () => {
    expect(meteoric({ charged: false }).entry).toBeUndefined();
    expect(meteoric({ actions: 1 }).entry).toBeUndefined();
  });
  it("leaves every other Spellstrike kind to the melee Strikes: a Magus with a bow and no melee weapon gets no plain Spellstrike", () => {
    const t = meteoric();
    expect(t.entries.filter((e) => e.baseSlug === "spellstrike")).toEqual([]);
  });
});

describe("Meteoric Spellstrike execution", () => {
  it("Strikes with the bow, casts once, and deals 6 force to each creature on the line, nobody else", async () => {
    const t = meteoric();
    const result = await executeSpellstrike(t.combat, t.magus, t.candidate);
    expect(result.performed).toBe(true);
    expect(t.strike.variants[0].roll).toHaveBeenCalledTimes(1);
    expect(t.magus.actor.spellcasting.contents[0].cast).toHaveBeenCalledTimes(1);
    for (const c of [t.ally, t.mid, t.neutral]) {
      expect(trail(c)).toHaveLength(1);
      expect(trail(c)[0].damage.formula).toBe("6[force]");
      expect(trail(c)[0].token).toBe(c.token);
    }
    for (const c of [t.off, t.dead, t.magus]) expect(trail(c)).toHaveLength(0);
    expect(trail(t.orc)).toHaveLength(0);
    expect(result.results.map((r) => r.text).join("\n")).toMatch(/Meteoric Spellstrike.*mid 6 force/);
  });
  it("the trail lands whether the Strike hit or missed", async () => {
    const t = meteoric({ outcome: "failure" });
    const result = await executeSpellstrike(t.combat, t.magus, t.candidate);
    expect(result.performed).toBe(true);
    expect(trail(t.mid)).toHaveLength(1);
  });
  it("a wall between the Magus and the target makes the pick a no-op: nothing cast, nobody on the line hurt", async () => {
    const t = meteoric();
    t.combat.scene.walls.contents = [{ c: [300, 0, 300, 1000], move: 20, door: 0, ds: 0 }];
    const result = await executeSpellstrike(t.combat, t.magus, t.candidate);
    expect(result.performed).toBe(false);
    expect(t.magus.actor.spellcasting.contents[0].cast).not.toHaveBeenCalled();
    for (const c of [t.ally, t.mid, t.neutral]) expect(trail(c)).toHaveLength(0);
  });
  it("in Arcane Cascade with a recorded type the trail uses it", async () => {
    const t = meteoric({ stance: stanceEffect, flag: "fire" });
    await executeSpellstrike(t.combat, t.magus, t.candidate);
    expect(trail(t.mid)[0].damage.formula).toBe("6[fire]");
  });
  it("in Arcane Cascade with no readable record the trail is force and the GM is told", async () => {
    const t = meteoric({ stance: stanceEffect, flag: undefined });
    const result = await executeSpellstrike(t.combat, t.magus, t.candidate);
    expect(trail(t.mid)[0].damage.formula).toBe("6[force]");
    expect(result.gmNote).toMatch(/Arcane Cascade type unreadable, force used/);
  });
  it("out of the stance the type is force and there is no note", async () => {
    const t = meteoric({ flag: "fire" });
    const result = await executeSpellstrike(t.combat, t.magus, t.candidate);
    expect(trail(t.mid)[0].damage.formula).toBe("6[force]");
    expect(result.gmNote ?? "").not.toMatch(/Arcane Cascade/);
  });
  it("a creature whose damage fails is a GM line and the others still take theirs", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const t = meteoric();
    t.mid.actor.applyDamage = vi.fn(async () => { throw new Error("boom"); });
    const result = await executeSpellstrike(t.combat, t.magus, t.candidate);
    expect(result.gmNote).toMatch(/mid.*apply 6 force by hand/);
    expect(trail(t.neutral)).toHaveLength(1);
  });
  it("through the decision path: the charge is spent, two attacks count and the next Strike takes the penalty", async () => {
    const t = meteoric();
    await applyAgentDecision(t.combat, "mag", t.id, "r");
    expect(t.magus.actor.spellcasting.contents[0].cast).toHaveBeenCalledTimes(1);
    expect(isSpellstrikeCharged(t.combat, "mag")).toBe(false);
    expect(turnState(t.combat).mapIncrement).toBe(2);
    expect(trail(t.mid)).toHaveLength(1);
  });
  it("a pick whose weapon is no longer ranged does nothing and spends nothing", async () => {
    const t = meteoric();
    t.strike.item.system.range = null; // the weapon was swapped for a melee one
    const result = await executeSpellstrike(t.combat, t.magus, t.candidate);
    expect(result.performed).toBe(false);
    expect(isSpellstrikeCharged(t.combat, "mag")).toBe(true);
    expect(trail(t.mid)).toHaveLength(0);
  });
  it("a target pushed out of the first increment makes the pick a no-op", async () => {
    const t = meteoric({ range: 20 });
    t.orc.token.x = 5 * 100;
    const result = await executeSpellstrike(t.combat, t.magus, t.candidate);
    expect(result.performed).toBe(false);
  });
  it("nothing is offered or run with the unused game text drifted", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const drifted = real("meteoric-spellstrike");
    drifted.system.description.value = drifted.system.description.value.replace("double the spell's rank", "triple the spell's rank");
    expect(meteoric({ feats: [drifted] }).entry).toBeUndefined();
  });
});
