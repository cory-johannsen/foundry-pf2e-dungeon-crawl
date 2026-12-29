/**
 * #962: pure helpers for the champion ally-protection reactions (Retributive
 * Strike, Flash of Grandeur) -- no Foundry API surface. dungeon-combat.mjs
 * owns the geometry, the collector, the executor and the damage seams; this
 * file owns the numbers.
 *
 * RAW (Player Core, champion reactions, read from the pf2e packs): "An enemy
 * damages your ally, and both are in your champion's aura. The ally gains
 * resistance to all damage against the triggering damage equal to 2 + your
 * level." The resistance covers the TRIGGERING damage only -- it never
 * persists as a standing resistance.
 */
import { stripHtml } from "./npc-reaction-text.mjs";
import { troopHasCondition } from "./troop-segments.mjs"; // #3480

/** The champion's aura radius when the actor data does not say otherwise
 * (the Champion's Aura class feature is a 15-foot emanation). */
export const DEFAULT_CHAMPION_AURA_FEET = 15;

/** The ally's resistance to all damage against the triggering damage: 2 + the
 * champion's level. */
export function championAllyResistance(level) {
  const n = Number(level);
  return 2 + (Number.isFinite(n) ? n : 0);
}

/**
 * #1887: the resistance an NPC protector's own item states ("The ally gains resistance 10 to all damage against the
 * triggering damage ..."): the integer after "resistance " in the item's plain description, or null when the text has
 * none or more than one (an unreadable or ambiguous item is never offered). Archon's Protection, Archon's Aegis and the
 * Shabti's Glimpse of Redemption each carry their own number (3, 5, 6, 10, 15 or 20 in pf2e 8.7.2).
 */
export function readTextResistance(item) {
  const text = stripHtml(item?.system?.description?.value);
  const found = [...text.matchAll(/\bresistance (\d+)\b/gi)];
  if (found.length !== 1) return null;
  const n = Number(found[0][1]);
  return Number.isInteger(n) && n > 0 ? n : null;
}

/**
 * #1887: Archon's Aegis's rider, read from the item's own enrichers: "the enemy takes @Damage[(1d8+4)[piercing]] damage
 * (@Check[reflex|dc:34|basic] save)". `{ damage, damageType, dc }`, or null unless there is exactly one damage enricher
 * of that shape and exactly one basic Reflex check (anything else is never offered).
 */
export function readAegisRider(item) {
  const html = String(item?.system?.description?.value ?? "");
  const damage = [...html.matchAll(/@Damage\[\((\d+d\d+(?:\+\d+)?)\)\[([a-z-]+)\]\]/gi)];
  const checks = [...html.matchAll(/@Check\[([^\]]*)\]/gi)];
  if (damage.length !== 1 || checks.length !== 1) return null;
  const check = /^reflex\|dc:(\d+)\|basic$/i.exec(checks[0][1]);
  if (!check) return null;
  return { damage: damage[0][1], damageType: damage[0][2].toLowerCase(), dc: Number(check[1]) };
}

/**
 * #1887: the Shabti's Glimpse of Redemption numbers from its own text: "resistance 6" and "Enfeebled 2 until the end of
 * its next turn". `{ resistance, enfeebled }`, or null when either is unreadable or the duration is not the one the
 * executor applies (until the end of the foe's next turn).
 */
export function readGlimpseNumbers(item) {
  const resistance = readTextResistance(item);
  if (resistance == null) return null;
  const text = stripHtml(item?.system?.description?.value);
  const enfeebled = [...text.matchAll(/\bEnfeebled (\d+)\b/gi)];
  if (enfeebled.length !== 1 || !/until the end of its next turn/i.test(text)) return null;
  return { resistance, enfeebled: Number(enfeebled[0][1]) };
}

/**
 * #4189: an NPC's Iron Command numbers from its own text: the Refuse damage `@Damage[Nd6[mental]]` (exactly ONE damage enricher in the text, d6 mental) and the extra damage its Strikes deal
 * ("deal 1 extra damage" or "deal an additional 3 damage": exactly one such sentence) until the end of its next turn. `{ dice, extra }`, or null when anything is unreadable or ambiguous
 * (an unreadable item is never offered).
 */
export function readIronCommandNumbers(item) {
  const html = String(item?.system?.description?.value ?? "");
  const damage = [...html.matchAll(/@Damage\[/gi)];
  const dice = [...html.matchAll(/@Damage\[(\d+)d6\[mental\]\]/gi)];
  if (damage.length !== 1 || dice.length !== 1) return null;
  const text = stripHtml(html);
  const extra = [...text.matchAll(/\bdeals? (?:an additional (\d+) damage|(\d+) extra damage)/gi)];
  if (extra.length !== 1 || !/\buntil the end of (?:your|his|her|their|its) next turn\b/i.test(text)) return null;
  const dieCount = Number(dice[0][1]);
  const extraDamage = Number(extra[0][1] ?? extra[0][2]);
  return Number.isInteger(dieCount) && dieCount > 0 && Number.isInteger(extraDamage) && extraDamage > 0 ? { dice: dieCount, extra: extraDamage } : null;
}

/**
 * #4189: the spirit/void facts of `actor` for the Iron Command type picker, from the live IWR shape (`attributes.immunities`
 * `{ type }`, `attributes.resistances` and `.weaknesses` `{ type, value }`; arrays or Set-likes, read through `Array.from`).
 * Unreadable data counts as none.
 */
export function ironCommandTypeProfile(actor) {
  const profile = { immune: [], resist: {}, weak: {} };
  try {
    const attrs = actor?.attributes ?? {};
    for (const i of Array.from(attrs.immunities ?? [])) if (i?.type === "spirit" || i?.type === "void") profile.immune.push(i.type);
    for (const [key, field] of [["resist", "resistances"], ["weak", "weaknesses"]]) {
      for (const r of Array.from(attrs[field] ?? [])) {
        const n = Number(r?.value);
        if ((r?.type === "spirit" || r?.type === "void") && Number.isFinite(n) && n > 0) profile[key][r.type] = Math.max(profile[key][r.type] ?? 0, n);
      }
    }
  } catch {
    // unreadable IWR data counts as none
  }
  return profile;
}

/**
 * #4189: "You choose whether the damage type is spirit or void": the type the target resists less (resistance minus
 * weakness, an immunity counting as infinite), spirit on a tie and when both are immune. `profile` is
 * `{ immune: string[], resist: { [type]: number }, weak: { [type]: number } }`.
 */
export function pickIronCommandType(profile) {
  const score = (type) => ((profile?.immune ?? []).includes(type) ? Infinity : (Number(profile?.resist?.[type]) || 0) - (Number(profile?.weak?.[type]) || 0));
  return score("void") < score("spirit") ? "void" : "spirit";
}

/** The basic-save damage multiplier of a degree: critical failure doubles, failure is full, success halves, critical
 * success is none. */
const BASIC_SAVE_MULTIPLIER = { criticalFailure: 2, failure: 1, success: 0.5, criticalSuccess: 0 };

/**
 * #1887: Archon's Aegis's rider -- the enemy's basic Reflex save and the damage by degree -- with every Foundry call
 * injected (`rollSave(descriptor) -> { outcome } | null`, `rollDamage(formula, multiplier) -> roll`,
 * `applyDamage(roll, outcome)`), so this stays pure. Never throws: a save that cannot be rolled or a failing damage call
 * reports `{ performed: false, note }` and the caller leaves the resistance in force.
 */
export async function runAegisRider({ rider, rollSave, rollDamage, applyDamage }) {
  const formula = `(${rider.damage})[${rider.damageType}]`;
  const byHand = (why) => ({ performed: false, note: `${why}: apply ${rider.damage} ${rider.damageType} damage (basic Reflex save DC ${rider.dc}) by hand.` });
  try {
    const rolled = await rollSave({ save: "reflex", dc: rider.dc });
    const outcome = rolled?.outcome ?? null;
    if (!outcome) return byHand("The enemy's Reflex save could not be rolled");
    const multiplier = BASIC_SAVE_MULTIPLIER[outcome] ?? 0;
    if (multiplier <= 0) return { performed: true, outcome, dealt: 0, note: `${outcome} on the Reflex save (DC ${rider.dc}): no damage.` };
    const roll = await rollDamage(formula, multiplier);
    await applyDamage(roll, outcome);
    return { performed: true, outcome, dealt: roll?.total ?? null, note: `${outcome} on the Reflex save (DC ${rider.dc}): ${roll?.total ?? "?"} ${rider.damageType} damage (${formula} x${multiplier}) before resistances.` };
  } catch (err) {
    return byHand(`The Aegis damage failed (${err?.message ?? err})`);
  }
}

/** A throwaway PF2e effect granting resistance to all damage, created on the
 * ally for the duration of ONE applyDamage call. PF2e then applies it with
 * the ally's own weaknesses and resistances (highest applicable resistance
 * wins, per RAW) and the damage roll stays a roll, so persistent-damage
 * conditions still attach. */
export function allyResistanceEffectSource(resistance, label = "Ally protection", typed = {}) {
  // #4159: a fixed reduction arrives as `typed` shares ({ type: amount }), one typed Resistance rule each.
  const shares = Object.entries(typed ?? {}).filter(([type, v]) => type && Number.isFinite(Number(v)) && Number(v) > 0);
  const rules = [];
  if (Number(resistance) > 0 || !shares.length) rules.push({ key: "Resistance", type: "all-damage", value: Number(resistance) || 0 });
  for (const [type, v] of shares) rules.push({ key: "Resistance", type, value: Number(v) });
  return {
    type: "effect",
    name: `${label} (triggering damage)`,
    img: "icons/svg/shield.svg",
    system: {
      slug: "pf2edc-ally-protection",
      description: { value: "" },
      duration: { value: -1, unit: "unlimited", expiry: null, sustained: false },
      rules,
      tokenIcon: { show: false },
    },
    flags: { "pf2e-dungeon-crawl": { allyProtectionTemp: true } },
  };
}

/** The champion's aura radius in feet: the largest `Aura` rule-element radius
 * on an item whose slug/name mentions "champion" (data is read defensively;
 * anything unreadable falls back to the 15-foot default). */
export function championAuraFeet(actor) {
  let best = null;
  try {
    for (const item of Array.from(actor?.items ?? [])) {
      const label = `${item?.slug ?? item?.system?.slug ?? ""} ${item?.name ?? ""}`;
      if (!/champion/i.test(label)) continue;
      for (const rule of item?.system?.rules ?? []) {
        if (rule?.key !== "Aura") continue;
        const radius = Number(rule.radius);
        if (Number.isFinite(radius) && radius > 0) best = Math.max(best ?? 0, radius);
      }
    }
  } catch {
    best = null;
  }
  return best ?? DEFAULT_CHAMPION_AURA_FEET;
}

/** Whether the reactor and the damaged ally are both in the reactor's aura:
 * the ally is within `auraFeet` of the reactor (the reactor is trivially in
 * its own aura). */
export function allyInChampionAura(reactorToAllyFeet, auraFeet) {
  const feet = Number(reactorToAllyFeet);
  return Number.isFinite(feet) && feet <= auraFeet;
}

/** Whether `actor` is encumbered (Nimble Dodge: "you are not encumbered").
 * Unreadable data counts as encumbered, so the reaction is skipped (spec:
 * unreadable data excludes the reaction). */
export function isEncumbered(actor) {
  try {
    return troopHasCondition(actor, "encumbered", { rethrow: true });
  } catch {
    return true;
  }
}
