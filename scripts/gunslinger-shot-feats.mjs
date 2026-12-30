/**
 * #2285: the Gunslinger's Smoke Curtain and Alchemical Shot (firearm-state.mjs GUNSLINGER_FEATS).
 *
 * Lives outside dungeon-combat.mjs (#2388) and never imports it or the combat leaves: what still lives there (the Strike
 * roll, applyMisfire, the turn state, createZone, resolveImmuneUntil) arrives as `core`, handed in by the dispatch line in
 * executeGunslingerFeat. The offering helpers below are pure over the actor's items.
 *
 * Both feats misfire, so both are offered only while the owner-pinned misfire rule is (misfireRulePinned). Their
 * Requirements are not in the closed set the generic parser reads (the second clause of each is about carried items), so
 * the offer checks them itself from the actor's items and the table pins the Requirements text.
 */
import { rollForActor } from "./roll-for-actor.mjs"; // #2863
import { alchemicalBombOf, ammoLoaded, blackPowderCount, bombDamageType, firearmFunctional, isRangedFirearm, maxRangeFeet, misfireRulePinned, persistentDiceForBombLevel, wieldedWeapons } from "./firearm-state.mjs";
import { conditionItemUuid } from "./condition-uuid.mjs";
import { RELOAD_COMPOSITION_KINDS } from "./reload-composition-feats.mjs";

const MODULE_ID = "pf2e-dungeon-crawl";
export const SMOKE_ZONE_NAME = "Smoke Curtain";
export const SMOKE_RADIUS_FEET = 20;

/** The two `gunslingerKind`s this module handles. */
export const SHOT_FEAT_KINDS = new Set(["smokeCurtain", "alchemicalShot"]);

/**
 * `requirements` unchanged, except for a shot feat: its Requirements text is pinned (verifiedText) and checked by
 * shotFeatWeapons, so the closed-set parse (null for Alchemical Shot, an unreadable "wearing" clause for Smoke Curtain)
 * is bypassed.
 */
export function shotFeatRequirements(feat, parsed) {
  // #2276: Paired Shots' "two weapons, each of which ..." is outside the closed set too; paired-shots.mjs checks it.
  // #2277: Ostentatious Reload's "wielding two one-handed firearms" parses to a `wielding` predicate nothing can evaluate; ostentatiousPair checks it.
  // #2284: Siegebreaker's and Blast Tackle's "wielding a firearm that has the kickback or scatter trait, or a two-handed crossbow" parses to a `wielding` predicate nothing can evaluate; siegebreakerWeapons checks it.
  // #3164: Clear a Path's and Spinning Crush's "wielding a two-handed firearm or ... / a loaded firearm or loaded crossbow" parse to a `wielding` predicate nothing can evaluate; the reload-composition leaf checks them.
  // #2251: Trick Shot's "wielding a loaded crossbow or firearm" parses to a `wielding` predicate nothing can evaluate; trickShotWeapons checks it.
  return SHOT_FEAT_KINDS.has(feat?.kind) || feat?.kind === "pairedShots" || feat?.kind === "ostentatiousReload" || feat?.kind === "trickShot" || RELOAD_COMPOSITION_KINDS.has(feat?.kind) || feat?.kind === "siegebreaker" || feat?.kind === "blastTackle" ? [] : parsed;
}

/**
 * The wielded weapons `actor` can take `kind` with right now, each loaded and working; empty while the misfire rule is
 * unpinned or the carried-item Requirement fails.
 *  - Smoke Curtain: "a loaded firearm and ... a dose of black powder" (a firearm, not a crossbow; black powder counted
 *    in the inventory, as Final Shot does, since the module does not tell worn from stowed).
 *  - Alchemical Shot: "an alchemical bomb worn or in one hand, and ... a firearm or crossbow" (loaded, so the Strike can be made).
 */
export function shotFeatWeapons(kind, actor) {
  if (!SHOT_FEAT_KINDS.has(kind) || !misfireRulePinned()) return [];
  if (kind === "smokeCurtain") {
    if (blackPowderCount(actor) < 1) return [];
    return wieldedWeapons(actor).filter((w) => w.system?.group === "firearm" && firearmFunctional(w) && ammoLoaded(w));
  }
  if (!alchemicalBombOf(actor)) return [];
  return wieldedWeapons(actor).filter((w) => isRangedFirearm(w) && firearmFunctional(w) && ammoLoaded(w));
}

/** The vocabulary summary line for `kind` against a foe named `foeLabel`. */
export function shotFeatSummary(kind, { itemName, foeLabel, weaponName, bombName = null }) {
  if (kind === "smokeCurtain") {
    return `${itemName} (2 actions): shoot ${foeLabel} with your ${weaponName} and fill a 20-foot emanation around you with smoke, which makes creatures in it Concealed until the start of your next turn; a critical failure misfires`;
  }
  return `${itemName} (2 actions): pour ${bombName ?? "an alchemical bomb"} onto your ammunition (consuming it) and shoot ${foeLabel} with your ${weaponName}; a hit adds persistent damage of the bomb's type, any failure burns you for 1d6 of that type and misfires`;
}

// ---- #2285: the executors ----

/** Smoke Curtain's inline zone effect: Concealed while in the smoke, granted in memory (no pack effect grants Concealed). */
export function smokeConcealedEffectSource(item) {
  return {
    name: "Effect: Smoke Curtain (Concealed)",
    type: "effect",
    img: item?.img ?? "icons/svg/cloud.svg",
    system: {
      description: { value: "<p>Concealed while within the smoke.</p>" },
      duration: { value: -1, unit: "unlimited", expiry: null, sustained: false },
      rules: [{ key: "GrantItem", uuid: conditionItemUuid("concealed"), inMemoryOnly: true }],
      tokenIcon: { show: true },
      traits: { value: [] },
    },
  };
}

/** The `createZone` params for Smoke Curtain: a 20-foot emanation centred on the shooter's token that stays put and ends
 * at the start of the shooter's next turn (`expiresAtRoundTurn`, null when that turn cannot be read). */
export function smokeZoneParams(combat, combatant, item, core) {
  const grid = combat.scene?.grid ?? {};
  const gridSize = grid.size ?? 100;
  const doc = combatant.token?.document ?? combatant.token;
  const w = (doc?.width ?? 1) * gridSize;
  const h = (doc?.height ?? 1) * gridSize;
  return {
    name: SMOKE_ZONE_NAME,
    shape: "emanation",
    distanceFeet: SMOKE_RADIUS_FEET,
    center: { x: (doc?.x ?? 0) + w / 2, y: (doc?.y ?? 0) + h / 2 },
    tokenRadiusPx: w / 2,
    gridSize,
    gridDistance: grid.distance ?? 5,
    terrain: null,
    expiresAtRoundTurn: core.resolveImmuneUntil("untilSourceNextTurn", { combat, source: combatant })?.roundTurn ?? null,
    followsSource: false,
    sourceTokenId: combatant.token?.id ?? combatant.tokenId ?? null,
    itemKey: `smoke-curtain|${combatant.id}`,
    effect: { source: smokeConcealedEffectSource(item), who: "any" },
  };
}

/** Rolls `formula` as damage and applies it to `actor` (the way Triangle Shot's bleed and the surgical wound do:
 * `outcome: "success"`, so a persistent instance becomes pf2e's own persistent-damage condition and a critical never doubles it). */
async function applyDamageFormula(actor, token, formula, rollerActor = actor) {
  const DamageRoll = globalThis.CONFIG?.Dice?.rolls?.find((r) => r.name === "DamageRoll");
  if (!DamageRoll) throw new Error("no DamageRoll class");
  const roll = await rollForActor(rollerActor, new DamageRoll(formula)); // #2863: the shooter's own dice when they opted in
  await actor.applyDamage({ damage: roll, token, outcome: "success" }); // dmg-reaction: counter a shot feat rider
  return roll;
}

/** Smoke Curtain: the Strike, a misfire on a critical failure, then the smoke. */
async function smokeCurtain(combat, combatant, candidate, now, ctx, weapon, core) {
  const { target } = ctx;
  const { mapIncrement } = core.getAgentTurnState(combat, combatant.id);
  const rolled = await core.rollAndApplyStrikeAtVariant(combat, combatant, target, candidate.weaponSlug, mapIncrement);
  if (rolled === null || rolled === undefined) return ctx.noop; // nothing was spent
  let outcome = rolled;
  const texts = [`${weapon.name}: ${rolled}`];
  const notes = [];
  if (rolled === "criticalFailure") {
    const misfire = await core.applyMisfire(combat, combatant, weapon);
    if (misfire) texts.push(misfire.text);
  }
  const params = smokeZoneParams(combat, combatant, now.item, core);
  try {
    await core.createZone(combat.scene, params);
    texts.push(`a ${SMOKE_RADIUS_FEET}-foot cloud of smoke fills the area around you until the start of your next turn`);
    if (!params.expiresAtRoundTurn) notes.push(`${now.item.name}: could not work out the start of your next turn, so the smoke has no end -- remove it by hand then.`);
  } catch (err) {
    console.warn("#2285: the Smoke Curtain zone failed:", err?.message ?? err);
    notes.push(`${now.item.name}: the smoke could not be created (${err?.message ?? err}) -- creatures within 20 feet of ${combatant.name ?? "the Gunslinger"} are Concealed until the start of its next turn; apply it by hand.`);
  }
  notes.push(`${now.item.name}: creatures outside the smoke are concealed to creatures within it -- an attack from inside the smoke against a creature outside needs a DC 5 flat check; apply it by hand.`);
  notes.push(`${now.item.name}: the black powder is not consumed (the text names it only as a requirement).`);
  return {
    performed: true,
    attacks: 1,
    strikeRecords: [{ slug: candidate.weaponSlug, targetId: target.id, outcome }],
    results: [{ targetId: target.id, text: texts.join("; "), tone: core.HIT_TONES.has(outcome) ? "success" : "failure" }],
    gmNote: notes.join("\n"),
  };
}

/** Alchemical Shot: the bomb is consumed first (a failed update spends nothing), then the Strike; a hit puts persistent
 * damage of the bomb's type on the target, any failure burns the shooter for 1d6 of that type and misfires a firearm. */
async function alchemicalShot(combat, combatant, candidate, now, ctx, weapon, core) {
  const { target, noop } = ctx;
  const actor = combatant.actor;
  const bomb = alchemicalBombOf(actor);
  const type = bombDamageType(bomb);
  if (!bomb || !type) return noop;
  const dice = persistentDiceForBombLevel(bomb.system?.level?.value ?? bomb.level);
  const had = Number(bomb.quantity ?? bomb.system?.quantity);
  try {
    if (had > 1) await bomb.update({ "system.quantity": had - 1 });
    else await bomb.delete();
  } catch (err) {
    console.warn("#2285: consuming the bomb failed:", err?.message ?? err);
    return noop;
  }
  const notes = [`${now.item.name}: the Strike deals ${type} damage (the bomb's type) under the rules, but the module does not retype the Strike's own damage roll -- adjust it by hand if the difference matters.`];
  const { mapIncrement } = core.getAgentTurnState(combat, combatant.id);
  const rolled = await core.rollAndApplyStrikeAtVariant(combat, combatant, target, candidate.weaponSlug, mapIncrement);
  if (rolled === null || rolled === undefined) {
    // The bomb is already spent; the Strike could not be made.
    return { performed: true, attacks: 0, results: [], text: `${now.item.name}: ${bomb.name} consumed, but no Strike could be made`, tone: "failure", gmNote: [...notes, `${now.item.name}: no Strike could be made after the bomb was consumed.`].join("\n") };
  }
  let outcome = rolled;
  const texts = [`${weapon.name} with ${bomb.name}: ${rolled}`];
  if (core.HIT_TONES.has(rolled)) {
    if (!target.isDefeated) {
      try {
        await applyDamageFormula(target.actor, target.token, `(${dice})[persistent,${type}]`, actor);
        texts.push(`${dice} persistent ${type} damage`);
      } catch (err) {
        console.warn("#2285: the persistent damage failed:", err?.message ?? err);
        notes.push(`${now.item.name}: apply ${dice} persistent ${type} damage to ${target.name} by hand.`);
      }
    }
  } else if (rolled === "failure" || rolled === "criticalFailure") {
    try {
      const burn = await applyDamageFormula(actor, combatant.token, `1d6[${type}]`);
      texts.push(`you take ${burn.total} ${type} damage`);
    } catch (err) {
      console.warn("#2285: the Alchemical Shot backlash failed:", err?.message ?? err);
      notes.push(`${now.item.name}: you take 1d6 ${type} damage -- apply it by hand.`);
    }
    if (weapon.system?.group === "firearm") {
      const misfire = await core.applyMisfire(combat, combatant, weapon);
      if (misfire) {
        outcome = "criticalFailure"; // a misfire from an attack retroactively makes it a critical failure
        texts.push(misfire.text);
      }
    } else {
      notes.push(`${now.item.name}: the ${weapon.name} is a crossbow, not a firearm, so it does not misfire.`);
    }
  }
  return {
    performed: true,
    attacks: 1,
    strikeRecords: [{ slug: candidate.weaponSlug, targetId: target.id, outcome }],
    results: [{ targetId: target.id, text: texts.join("; "), tone: core.HIT_TONES.has(outcome) ? "success" : "failure" }],
    gmNote: notes.join("\n"),
  };
}

/**
 * The executor `executeGunslingerFeat` hands a `smokeCurtain` or `alchemicalShot` pick to. `ctx` is `{ target, feet, noop }`
 * (the target combatant, its distance in feet and the "nothing happened" result); `core` the collaborators from
 * dungeon-combat.mjs: `{ rollAndApplyStrikeAtVariant, applyMisfire, getAgentTurnState, createZone, resolveImmuneUntil,
 * HIT_TONES, REACH_EPSILON }`. Everything is re-read now; a pick that no longer holds returns `noop` and spends nothing.
 */
export async function executeShotFeat(combat, combatant, candidate, now, ctx, core) {
  const kind = now.feat.kind;
  if (!SHOT_FEAT_KINDS.has(kind)) return ctx.noop;
  const weapon = shotFeatWeapons(kind, combatant.actor).find((w) => w.id === candidate.weaponId);
  if (!weapon) return ctx.noop;
  const range = maxRangeFeet(weapon);
  if (range === null || ctx.feet > range + core.REACH_EPSILON) return ctx.noop;
  return kind === "smokeCurtain" ? smokeCurtain(combat, combatant, candidate, now, ctx, weapon, core) : alchemicalShot(combat, combatant, candidate, now, ctx, weapon, core);
}
