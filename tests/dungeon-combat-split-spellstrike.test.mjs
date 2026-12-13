import { describe, it, expect, beforeEach } from "vitest";
import { applyAgentDecision, computeSpellstrikeVocabularyEntries, executeSpellstrike } from "../scripts/dungeon-combat.mjs";
import { isSpellstrikeCharged } from "../scripts/agent-feature-state.mjs";
import { installGlobals, turnState, scriptedStrike, spellDoc, magusSetup, targetFixture, real } from "./helpers/magus-fixture.mjs";

// #2246: Split Spellstrike (pf2e 8.7.2 level 10 Magus feat): two melee Strikes, each with a different held weapon at a different
// creature, the penalty rising after each Strike; one cast, one slot, one charge; the spell reaches each foe a Strike hit.

const MODULE = "pf2e-dungeon-crawl";
beforeEach(() => installGlobals());

const asFoe = (c, d = 1) => ({ id: c.id, name: c.id, hasLineOfSight: true, distanceSquares: d, distanceFeet: d * 5, token: c.token, actor: c.actor });

/** A multi-target spell. Live shape: `system.target.value` text, heightened text through `loadVariant({ castRank })`. */
function multiSpell(kind, { max = 5, rank = 3 } = {}) {
  const s = spellDoc(kind === "save" ? "daze" : "ray-of-frost", { rank });
  s.id = `id-multi-${kind}`;
  s.slug = `multi-${kind}`;
  s.name = `Multi ${kind}`;
  s.system.target = { value: "1 creature" };
  s.system.heightening = { type: "fixed", levels: { [rank]: { target: { value: `${max} creatures` } } } };
  s.loadVariant = ({ castRank }) => (castRank >= rank ? { system: { target: { value: `${max} creatures` } } } : null);
  if (kind === "save") s.system.defense = { save: { basic: true, statistic: "will" } };
  return s;
}

function split({ outcomesA = ["success"], outcomesB = ["success"], spell = multiSpell("save"), map = 0, saveOutcome = "failure", feats = [] } = {}) {
  const rapier = scriptedStrike("rapier", outcomesA);
  const dagger = scriptedStrike("dagger", outcomesB);
  const foes = ["a", "b"].map((id, i) => targetFixture({ id, gx: 1, gy: i, saveOutcome }));
  const base = magusSetup({ strikes: [rapier, dagger], spells: [spell], foes, picks: [], feats: [real("split-spellstrike"), ...feats], mapIncrement: map });
  const entries = computeSpellstrikeVocabularyEntries(base.magus.actor, foes.map((f) => asFoe(f)), 2, {
    featureCtx: { spellstrikeCharged: true, lastAction: null, lastSpellstrike: null }, gridDistanceFt: 5, adjacent: () => true,
  });
  const entry = entries.find((e) => e.baseSlug === "spellstrike:split-spellstrike" && e.targetId === "a");
  const ts = base.combat.getFlag(MODULE, "agentTurnState");
  ts.actionsRemaining = 2;
  if (entry) ts.maneuverPicks = [{ type: "feat", slug: entry.slug, targetId: entry.targetId, rationale: "r" }];
  const id = entry ? `feat:${entry.itemId}:${entry.targetId}:${entry.slug}` : null;
  const candidate = entry && { type: "feat", kind: "spellstrike", slug: entry.baseSlug, itemId: entry.itemId, cost: 2, targetId: "a", secondTargetId: "b", weaponSlug: "rapier", secondWeaponSlug: "dagger", spellId: entry.spellId, entryId: "e1", spellRank: entry.spellRank };
  return { ...base, rapier, dagger, spell, foes, entry, id, candidate, byId: Object.fromEntries(foes.map((f) => [f.id, f])) };
}

describe("Split Spellstrike execution", () => {
  it("Strikes with each weapon at its own foe, the second one MAP step worse, and the turn's MAP rises by two", async () => {
    const t = split({ map: 0 });
    await applyAgentDecision(t.combat, "mag", t.id, "r");
    expect(t.rapier.variants[0].roll).toHaveBeenCalledTimes(1);
    expect(t.dagger.variants[1].roll).toHaveBeenCalledTimes(1);
    expect(t.rapier.variants[1].roll).not.toHaveBeenCalled();
    expect(t.dagger.variants[0].roll).not.toHaveBeenCalled();
    expect(turnState(t.combat).mapIncrement).toBe(2);
    expect(turnState(t.combat).actionsRemaining).toBe(0);
  });

  it("starting at the first step the Strikes are at steps 1 and 2", async () => {
    const t = split({ map: 1 });
    await applyAgentDecision(t.combat, "mag", t.id, "r");
    expect(t.rapier.variants[1].roll).toHaveBeenCalledTimes(1);
    expect(t.dagger.variants[2].roll).toHaveBeenCalledTimes(1);
    expect(turnState(t.combat).mapIncrement).toBe(3);
  });

  it("casts once and spends one charge; both foes hit: each makes its own save", async () => {
    const t = split();
    await applyAgentDecision(t.combat, "mag", t.id, "r");
    expect(t.magus.actor.spellcasting.contents[0].cast).toHaveBeenCalledTimes(1);
    expect(isSpellstrikeCharged(t.combat, "mag")).toBe(false);
    expect(t.byId.a.actor.saves.will.roll).toHaveBeenCalledTimes(1);
    expect(t.byId.b.actor.saves.will.roll).toHaveBeenCalledTimes(1);
  });

  it("one Strike hits: only that foe is affected; none hit: no spell effect", async () => {
    const one = split({ outcomesA: ["failure"], outcomesB: ["success"] });
    await applyAgentDecision(one.combat, "mag", one.id, "r");
    expect(one.byId.a.actor.saves.will.roll).not.toHaveBeenCalled();
    expect(one.byId.b.actor.saves.will.roll).toHaveBeenCalledTimes(1);
    const none = split({ outcomesA: ["failure"], outcomesB: ["failure"] });
    await applyAgentDecision(none.combat, "mag", none.id, "r");
    expect(none.byId.a.actor.saves.will.roll).not.toHaveBeenCalled();
    expect(none.byId.b.actor.saves.will.roll).not.toHaveBeenCalled();
    expect(isSpellstrikeCharged(none.combat, "mag")).toBe(false); // the charge is spent however the Strikes land
  });

  it("an attack-roll spell takes each Strike's own outcome", async () => {
    const t = split({ spell: multiSpell("attack"), outcomesA: ["criticalSuccess"], outcomesB: ["failure"] });
    const result = await executeSpellstrike(t.combat, t.magus, t.candidate);
    expect(result.performed).toBe(true);
    expect(t.spell.rollDamage).toHaveBeenCalledTimes(1);
    expect(t.byId.a.actor.applyDamage).toHaveBeenCalledTimes(1);
    expect(t.byId.b.actor.applyDamage).not.toHaveBeenCalled();
  });

  it("reports both Strikes, the two attacks and the foes affected", async () => {
    const t = split();
    const result = await executeSpellstrike(t.combat, t.magus, t.candidate);
    expect(result.strikeRecords.map((r) => [r.slug, r.targetId, r.outcome])).toEqual([["rapier", "a", "success"], ["dagger", "b", "success"]]);
    expect(result.attacks).toBe(2);
    expect(result.spellstrike.targetIds.sort()).toEqual(["a", "b"]);
    expect(result.results.map((r) => r.text).join("\n")).toContain("Multi save");
  });

  it("a failed cast restores the charge once and makes no Strike", async () => {
    const t = split();
    t.magus.actor.spellcasting.contents[0].cast.mockRejectedValueOnce(new Error("nope"));
    const result = await executeSpellstrike(t.combat, t.magus, t.candidate);
    expect(result.performed).toBe(false);
    expect(t.magus.actor.spellcasting.contents[0].cast).toHaveBeenCalledTimes(1);
    expect(isSpellstrikeCharged(t.combat, "mag")).toBe(true);
    expect(t.rapier.variants[0].roll).not.toHaveBeenCalled();
    expect(t.dagger.variants[1].roll).not.toHaveBeenCalled();
  });

  it("a pick that no longer holds spends nothing: a foe out of reach, the same foe twice, a weapon no longer held", async () => {
    const gone = split();
    gone.byId.b.token.x = 8 * 100;
    expect((await executeSpellstrike(gone.combat, gone.magus, gone.candidate)).performed).toBe(false);
    expect(gone.magus.actor.spellcasting.contents[0].cast).not.toHaveBeenCalled();
    expect(isSpellstrikeCharged(gone.combat, "mag")).toBe(true);
    const same = split();
    expect((await executeSpellstrike(same.combat, same.magus, { ...same.candidate, secondTargetId: "a" })).performed).toBe(false);
    const unheld = split();
    unheld.dagger.item.system.equipped = { carryType: "worn", handsHeld: 0 };
    expect((await executeSpellstrike(unheld.combat, unheld.magus, unheld.candidate)).performed).toBe(false);
    const sameWeapon = split();
    expect((await executeSpellstrike(sameWeapon.combat, sameWeapon.magus, { ...sameWeapon.candidate, secondWeaponSlug: "rapier" })).performed).toBe(false);
  });

  it("a single-target spell is refused", async () => {
    const t = split();
    expect((await executeSpellstrike(t.combat, t.magus, { ...t.candidate, spellRank: 1 })).performed).toBe(false);
    expect(t.magus.actor.spellcasting.contents[0].cast).not.toHaveBeenCalled();
  });

  it("a foe its own Strike defeated is skipped for the spell", async () => {
    const t = split();
    t.rapier.variants[0].roll.mockImplementationOnce(async () => {
      globalThis.game.messages.contents.push({ flags: { pf2e: { context: { outcome: "success" } } }, rolls: [{}] });
      t.byId.a.isDefeated = true;
    });
    await executeSpellstrike(t.combat, t.magus, t.candidate);
    expect(t.byId.a.actor.saves.will.roll).not.toHaveBeenCalled();
    expect(t.byId.b.actor.saves.will.roll).toHaveBeenCalledTimes(1);
  });

  it("notes twofold tine for the GM only in Arcane Cascade", async () => {
    const plain = split();
    expect((await executeSpellstrike(plain.combat, plain.magus, plain.candidate)).gmNote ?? "").not.toContain("twofold tine");
    const stance = { type: "effect", name: "Stance: Arcane Cascade", slug: "stance-arcane-cascade", system: { slug: "stance-arcane-cascade" } };
    const t = split();
    t.magus.actor.itemTypes.effect = [stance];
    t.magus.actor.items = [stance];
    expect((await executeSpellstrike(t.combat, t.magus, t.candidate)).gmNote).toContain("twofold tine");
  });
});
