import { describe, it, expect, beforeEach, vi } from "vitest";
import { applyAgentDecision, computeSpellstrikeVocabularyEntries, executeSpellstrike } from "../scripts/dungeon-combat.mjs";
import { isSpellstrikeCharged } from "../scripts/agent-feature-state.mjs";
import { installGlobals, turnState, scriptedStrike, spellDoc, magusSetup, targetFixture, real } from "./helpers/magus-fixture.mjs";

// #2227: Shattering Spellstrike (pf2e 8.7.2 level 4 Magus feat): in Arcane Cascade, a Spellstrike with an improvised weapon (the module's
// `improvised` flag); on a hit the weapon breaks for 2d6 force (+ the spell's rank unless a cantrip or focus spell), unless its Hardness
// exceeds the Magus's level or it is `unbreakable`.

const MODULE = "pf2e-dungeon-crawl";
beforeEach(() => {
  installGlobals();
  // the system's own DamageRoll, as the module reads it (CONFIG.Dice.rolls)
  globalThis.CONFIG.Dice.rolls = [class DamageRoll { constructor(formula) { this.formula = formula; } async evaluate() { this.total = 7; return this; } }];
});

const asFoe = (c, d = 1) => ({ id: c.id, name: c.id, hasLineOfSight: true, distanceSquares: d, distanceFeet: d * 5, token: c.token, actor: c.actor });
const stance = () => ({ type: "effect", name: "Stance: Arcane Cascade", slug: "stance-arcane-cascade", system: { slug: null } });

function shatter({ hardness = 0, unbreakable = false, level = 6, outcome = "success", spell = spellDoc("ray-of-frost", { rank: 2 }), inStance = true, flagged = true } = {}) {
  const strike = scriptedStrike("table-leg", [outcome]);
  strike.item.name = "Table Leg";
  strike.item.system.hardness = hardness;
  strike.item.flags = flagged ? { [MODULE]: { improvised: true, ...(unbreakable ? { unbreakable: true } : {}) } } : {};
  strike.item.delete = vi.fn(async () => {});
  const orc = targetFixture({ id: "orc", gx: 1, gy: 0 });
  const base = magusSetup({ strikes: [strike], spells: [spell], foes: [orc], picks: [], feats: [real("shattering-spellstrike")] });
  base.magus.actor.system.details = { level: { value: level } };
  base.magus.actor.itemTypes.effect = inStance ? [stance()] : [];
  const entries = computeSpellstrikeVocabularyEntries(base.magus.actor, [asFoe(orc)], 2, {
    featureCtx: { spellstrikeCharged: true, lastAction: null, lastSpellstrike: null }, gridDistanceFt: 5, adjacent: () => true,
  });
  const entry = entries.find((e) => e.baseSlug === "spellstrike:shattering-spellstrike");
  const ts = base.combat.getFlag(MODULE, "agentTurnState");
  ts.actionsRemaining = 2;
  if (entry) ts.maneuverPicks = [{ type: "feat", slug: entry.slug, targetId: entry.targetId, rationale: "r" }];
  const id = entry ? `feat:${entry.itemId}:${entry.targetId}:${entry.slug}` : null;
  const candidate = entry && { type: "feat", kind: "spellstrike", slug: entry.baseSlug, itemId: entry.itemId, cost: 2, targetId: "orc", weaponSlug: "table-leg", spellId: entry.spellId, entryId: "e1", spellRank: entry.spellRank };
  return { ...base, strike, spell, orc, entry, id, candidate };
}

describe("Shattering Spellstrike execution", () => {
  it("a hit breaks the weapon: extra force damage (+ the rank) applied to the target, then the weapon is deleted once", async () => {
    const t = shatter({ spell: spellDoc("ray-of-frost", { rank: 2, over: {} }) });
    t.spell.system.traits.value = ["attack", "concentrate"]; // not a cantrip: the rank is added
    const result = await executeSpellstrike(t.combat, t.magus, t.candidate);
    expect(result.performed).toBe(true);
    expect(t.strike.item.delete).toHaveBeenCalledTimes(1);
    expect(t.orc.actor.applyDamage).toHaveBeenCalledTimes(2); // the spell's damage and the extra force damage
    const forced = t.orc.actor.applyDamage.mock.calls.map((c) => c[0].damage).find((r) => r?.formula);
    expect(forced.formula).toContain("2d6+2");
    expect(forced.formula).toContain("force");
    expect(result.results.map((r) => r.text).join("\n")).toContain("Table Leg breaks");
  });

  it("a critical hit breaks it once and does not double the extra damage", async () => {
    const t = shatter({ outcome: "criticalSuccess" });
    await executeSpellstrike(t.combat, t.magus, t.candidate);
    expect(t.strike.item.delete).toHaveBeenCalledTimes(1);
    const forced = t.orc.actor.applyDamage.mock.calls.map((c) => c[0].damage).filter((r) => r?.formula);
    expect(forced).toHaveLength(1);
  });

  it("a cantrip adds no rank", async () => {
    const t = shatter({ spell: spellDoc("ray-of-frost", { rank: 0 }) });
    await executeSpellstrike(t.combat, t.magus, t.candidate);
    const forced = t.orc.actor.applyDamage.mock.calls.map((c) => c[0].damage).find((r) => r?.formula);
    expect(forced.formula).toContain("2d6");
    expect(forced.formula).not.toContain("+");
  });

  it("a miss or a critical failure breaks nothing and adds nothing", async () => {
    for (const outcome of ["failure", "criticalFailure"]) {
      const t = shatter({ outcome });
      const result = await executeSpellstrike(t.combat, t.magus, t.candidate);
      expect(result.performed).toBe(true);
      expect(t.strike.item.delete).not.toHaveBeenCalled();
      expect(t.orc.actor.applyDamage.mock.calls.some((c) => c[0].damage?.formula)).toBe(false);
    }
  });

  it("Hardness above the level (or unbreakable) does not break and says why; equal still breaks", async () => {
    const hard = shatter({ hardness: 7, level: 6 });
    const r1 = await executeSpellstrike(hard.combat, hard.magus, hard.candidate);
    expect(hard.strike.item.delete).not.toHaveBeenCalled();
    expect(r1.results.map((r) => r.text).join("\n")).toContain("Hardness 7 exceeds level 6");
    const unb = shatter({ unbreakable: true });
    const r2 = await executeSpellstrike(unb.combat, unb.magus, unb.candidate);
    expect(unb.strike.item.delete).not.toHaveBeenCalled();
    expect(r2.results.map((r) => r.text).join("\n")).toContain("unbreakable");
    const equal = shatter({ hardness: 6, level: 6 });
    await executeSpellstrike(equal.combat, equal.magus, equal.candidate);
    expect(equal.strike.item.delete).toHaveBeenCalledTimes(1);
  });

  it("a failing delete or damage is a GM line and never throws", async () => {
    const t = shatter();
    t.strike.item.delete = vi.fn(async () => { throw new Error("locked"); });
    const result = await executeSpellstrike(t.combat, t.magus, t.candidate);
    expect(result.performed).toBe(true);
    expect(result.gmNote).toContain("could not be deleted");
  });

  it("re-checks the stance and the flag at execution: out of stance or unflagged is refused and spends nothing", async () => {
    const t = shatter();
    t.magus.actor.itemTypes.effect = [];
    expect((await executeSpellstrike(t.combat, t.magus, t.candidate)).performed).toBe(false);
    expect(isSpellstrikeCharged(t.combat, "mag")).toBe(true);
    const u = shatter();
    u.strike.item.flags = {};
    expect((await executeSpellstrike(u.combat, u.magus, u.candidate)).performed).toBe(false);
    expect(u.magus.actor.spellcasting.contents[0].cast).not.toHaveBeenCalled();
  });

  it("through the decision path: one cast, the charge spent, MAP up two, the weapon gone", async () => {
    const t = shatter();
    await applyAgentDecision(t.combat, "mag", t.id, "r");
    expect(t.magus.actor.spellcasting.contents[0].cast).toHaveBeenCalledTimes(1);
    expect(isSpellstrikeCharged(t.combat, "mag")).toBe(false);
    expect(turnState(t.combat).mapIncrement).toBe(2);
    expect(t.strike.item.delete).toHaveBeenCalledTimes(1);
  });
});
