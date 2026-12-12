// #1390: shared stubs for the firearm tests: live-shaped firearm/crossbow weapons built from the real pf2e
// 8.7.2 compendium data (tests/fixtures/gunslinger-firearm-slice.json) and a gunslinger combatant.
// pf2e 8.7.2 keeps the rounds in a weapon as `subitems` (ammo items with a quantity), loads them with
// `weapon.attach(ammoItem, { quantity, stack })` (which also takes them off the actor's ammo stack), and
// the system's own Strike roll spends one round through `weapon.consumeAmmo()`.
import { readFileSync } from "node:fs";
import { vi } from "vitest";
import { makeCombat, makeCombatant, makeStrike } from "./feat-execution-fixture.mjs";

export { installGlobals, turnState } from "./feat-execution-fixture.mjs";

export const SLICE = JSON.parse(readFileSync(new URL("../fixtures/gunslinger-firearm-slice.json", import.meta.url), "utf8"));
let seq = 0;

/** An ammo item on the actor (`stack`) or loaded in a weapon. */
export function ammoItem(baseItem, quantity, { magazine = false, uses = null, stowed = false } = {}) {
  return {
    id: `ammo${++seq}`,
    type: "ammo",
    quantity,
    isMagazine: magazine,
    isStowed: stowed,
    system: { baseItem, uses: uses ?? { value: 1, max: magazine ? 6 : 1 } },
    isAmmoFor(weapon) {
      return weapon?.system?.ammo?.baseType === this.system.baseItem;
    },
  };
}

/** A live-shaped weapon: real fixture data, loaded with `rounds` rounds (or explicit `subitems`). */
export function liveWeapon(slug, { carryType = "held", handsHeld = 1, rounds = 0, capacity = null, sys = null, subitems = null, broken = false } = {}) {
  const source = structuredClone(SLICE.weapons[slug]);
  const system = { ...source.system, equipped: { carryType, handsHeld } };
  if (capacity !== null) system.ammo = { ...system.ammo, capacity };
  if (sys) Object.assign(system, sys);
  const baseType = system.ammo?.baseType;
  const weapon = {
    id: `w-${slug}-${++seq}`,
    name: source.name,
    slug,
    type: "weapon",
    system,
    isBroken: broken,
    isDestroyed: false,
    subitems: subitems ?? (rounds > 0 ? [ammoItem(baseType, rounds)] : []),
    get reload() {
      return this.system.reload?.value || null;
    },
    get handsHeld() {
      return this.system.equipped.carryType === "held" ? this.system.equipped.handsHeld ?? 1 : 0;
    },
    get isRanged() {
      return !!this.system.range;
    },
    get ammo() {
      return null;
    },
  };
  weapon.attach = vi.fn(async (ammo, { quantity = 1, stack = false } = {}) => {
    const mine = stack ? weapon.subitems.find((s) => s.system.baseItem === ammo.system.baseItem) : null;
    if (mine) mine.quantity += quantity;
    else weapon.subitems.push(ammoItem(ammo.system.baseItem, quantity));
    ammo.quantity -= quantity;
  });
  // #1876: the module's own flag (a misfire's jam) and the hit-point update an explosion's break goes through.
  weapon.flags = {};
  weapon.getFlag = (_m, key) => weapon.flags["pf2e-dungeon-crawl"]?.[key];
  weapon.setFlag = vi.fn(async (_m, key, value) => {
    weapon.flags = { ...weapon.flags, "pf2e-dungeon-crawl": { ...weapon.flags["pf2e-dungeon-crawl"], [key]: value } };
  });
  weapon.update = vi.fn(async (changes) => {
    const hp = changes["system.hp.value"];
    if (hp !== undefined) {
      weapon.system.hp = { ...weapon.system.hp, value: hp };
      weapon.isBroken = hp <= (weapon.system.hp.brokenThreshold ?? 0);
    }
  });
  weapon.consumeAmmo = vi.fn(async () => {
    const first = weapon.subitems.find((s) => s.quantity > 0);
    if (first) first.quantity -= 1;
  });
  return weapon;
}

/** A character's strike action for `weapon` (as system.actions lists it: `ready` stays true for an unloaded firearm). */
export function firearmStrike(weapon) {
  const strike = makeStrike(weapon);
  strike.type = "strike";
  return strike;
}

/**
 * A gunslinger (a character) at (0,0) holding `weapons`, with `stack` ammo items in the pack and one foe
 * `foes`; `picks` is the persisted feat pick list.
 */
export function gunslingerSetup({ weapons, stack = [], foes = [], picks = [], actionsRemaining = 3, feats = [], strikes = null } = {}) {
  const gunslinger = makeCombatant({
    id: "gs", gx: 0, gy: 0, disposition: -1, type: "character",
    actions: strikes ?? weapons.map(firearmStrike), feat: feats,
  });
  gunslinger.actor.itemTypes.weapon = weapons;
  gunslinger.actor.itemTypes.ammo = stack;
  gunslinger.actor.items = [...weapons, ...stack];
  const combat = makeCombat(gunslinger, foes, { picks, actionsRemaining });
  combat.started = true;
  return { gunslinger, combat, actor: gunslinger.actor };
}
