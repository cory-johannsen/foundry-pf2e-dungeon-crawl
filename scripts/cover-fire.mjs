// #1878: Gunslinger Cover Fire (pf2e 8.7.2 feats/class/gunslinger/level-1/cover-fire.json): "Make a firearm or crossbow
// Strike; the target must decide before you roll your attack whether it will duck out of the way. If the target
// ducks, it gains a +2 circumstance bonus to AC against your attack, or a +4 circumstance bonus to AC if it has
// cover. It also takes a -2 circumstance penalty to ranged attack rolls until the end of its next turn. If the
// target chooses not to duck, you gain a +1 circumstance bonus to your attack roll for that Strike."
//
// Pure builders: the duck decision's reaction row, and the three temporary effects. Nothing here touches Foundry.
import { withModuleEndsWithCombat } from "./combat-scoped-effect.mjs"; // #2905
export const MODULE_ID = "pf2e-dungeon-crawl";

/** The actor flag holding the round Cover Fire was last used ("Frequency once per round"). */
export const COVER_FIRE_ROUND_FLAG = "coverFireRound";

/** True when Cover Fire was already used this round. */
export function coverFireSpent(actor, round) {
  const used = actor?.getFlag?.(MODULE_ID, COVER_FIRE_ROUND_FLAG);
  return Number.isFinite(used) && Number.isFinite(round) && used === round;
}

/**
 * The duck decision as a reaction-decision row. It is NOT in REACTION_DEFS: the target owns no "Duck" item, so the
 * caller builds the option itself. `free` skips the one-reaction economy (a duck is not a reaction) and `decision`
 * makes an NPC target take the model branch even when it is the only option; every fallback path declines a
 * `decision` row (npc-reactions.mjs fallbackReaction), so a timeout, no answer or a service failure means no duck.
 */
export const COVER_FIRE_DUCK_DEF = Object.freeze({
  id: "cover-fire-duck",
  label: "Duck",
  kind: "coverFireDuck",
  priority: 5,
  policy: () => false,
  free: true,
  decision: true,
});

export function coverFireDuckOption({ gunslinger, target, hasCover = false } = {}) {
  const bonus = duckAcBonus(hasCover);
  const who = gunslinger?.name ?? "the Gunslinger";
  return {
    reactor: target,
    def: COVER_FIRE_DUCK_DEF,
    ctx: {
      hasCover: !!hasCover,
      acBonus: bonus,
      summary: `Duck: ${who}'s Cover Fire Strike at you: +${bonus} AC against it${hasCover ? " (you have cover)" : " (+4 with cover)"}, -2 to your ranged attack rolls until the end of your next turn; declining gives it +1 to hit`,
    },
  };
}

/** +4 with cover, else +2. Circumstance bonuses do not stack, so this is the whole duck bonus. */
export const duckAcBonus = (hasCover) => (hasCover ? 4 : 2);

/** The duck's AC bonus, as a temporary effect used for the one Strike and always deleted afterwards. */
export function duckAcEffectSource({ bonus } = {}) {
  return withModuleEndsWithCombat({ // #2905: deleted after the Strike; combat end is the safety net
    name: "Effect: Cover Fire (duck)",
    type: "effect",
    img: "icons/svg/shield.svg",
    system: {
      slug: "effect-cover-fire-duck",
      description: { value: `<p>Ducking Cover Fire: +${bonus} circumstance bonus to AC against this attack.</p>` },
      duration: { value: 0, unit: "rounds", expiry: "turn-end", sustained: false },
      rules: [{ key: "FlatModifier", selector: "ac", type: "circumstance", value: bonus, slug: "cover-fire-duck" }],
      tokenIcon: { show: true },
      traits: { value: [] },
    },
    flags: { [MODULE_ID]: { coverFire: true } },
  });
}

/**
 * The target's -2 to ranged attack rolls "until the end of its next turn". pf2e expires a `turn-end` effect once the
 * current combatant's initiative has dropped below `system.start.initiative` and the whole `duration` has elapsed
 * (pf2e 8.7.2 `calculateRemainingDuration`, read from the live world), so the start is the TARGET's initiative:
 * a target that acts later this round has its next turn this round (duration 0 rounds), one that already acted
 * has it next round (1 round). Without a finite initiative no start is written and pf2e uses its default.
 */
export function rangedPenaltyEffectSource({ targetInitiative = null, targetActsLaterThisRound = true, worldTime = 0 } = {}) {
  const start = Number.isFinite(targetInitiative) ? { value: worldTime, initiative: targetInitiative } : null;
  return withModuleEndsWithCombat({ // #2905
    name: "Effect: Cover Fire (ducked)",
    type: "effect",
    img: "icons/svg/downgrade.svg",
    system: {
      slug: "effect-cover-fire-ducked",
      description: { value: "<p>Ducked Cover Fire: -2 circumstance penalty to ranged attack rolls until the end of your next turn.</p>" },
      duration: { value: targetActsLaterThisRound ? 0 : 1, unit: "rounds", expiry: "turn-end", sustained: false },
      ...(start ? { start } : {}),
      rules: [{ key: "FlatModifier", selector: "attack-roll", type: "circumstance", value: -2, slug: "cover-fire-ranged-penalty", predicate: ["item:ranged"] }],
      tokenIcon: { show: true },
      traits: { value: [] },
    },
    flags: { [MODULE_ID]: { coverFire: true } },
  });
}

/** The Gunslinger's +1 circumstance bonus to the attack roll when the target does not duck (modifier data). */
export const gunslingerAttackBonus = () => ({ slug: "cover-fire", label: "Cover Fire", modifier: 1, type: "circumstance" });
