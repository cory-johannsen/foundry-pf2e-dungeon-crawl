// #2281: shared fixtures for Called Shot. Real pf2e 8.7.2 data (tests/fixtures/called-shot-real.json, copied from
// packs/pf2e: the feat feats/class/gunslinger/level-10/called-shot.json, the two feat-effects, and the creature slices
// wyvern, harpy, ogre-warrior, kobold-cavern-mage, dullahan, gelatinous-cube).
//
// Two shapes per creature, because the compendium and the live actor differ:
//   plain (the compendium/source shape): `system.attributes.speed { value, otherSpeeds: [{ type, value }] }`, the items as
//     an Array on `actor.items` (type melee / spellcastingEntry / action), `system.traits.value`;
//   live (pf2e 8.7.2 prepared actor, read from pf2e.mjs): `system.movement.speeds[type] { base, value }` (the derived
//     attributes.speed is gone), `_source.system.attributes.speed` (the source), `actor.traits` a Set,
//     `actor.itemTypes.spellcastingEntry` an Array, and the Strikes as `system.actions` entries with `totalModifier` and
//     an `item` whose `isRanged` is a getter over `system.range`.
import { readFileSync } from "node:fs";
import { vi } from "vitest";
import { makeCombatant } from "./feat-execution-fixture.mjs";
import { ammoItem, gunslingerSetup, liveWeapon, turnState } from "./firearm-fixture.mjs";
import { attackRoll, damageRoll, FakeDamageRoll } from "./paired-shots-fixture.mjs";

export const REAL = JSON.parse(readFileSync(new URL("../fixtures/called-shot-real.json", import.meta.url), "utf8"));
export { liveWeapon, turnState, FakeDamageRoll };

/** The Called Shot feat item with its real compendium text. */
export function featItem() {
  return { id: "feat-called-shot", slug: "called-shot", name: REAL.feat.name, type: REAL.feat.type, system: structuredClone(REAL.feat.system) };
}

const isRangedItem = (i) => !!i.range || (i.traits ?? []).some((t) => /^(thrown|range-increment)/.test(t));

/**
 * Dresses `combatant` as the real creature `key`: its name, traits, Speeds, items and Strikes in the plain or live shape, its
 * token elevation, and `hp`. Returns the combatant.
 */
export function dressFoe(combatant, key, { live = false, elevation = 0, hp = 100, traits = null, extraItems = [] } = {}) {
  const real = REAL.creatures[key];
  const actor = combatant.actor;
  const creatureTraits = traits ?? real.traits;
  actor.name = real.name;
  const items = [...real.items.map((i) => ({ ...structuredClone(i), id: `${key}-${i.name}`, system: { range: i.range, traits: { value: i.traits }, bonus: { value: i.bonus } } })), ...extraItems];
  actor.system.traits = { size: { value: "med" }, value: creatureTraits };
  actor.system.attributes = { hp: { value: hp, max: hp, temp: 0 } };
  if (live) {
    actor.traits = new Set(creatureTraits);
    actor._source = { system: { attributes: { speed: structuredClone(real.speed) } } };
    const speeds = { land: { base: real.speed.value, value: real.speed.value } };
    for (const s of real.speed.otherSpeeds) speeds[s.type] = { base: s.value, value: s.value };
    actor.system.movement = { speeds };
    actor.items = [];
    actor.itemTypes.spellcastingEntry = items.filter((i) => i.type === "spellcastingEntry");
    actor.itemTypes.action = items.filter((i) => i.type === "action");
    actor.system.actions = items
      .filter((i) => i.type === "melee")
      .map((i) => ({
        type: "strike", ready: true, slug: i.name.toLowerCase(), label: i.name, totalModifier: i.system.bonus.value ?? 0,
        item: { id: i.id, slug: i.name.toLowerCase(), system: { range: i.system.range, traits: i.system.traits }, get isRanged() { return isRangedItem({ range: this.system.range, traits: this.system.traits.value }); } },
      }));
  } else {
    actor.system.attributes.speed = structuredClone(real.speed);
    actor.system.movement = undefined;
    actor.items = items;
  }
  combatant.token.elevation = elevation;
  return combatant;
}

/**
 * A Gunslinger at (0,0) holding `weapons` (default one loaded flintlock pistol) with the Called Shot feat and foes dressed as
 * real creatures. Each Strike's attack roll is scripted from `outcomes[0]`; its damage() / critical() return held DamageRoll
 * stand-ins (`damage` / `critical` totals), and the target's applyDamage lowers its hit points by that total unless `absorb`
 * (a resistance that swallows it) is set.
 *
 * `foes`: `{ id, gx, creature, live, elevation, hp, absorb }`.
 */
export function csSetup({
  weapons = [liveWeapon("flintlock-pistol", { handsHeld: 1, rounds: 1 })], outcomes = ["success"], damage = 8, critical = 16, absorb = false,
  actions = 3, mapIncrement = 0, foes = [{ id: "orc", gx: 2, creature: "ogre-warrior" }], withFeat = true, feat = featItem(), picks = [], initiative = 17,
} = {}) {
  const rolled = [];
  const strikes = weapons.map((w, i) => {
    const st = { type: "strike", ready: true, slug: w.slug, label: w.slug, item: w, traits: [], variants: [0, 1, 2].map(() => ({ roll: null })), damage: null, critical: null };
    st.variants.forEach((variant, v) => {
      variant.roll = vi.fn(async (args) => {
        rolled.push({ index: i, weaponId: w.id, variant: v, args });
        globalThis.game.messages.contents.push({ flags: { pf2e: { context: { outcome: outcomes[Math.min(rolled.length - 1, outcomes.length - 1)] } } }, rolls: [attackRoll()] });
        if (w.system.range) await w.consumeAmmo();
      });
    });
    st.damage = vi.fn(async () => damageRoll([{ type: "piercing", total: damage }], { live: true }));
    st.critical = vi.fn(async () => damageRoll([{ type: "piercing", total: critical }], { live: true }));
    return st;
  });
  const foeCombatants = foes.map((f) => {
    const c = makeCombatant({ id: f.id, gx: f.gx, gy: 0, disposition: 1 });
    c.initiative = 5;
    dressFoe(c, f.creature ?? "ogre-warrior", { live: f.live ?? false, elevation: f.elevation ?? 0, hp: f.hp ?? 100, traits: f.traits ?? null });
    c.actor.applied = [];
    c.toggleDefeated = vi.fn(async function () { this.isDefeated = true; });
    c.actor.applyDamage = vi.fn(async (args) => {
      const total = (args.damage.instances ?? []).reduce((s, i) => s + i.total, 0);
      c.actor.applied.push(total);
      if (!(f.absorb ?? absorb)) c.actor.system.attributes.hp.value = Math.max(0, c.actor.system.attributes.hp.value - total);
    });
    return c;
  });
  const { gunslinger, combat, actor } = gunslingerSetup({
    weapons, stack: [ammoItem(weapons[0]?.system.ammo?.baseType ?? "rounds-flintlock-pistol", 5)], foes: foeCombatants, picks, actionsRemaining: actions,
    feats: withFeat ? [feat] : [], strikes,
  });
  actor.name = "Gunslinger";
  actor.uuid = "Actor.gs";
  actor.level = 10;
  gunslinger.initiative = initiative;
  globalThis.CONFIG.Dice.rolls = [FakeDamageRoll];
  globalThis.game.userId = "u1";
  turnState(combat).mapIncrement = mapIncrement;
  return { gunslinger, combat, actor, weapons, strikes, rolled, foes: foeCombatants, feat };
}
