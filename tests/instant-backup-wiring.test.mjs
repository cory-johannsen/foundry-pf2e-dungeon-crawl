// #2290 WIRING: Instant Backup through the REAL misfire path the game uses: the agent decision (applyAgentDecision)
// and the Gunslinger executor (executeGunslingerFeat -> executeMisfireFeat -> applyMisfire), with the real feat text,
// real compendium weapons and the real resolveReactions / markReactionUsed. Nothing here calls offerInstantBackup:
// the offer must come from applyMisfire itself, so removing the one call from applyMisfire fails these tests.
import { readFileSync } from "node:fs";
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { applyAgentDecision, computeGunslingerVocabularyEntries, executeGunslingerFeat } from "../scripts/dungeon-combat.mjs";
import { firearmFacts, isJammed, setMisfireRule } from "../scripts/firearm-state.mjs";
import { makeCombatant } from "./helpers/feat-execution-fixture.mjs";
import { ammoItem, firearmStrike, gunslingerSetup, installGlobals, liveWeapon, turnState } from "./helpers/firearm-fixture.mjs";

const AUDIT = JSON.parse(readFileSync(new URL("./fixtures/magus-gunslinger-feat-audit.json", import.meta.url), "utf8")).entries;
const BACKUP_FEAT = JSON.parse(readFileSync(new URL("./fixtures/instant-backup-real.json", import.meta.url), "utf8")).feat;
const real = (slug) => {
  const e = AUDIT.find((x) => x.slug === slug);
  return { id: `id-${slug}`, slug, name: e.name, type: e.type, system: { description: { value: e.description }, actionType: { value: e.actionType }, actions: { value: e.actions }, traits: { value: [...e.traits] } } };
};
const backupFeat = () => ({ id: "ib1", name: BACKUP_FEAT.name, type: "feat", system: structuredClone(BACKUP_FEAT.system) });

beforeEach(() => {
  installGlobals();
  globalThis.ChatMessage = { ...(globalThis.ChatMessage ?? {}), getSpeaker: () => ({}) };
  globalThis.CONFIG.Dice.rolls = [class DamageRoll { constructor(f) { this.formula = f; } async evaluate() { this.total = 8; return this; } async alter(m) { return { total: this.total * m, scaled: m }; } async toMessage() {} }];
});
afterEach(() => { setMisfireRule(null); vi.restoreAllMocks(); });

/** A weapon whose update applies the dotted system.equipped changes, as the document would. */
function swappable(slug, over = {}) {
  const w = liveWeapon(slug, over);
  w.update = vi.fn(async (changes) => {
    for (const [key, value] of Object.entries(changes)) {
      if (key.startsWith("system.equipped.")) w.system.equipped = { ...w.system.equipped, [key.split(".")[2]]: value };
    }
  });
  return w;
}
const carried = (slug, over = {}) => swappable(slug, { carryType: "worn", handsHeld: 0, ...over });

function scripted(weapon, outcomes) {
  const strike = firearmStrike(weapon);
  const queue = [...outcomes];
  strike.variants.forEach((v, i) => {
    v.index = i;
    v.roll = vi.fn(async () => {
      globalThis.game.messages.contents.push({ flags: { pf2e: { context: { outcome: queue.shift() ?? "failure" } } }, rolls: [{}] });
      if (weapon.system.range) await weapon.consumeAmmo();
    });
  });
  const base = strike.damage;
  strike.damage = vi.fn(async (args) => (args?.getFormula ? "1d8 piercing" : base?.(args)));
  strike.critical = vi.fn(async () => ({ total: 16, alter: async () => ({ total: 16 }) }));
  return strike;
}

/** A Gunslinger holding a flintlock pistol (the Risky Reload shooter) with `extras` carried, with or without the feat. */
function setup({ extras = [], withFeat = true, outcome = "failure" } = {}) {
  const weapon = swappable("flintlock-pistol");
  const foe = makeCombatant({ id: "orc", gx: 1, gy: 0, disposition: 1 });
  foe.actor.saves = { reflex: { roll: vi.fn() } };
  const strike = scripted(weapon, [outcome]);
  const { gunslinger, combat, actor } = gunslingerSetup({ weapons: [weapon], stack: [ammoItem("rounds-flintlock-pistol", 5)], foes: [foe], picks: [], actionsRemaining: 3, feats: [real("risky-reload")], strikes: [strike] });
  actor.name = "Gunslinger";
  actor.level = 8;
  actor.classDC = { dc: { value: 24 } };
  // the backup weapons are carried (on the actor's items and weapon list); the feat is an item like every other feat
  actor.itemTypes.weapon = [weapon, ...extras];
  actor.items = [...actor.items, ...extras, ...(withFeat ? [backupFeat()] : [])];
  combat.combatants = Object.assign([gunslinger, foe], { get: (id) => [gunslinger, foe].find((c) => c.id === id) });
  const asFoe = { id: foe.id, name: foe.id, hasLineOfSight: true, distanceSquares: 1, distanceFeet: 5, token: foe.token, actor: foe.actor };
  const entry = computeGunslingerVocabularyEntries(actor, [asFoe], 3, { featureCtx: { firearms: firearmFacts(actor) }, gridDistanceFt: 5, demoralizeImmune: () => false }).find((e) => e.gunslingerKind === "riskyReload");
  turnState(combat).maneuverPicks = [{ type: "feat", slug: entry.slug, targetId: entry.targetId, rationale: "r" }];
  const id = `feat:${entry.itemId}:${entry.targetId}:${entry.slug}`;
  const candidate = { type: "feat", kind: "gunslinger", gunslingerKind: entry.gunslingerKind, slug: entry.baseSlug, itemId: entry.itemId, weaponId: entry.weaponId, weaponSlug: entry.weaponSlug, targetId: entry.targetId, cost: entry.cost };
  return { gunslinger, combat, actor, weapon, id, candidate, reactionUsed: () => combat.getFlag("pf2e-dungeon-crawl", "reactionUsed") };
}

describe("Instant Backup through the real misfire path", () => {
  it("a misfire with a loaded backup pistol: released to worn (still jammed), the backup drawn, the reaction spent, the attack still a critical failure", async () => {
    const backup = carried("flintlock-pistol", { rounds: 1 });
    const sword = carried("longsword");
    const s = setup({ extras: [sword, backup] });
    const result = await executeGunslingerFeat(s.combat, s.gunslinger, s.candidate);
    expect(isJammed(s.weapon)).toBe(true);
    expect(s.weapon.system.equipped).toMatchObject({ carryType: "worn", handsHeld: 0 });
    expect(backup.system.equipped).toMatchObject({ carryType: "held", handsHeld: 1 });
    expect(sword.system.equipped.carryType).toBe("worn");
    expect(s.reactionUsed()).toEqual({ gs: 1 });
    expect(result.strikeRecords[0].outcome).toBe("criticalFailure");
    expect(result.results[0].text).toContain("jams");
    expect(result.results[0].text).toContain(`released the ${s.weapon.name}`);
    expect(result.results[0].text).toContain(`drew the ${backup.name}`);
  });
  it("runs through applyAgentDecision (the agent turn) and draws the best melee weapon when no loaded ranged backup exists", async () => {
    const dagger = carried("dagger");
    const sword = carried("longsword");
    const s = setup({ extras: [dagger, sword] });
    await applyAgentDecision(s.combat, "gs", s.id, "r");
    expect(isJammed(s.weapon)).toBe(true);
    expect(s.weapon.system.equipped.carryType).toBe("worn");
    expect(sword.system.equipped).toMatchObject({ carryType: "held", handsHeld: 1 });
    expect(dagger.system.equipped.carryType).toBe("worn");
    expect(s.reactionUsed()).toEqual({ gs: 1 });
  });
  it("with no eligible backup (only a two-handed crossbow for a one-handed pistol) nothing is offered and nothing changes", async () => {
    const crossbow = carried("crossbow", { rounds: 1 });
    const s = setup({ extras: [crossbow] });
    const result = await executeGunslingerFeat(s.combat, s.gunslinger, s.candidate);
    expect(isJammed(s.weapon)).toBe(true); // the misfire itself is unchanged
    expect(result.strikeRecords[0].outcome).toBe("criticalFailure");
    expect(s.weapon.system.equipped).toMatchObject({ carryType: "held", handsHeld: 1 });
    expect(crossbow.update).not.toHaveBeenCalled();
    expect(s.reactionUsed()).toEqual({});
    expect(result.results[0].text).not.toContain("released");
  });
  it("a Gunslinger without the feat is offered nothing even with a backup carried", async () => {
    const sword = carried("longsword");
    const s = setup({ extras: [sword], withFeat: false });
    await executeGunslingerFeat(s.combat, s.gunslinger, s.candidate);
    expect(isJammed(s.weapon)).toBe(true);
    expect(sword.update).not.toHaveBeenCalled();
    expect(s.weapon.system.equipped.carryType).toBe("held");
  });
  it("a Gunslinger whose reaction is already spent this round is offered nothing", async () => {
    const sword = carried("longsword");
    const s = setup({ extras: [sword] });
    await s.combat.setFlag("pf2e-dungeon-crawl", "reactionUsed", { gs: 1 });
    await executeGunslingerFeat(s.combat, s.gunslinger, s.candidate);
    expect(isJammed(s.weapon)).toBe(true);
    expect(sword.update).not.toHaveBeenCalled();
  });
  it("a successful attack does not misfire, so nothing is offered", async () => {
    const sword = carried("longsword");
    const s = setup({ extras: [sword], outcome: "success" });
    await executeGunslingerFeat(s.combat, s.gunslinger, s.candidate);
    expect(isJammed(s.weapon)).toBe(false);
    expect(sword.update).not.toHaveBeenCalled();
    expect(s.reactionUsed()).toEqual({});
  });
});
