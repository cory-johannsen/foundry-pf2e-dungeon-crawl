// #2283: shared fixtures for Penetrating Fire. Real pf2e 8.7.2 data (tests/fixtures/penetrating-fire-real.json, copied from
// the packs: the feat text, and the sizes and ACs of the goblin warrior (sm, 16), ogre warrior (lg, 17) and cloud giant
// (huge, 30)), a real flintlock pistol / hand crossbow from the firearm slice, and a scene the REAL coverInputFor reads.
//
// Live shapes checked against pf2e 8.7.2 (/srv/foundry/data/Data/systems/pf2e/pf2e.mjs): `actor.size` is the size word
// (`system.traits.size.value ?? "med"`), and `actor.armorClass` is the prepared Statistic's DC (`.value`) while
// `system.attributes.ac.value` is its trace data -- a creature has both once prepared, the compendium only the latter.
// An evaluated DamageRoll's `alter(multiplier, addend)` returns a NEW roll synchronously (it multiplies each instance);
// the module awaits it, so the plain shape below is async and the live shape is sync.
import { readFileSync } from "node:fs";
import { vi } from "vitest";
import { makeCombatant } from "./feat-execution-fixture.mjs";
import { ammoItem, firearmStrike, gunslingerSetup, liveWeapon, turnState } from "./firearm-fixture.mjs";

export const REAL = JSON.parse(readFileSync(new URL("../fixtures/penetrating-fire-real.json", import.meta.url), "utf8"));
export const G = 100;
const SIDE = { sm: 1, med: 1, lg: 2, huge: 3 };

/** The Penetrating Fire feat item with its real compendium text. */
export function pfFeatItem() {
  return { id: "feat-penetrating-fire", slug: "penetrating-fire", name: REAL.feat.name, type: "feat", system: structuredClone(REAL.feat.system) };
}

/** An evaluated damage roll stand-in: `alter` returns a new roll (sync when `live`, as pf2e's, async otherwise). */
export function damageRoll(total, { live = true, label = "base" } = {}) {
  const roll = { total, label, options: {}, formula: `${total}` };
  roll.alter = vi.fn((multiplier, addend = 0) => {
    const next = damageRoll(Math.floor(total * multiplier) + addend, { live, label: `${label}*${multiplier}` });
    return live ? next : Promise.resolve(next);
  });
  return roll;
}

/** The attack-roll message roll: a `total` and a d20 die with the kept natural result. */
export const attackRoll = (total, natural) => ({ total, dice: [{ faces: 20, results: [{ result: natural, active: true }] }] });

/**
 * A scene with a Gunslinger at (0,0), `near` and `far` foes and optional extras, every token carrying what the real
 * coverInputFor reads (`id`, `actor`, `getFlag`, a footprint sized by the creature), the Gunslinger's Strike scripted
 * to a given attack roll and the damage rolls its damage()/critical() return.
 *
 * `foe` entries: `{ id, at: [gx, gy], creature: "goblin" | "ogre" | "giant", live }`.
 */
export function pfSetup({
  foes = [{ id: "near", at: [2, 0], creature: "goblin" }, { id: "far", at: [4, 0], creature: "goblin" }],
  weaponSlug = "flintlock-pistol", rounds = 1, actions = 3, mapIncrement = 0, live = true,
  attack = { total: 20, natural: 12, outcome: "success" }, damage = 6, covers = [], walls = [], feat = pfFeatItem(), withFeat = true, loaded = true,
} = {}) {
  const weapon = liveWeapon(weaponSlug, { rounds: loaded ? rounds : 0 });
  const calls = { rollOrder: [], damage: vi.fn(), critical: vi.fn() };
  const strike = firearmStrike(weapon);
  strike.variants.forEach((variant, i) => {
    variant.roll = vi.fn(async () => {
      calls.rollOrder.push(`variant:${i}`);
      globalThis.game.messages.contents.push({ flags: { pf2e: { context: { outcome: attack.outcome } } }, rolls: [attackRoll(attack.total, attack.natural)] });
      if (weapon.system.range) await weapon.consumeAmmo();
    });
  });
  strike.damage = vi.fn(async (args) => { calls.damage(args); return damageRoll(damage, { live }); });
  strike.critical = vi.fn(async (args) => { calls.critical(args); return damageRoll(damage * 2, { live, label: "crit" }); });

  const foeCombatants = foes.map((f) => {
    const real = REAL.creatures[f.creature];
    const c = makeCombatant({ id: f.id, gx: f.at[0], gy: f.at[1], disposition: 1 });
    const size = real.system.traits.size.value;
    c.actor.system.traits.size = { value: size };
    c.actor.system.attributes.ac = { value: real.system.attributes.ac.value };
    if (f.live ?? live) c.actor.armorClass = { value: real.system.attributes.ac.value };
    c.actor.name = real.name;
    c.actor.applyDamage = vi.fn(async () => {});
    Object.assign(c.token, { id: `tok-${f.id}`, actor: c.actor, getFlag: () => undefined, width: SIDE[size], height: SIDE[size] });
    c.tokenId = `tok-${f.id}`;
    return c;
  });
  const { gunslinger, combat, actor } = gunslingerSetup({
    weapons: [weapon], stack: [ammoItem(weapon.system.ammo.baseType, 5)], foes: foeCombatants, picks: [], actionsRemaining: actions,
    feats: withFeat ? [feat] : [], strikes: [strike],
  });
  turnState(combat).mapIncrement = mapIncrement;
  actor.name = "Gunslinger";
  actor.level = 10;
  actor.applyDamage = vi.fn(async () => {});
  Object.assign(gunslinger.token, { id: "tok-gs", actor, getFlag: () => undefined });
  gunslinger.tokenId = "tok-gs";
  const tokens = [gunslinger.token, ...foeCombatants.map((c) => c.token)];
  for (const [gx, gy] of covers) {
    tokens.push({ id: `cover-${gx}-${gy}`, x: gx * G, y: gy * G, width: 1, height: 1, getFlag: (_m, k) => (k === "coverItem" ? true : undefined), actor: { type: "hazard", system: { attributes: { hp: { value: 10 } } } } });
  }
  combat.scene.tokens = Object.assign(tokens, { contents: tokens, get: (id) => tokens.find((t) => t.id === id) });
  combat.scene.walls = { contents: walls };
  combat.combatants = Object.assign([gunslinger, ...foeCombatants], { get: (id) => [gunslinger, ...foeCombatants].find((c) => c.id === id) });
  return { gunslinger, combat, actor, weapon, strike, foes: Object.fromEntries(foeCombatants.map((c) => [c.id, c])), calls };
}
