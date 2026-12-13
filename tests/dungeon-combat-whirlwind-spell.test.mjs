import { describe, it, expect, beforeEach } from "vitest";
import { applyAgentDecision, computeSpellstrikeVocabularyEntries, executeSpellstrike } from "../scripts/dungeon-combat.mjs";
import { chooseWhirlwindTargets } from "../scripts/spellstrike.mjs";
import { isSpellstrikeCharged } from "../scripts/agent-feature-state.mjs";
import { installGlobals, turnState, scriptedStrike, spellDoc, magusSetup, targetFixture, real } from "./helpers/magus-fixture.mjs";

// #2241: Whirlwind Spell (pf2e 8.7.2 level 20 Magus feat): a melee Strike against each enemy in reach at one multiple attack
// penalty, one cast, one slot, one charge; the spell affects the foes the Strikes hit, up to its maximum targets.

const MODULE = "pf2e-dungeon-crawl";
beforeEach(() => installGlobals());

const asFoe = (c, d = 1) => ({ id: c.id, name: c.id, hasLineOfSight: true, distanceSquares: d, distanceFeet: d * 5, token: c.token, actor: c.actor });

/** A multi-target spell. Live shape: `system.target.value` text, heightened text through `loadVariant({ castRank })`. */
function multiSpell(kind, { max = 5, rank = 3 } = {}) {
  const base = kind === "save" ? "daze" : "ray-of-frost";
  const s = spellDoc(base, { rank });
  s.id = `id-multi-${kind}`;
  s.slug = `multi-${kind}`;
  s.name = `Multi ${kind}`;
  s.system.target = { value: "1 creature" };
  s.system.heightening = { type: "fixed", levels: { [rank]: { target: { value: `${max} creatures` } } } };
  s.loadVariant = ({ castRank }) => (castRank >= rank ? { system: { target: { value: `${max} creatures` } } } : null);
  if (kind === "save") s.system.defense = { save: { basic: true, statistic: "will" } };
  return s;
}

function whirl({ outcomes = ["success", "success", "success"], spell = multiSpell("save"), levels = {}, foeIds = ["a", "b", "c"], map = 0, saveOutcome = "failure" } = {}) {
  const strike = scriptedStrike("longsword", outcomes);
  const foes = foeIds.map((id, i) => {
    const f = targetFixture({ id, gx: 1, gy: i - 1, saveOutcome });
    f.actor.system.details = { level: { value: levels[id] ?? 5 } };
    return f;
  });
  const base = magusSetup({ strikes: [strike], spells: [spell], foes, picks: [], feats: [real("whirlwind-spell")], mapIncrement: map });
  const entries = computeSpellstrikeVocabularyEntries(base.magus.actor, foes.map((f) => asFoe(f)), 3, {
    featureCtx: { spellstrikeCharged: true, lastAction: null, lastSpellstrike: null }, gridDistanceFt: 5, adjacent: () => true,
  });
  const entry = entries.find((e) => e.baseSlug === "spellstrike:whirlwind-spell");
  const ts = base.combat.getFlag(MODULE, "agentTurnState");
  if (entry) ts.maneuverPicks = [{ type: "feat", slug: entry.slug, targetId: entry.targetId, rationale: "r" }];
  const id = entry ? `feat:${entry.itemId}:${entry.targetId}:${entry.slug}` : null;
  const candidate = entry && { type: "feat", kind: "spellstrike", slug: entry.baseSlug, itemId: entry.itemId, cost: 3, targetId: entry.targetId, targetIds: entry.targetIds, weaponSlug: "longsword", spellId: entry.spellId, entryId: "e1", spellRank: entry.spellRank };
  return { ...base, strike, spell, foes, entry, id, candidate, byId: Object.fromEntries(foes.map((f) => [f.id, f])) };
}

describe("Whirlwind Spell execution", () => {
  it("makes one Strike per foe at the same MAP variant, casts once, spends one charge, and MAP rises after all of them", async () => {
    const t = whirl({ map: 1 });
    expect(t.entry.targetIds).toEqual(["a", "b", "c"]);
    await applyAgentDecision(t.combat, "mag", t.id, "r");
    expect(t.strike.variants[1].roll).toHaveBeenCalledTimes(3); // all three at the turn's penalty
    expect(t.strike.variants[0].roll).not.toHaveBeenCalled();
    expect(t.strike.variants[2].roll).not.toHaveBeenCalled();
    expect(t.magus.actor.spellcasting.contents[0].cast).toHaveBeenCalledTimes(1);
    expect(isSpellstrikeCharged(t.combat, "mag")).toBe(false);
    expect(turnState(t.combat).actionsRemaining).toBe(0);
    expect(turnState(t.combat).mapIncrement).toBe(4); // 1 + the three Strikes, counted only once all were made
  });

  it("a save spell: each foe the Strikes hit makes its own save, up to the spell's maximum", async () => {
    const t = whirl();
    await applyAgentDecision(t.combat, "mag", t.id, "r");
    for (const f of t.foes) expect(f.actor.saves.will.roll).toHaveBeenCalledTimes(1);
  });

  it("an attack-roll spell applies each affected foe's own Strike outcome", async () => {
    const t = whirl({ spell: multiSpell("attack"), outcomes: ["criticalSuccess", "failure", "success"] });
    const result = await executeSpellstrike(t.combat, t.magus, t.candidate);
    expect(result.performed).toBe(true);
    expect(t.spell.rollDamage).toHaveBeenCalledTimes(2); // a and c; b missed
    expect(t.byId.a.actor.applyDamage).toHaveBeenCalledTimes(1);
    expect(t.byId.b.actor.applyDamage).not.toHaveBeenCalled();
    expect(t.byId.c.actor.applyDamage).toHaveBeenCalledTimes(1);
  });

  it("a foe the Strike missed is never affected by a save spell; one hit but not chosen only takes its Strike", async () => {
    const t = whirl({ outcomes: ["success", "failure", "success"] });
    await applyAgentDecision(t.combat, "mag", t.id, "r");
    expect(t.byId.b.actor.saves.will.roll).not.toHaveBeenCalled();
    expect(t.byId.a.actor.saves.will.roll).toHaveBeenCalledTimes(1);
    expect(t.byId.c.actor.saves.will.roll).toHaveBeenCalledTimes(1);
  });

  it("with more foes hit than the spell can target, the highest-level two are affected; the rest keep only their Strike", async () => {
    const t = whirl({ spell: multiSpell("save", { max: 2 }), levels: { a: 3, b: 9, c: 7 } });
    const result = await executeSpellstrike(t.combat, t.magus, t.candidate);
    expect(result.performed).toBe(true);
    expect(t.byId.b.actor.saves.will.roll).toHaveBeenCalledTimes(1);
    expect(t.byId.c.actor.saves.will.roll).toHaveBeenCalledTimes(1);
    expect(t.byId.a.actor.saves.will.roll).not.toHaveBeenCalled();
    expect(t.strike.variants[0].roll).toHaveBeenCalledTimes(3);
    const text = result.results.map((r) => r.text).join("\n");
    expect(text).toContain("not affected"); // the card names who was left out
  });

  it("records every foe struck by the spell and the Strikes on the turn", async () => {
    const t = whirl({ outcomes: ["success", "success", "failure"] });
    const result = await executeSpellstrike(t.combat, t.magus, t.candidate);
    expect(result.strikeRecords.map((r) => [r.targetId, r.outcome])).toEqual([["a", "success"], ["b", "success"], ["c", "failure"]]);
    expect(result.attacks).toBe(3);
    expect(result.spellstrike.targetIds.sort()).toEqual(["a", "b"]);
  });

  it("a failed cast restores the charge once and makes no Strike", async () => {
    const t = whirl();
    t.magus.actor.spellcasting.contents[0].cast.mockRejectedValueOnce(new Error("nope"));
    const result = await executeSpellstrike(t.combat, t.magus, t.candidate);
    expect(result.performed).toBe(false);
    expect(t.magus.actor.spellcasting.contents[0].cast).toHaveBeenCalledTimes(1);
    expect(isSpellstrikeCharged(t.combat, "mag")).toBe(true);
    expect(t.strike.variants[0].roll).not.toHaveBeenCalled();
  });

  it("a foe no longer in reach is skipped; with none in reach nothing is spent", async () => {
    const t = whirl();
    t.byId.c.token.x = 6 * 100;
    const result = await executeSpellstrike(t.combat, t.magus, t.candidate);
    expect(result.performed).toBe(true);
    expect(t.strike.variants[0].roll).toHaveBeenCalledTimes(2);
    const u = whirl();
    for (const f of u.foes) f.token.x = 8 * 100;
    expect((await executeSpellstrike(u.combat, u.magus, u.candidate)).performed).toBe(false);
    expect(isSpellstrikeCharged(u.combat, "mag")).toBe(true);
  });

  it("a spell that no longer reads as multi-target (rank mismatch, single target) is refused and spends nothing", async () => {
    const t = whirl();
    expect((await executeSpellstrike(t.combat, t.magus, { ...t.candidate, spellRank: 1 })).performed).toBe(false);
    expect(isSpellstrikeCharged(t.combat, "mag")).toBe(true);
    expect(t.magus.actor.spellcasting.contents[0].cast).not.toHaveBeenCalled();
  });

  it("a foe its own Strike defeated is skipped for the spell", async () => {
    const t = whirl();
    t.byId.a.actor.applyDamage.mockImplementation(async () => {});
    t.strike.variants[0].roll.mockImplementationOnce(async () => {
      globalThis.game.messages.contents.push({ flags: { pf2e: { context: { outcome: "success" } } }, rolls: [{}] });
      t.byId.a.isDefeated = true;
    });
    await executeSpellstrike(t.combat, t.magus, t.candidate);
    expect(t.byId.a.actor.saves.will.roll).not.toHaveBeenCalled();
    expect(t.byId.b.actor.saves.will.roll).toHaveBeenCalledTimes(1);
  });
});

describe("chooseWhirlwindTargets", () => {
  const foe = (id, level, hp, max = 20) => ({ id, actor: { system: { details: { level: { value: level } }, attributes: { hp: { value: hp, max } } } } });
  it("keeps every hit foe when there are no more than the maximum", () => {
    const hit = [foe("a", 1, 5), foe("b", 2, 5)];
    expect(chooseWhirlwindTargets(hit, 2).map((f) => f.id)).toEqual(["a", "b"]);
  });
  it("otherwise the highest level first, then the lowest HP fraction, then id", () => {
    const hit = [foe("d", 5, 20), foe("c", 5, 10), foe("b", 9, 20), foe("a", 5, 10)];
    expect(chooseWhirlwindTargets(hit, 3).map((f) => f.id)).toEqual(["b", "a", "c"]);
  });
});
