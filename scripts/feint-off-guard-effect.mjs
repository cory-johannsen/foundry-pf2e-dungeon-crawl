// #1860: Feint's Off-Guard as the rules text gives it -- off-guard only against
// the Feinting creature's MELEE attacks, for a limited time -- as a timed effect
// item on the bearer. Pure: no Foundry globals; the actors are passed in.
//
// Feint (pf2e 8.7.2 actions/skill/feint.json): a critical success is off-guard
// "against melee attacks that you attempt against it until the end of your next
// turn"; a success "against the next melee attack that you attempt against it
// before the end of your current turn"; a critical failure: "You are off-guard
// against melee attacks the target attempts against you until the end of your
// next turn."
//
// Verified predicate (gate, pf2e 8.7.2 pf2e.mjs, read 2026-12-12):
//   ["origin:signature:{item|origin.signature}", "item:melee"]
// - `origin:signature:...`: when an attack is rolled against the bearer, the
//   bearer's contextual clone receives the attacker's self roll options
//   re-prefixed `origin:` (getSelfRollOptions("origin"), the attack context's
//   actor-clone builder), and every actor carries `self:signature:<sig>` in
//   its rollOptions (prepareBaseData). `{item|origin.signature}` resolves on
//   the effect item: `origin` is the actor at `system.context.origin.actor`
//   (EffectPF2e#origin), `.signature` its signature. The pack uses the same
//   shape in effect-air-of-authority (`origin:signature:{item|origin.signature}`)
//   and, for the opposite role, spell-effect-touch-of-the-void
//   (`self:signature:...` on selector "ac") and effect-goading-feint
//   (`target:signature:...`).
// - `item:melee`: the attack's item roll options (the context's rollOptions
//   plus item.getRollOptions("item")) hold `item:melee` for a melee weapon
//   (WeaponPF2e#getRollOptions, `melee: this.isMelee`) and an NPC melee attack
//   (MeleePF2e#getRollOptions); a melee-attack spell adds `item:melee` too
//   (SpellPF2e). The AC is the defender's, so the clone sees those options.
import { withModuleEndsWithCombat } from "./combat-scoped-effect.mjs"; // #2905

export const MODULE_ID = "pf2e-dungeon-crawl";

export const FEINT_OFF_GUARD_PREDICATE = Object.freeze(["origin:signature:{item|origin.signature}", "item:melee"]);

// #1877: Pistol Twirl widens the same effect to "melee and ranged attacks". A ranged weapon Strike carries
// `item:ranged` (gate: WeaponPF2e#getRollOptions("item") on a Flintlock Pistol returns
// ["item:range-increment:40", "item:ranged"], read on the live Foundry 14.371 / pf2e 8.7.2 world), so the
// widened predicate keeps the origin clause and accepts either option. Opt-in per spec (`attacks: "any"`);
// every other Feint keeps FEINT_OFF_GUARD_PREDICATE.
export const FEINT_OFF_GUARD_ANY_PREDICATE = Object.freeze(["origin:signature:{item|origin.signature}", Object.freeze({ or: Object.freeze(["item:melee", "item:ranged"]) })]);

/** The success `until` values: they end with the Feinter's next qualifying attack or the end of the turn. */
const SUCCESS_UNTIL = new Set(["nextMeleeOrTurnEnd", "nextAttackOrTurnEnd"]);

/** The spec for an outcome from a skillCheck's `offGuardAgainst`, or null. */
export function feintOffGuardSpec(offGuardAgainst, outcome) {
  return offGuardAgainst?.[outcome] ?? null;
}

/**
 * The effect item source. `originActor` is the Feinting creature and
 * `targetActor` the Feint's target; `spec.on` names the bearer ("target" or
 * "actor" = the Feinting creature). The effect's origin is the creature whose
 * melee attacks benefit: the Feinter for "target", the target for "actor".
 */
export function buildFeintOffGuardEffect({ spec, originActor, targetActor, sourceName, level } = {}) {
  const bearerIsTarget = spec.on === "target";
  const benefits = bearerIsTarget ? originActor : targetActor;
  const bearer = bearerIsTarget ? targetActor : originActor;
  const lv = Number.isFinite(level) ? Math.max(0, Math.floor(level)) : 0;
  const value = SUCCESS_UNTIL.has(spec.until) ? 0 : 1;
  const any = spec.attacks === "any";
  const predicate = any ? [FEINT_OFF_GUARD_ANY_PREDICATE[0], { or: [...FEINT_OFF_GUARD_ANY_PREDICATE[1].or] }] : [...FEINT_OFF_GUARD_PREDICATE];
  return withModuleEndsWithCombat({ // #2905: until the end of the next turn / this turn (rounds, turn-end)
    name: "Effect: Feint (off-guard)",
    type: "effect",
    img: "icons/svg/aura.svg",
    system: {
      slug: "effect-feint-off-guard",
      description: { value: `<p>Off-guard (-2 circumstance to AC) against ${bearerIsTarget ? "the Feinting creature's" : "the Feint target's"} ${any ? "melee and ranged attacks" : "melee attacks"} (${sourceName ?? "Feint"}).</p>` },
      duration: { value, unit: "rounds", expiry: "turn-end", sustained: false },
      level: { value: lv },
      rules: [{ key: "FlatModifier", selector: "ac", type: "circumstance", value: -2, slug: "feint-off-guard", predicate }],
      tokenIcon: { show: true },
      traits: { value: [] },
      context: {
        origin: { actor: benefits?.uuid ?? null, token: null, item: null, spellcasting: null, rollOptions: [] },
        target: { actor: bearer?.uuid ?? null, token: null },
        roll: null,
      },
    },
    flags: { [MODULE_ID]: { feintOffGuard: true, until: spec.until, originActorUuid: benefits?.uuid ?? null, ...(any ? { attacks: "any" } : {}) } },
  });
}

const TEXT = {
  criticalSuccess: "off-guard against your melee attacks until the end of your next turn",
  success: "off-guard against your next melee attack this turn",
  criticalFailure: "the feint backfires: you are off-guard against its melee attacks until the end of your next turn",
};
// #1877: the same outcomes for a Feint that widens Off-Guard to ranged attacks too.
const TEXT_ANY = {
  criticalSuccess: "off-guard against your melee and ranged attacks until the end of your next turn",
  success: "off-guard against your next melee or ranged attack this turn",
  criticalFailure: "the feint backfires: you are off-guard against its melee and ranged attacks until the end of your next turn",
};

/**
 * Create the effect for an outcome. Returns `{ text }` ("" for no effect,
 * "immune", "could not apply (...)"); never throws.
 */
export async function applyFeintOffGuard({ offGuardAgainst, outcome, actor, target, sourceName } = {}) {
  const spec = feintOffGuardSpec(offGuardAgainst, outcome);
  if (!spec) return { text: "" };
  const bearer = spec.on === "target" ? target : actor;
  try {
    if (bearer?.isImmuneTo?.("off-guard") === true) return { text: "immune" };
    const source = buildFeintOffGuardEffect({ spec, originActor: actor, targetActor: target, sourceName, level: actor?.level });
    await bearer.createEmbeddedDocuments("Item", [source]);
    return { text: (spec.attacks === "any" ? TEXT_ANY : TEXT)[outcome] };
  } catch (err) {
    return { text: `could not apply Off-Guard (${err?.message ?? err})` };
  }
}

/**
 * The Feinter's Strike is "the next melee attack" (#1877: or, for Pistol Twirl, the next ranged one): delete
 * the success effect (`until: nextMeleeOrTurnEnd` or `nextAttackOrTurnEnd`) this creature put on `bearer`. Never throws.
 */
export async function endFeintOffGuard(bearer, originActor) {
  try {
    if (!bearer || !originActor) return;
    const ids = [...(bearer.items ?? [])]
      .filter((i) => i?.flags?.[MODULE_ID]?.feintOffGuard === true && SUCCESS_UNTIL.has(i.flags[MODULE_ID].until) && i.flags[MODULE_ID].originActorUuid === originActor.uuid)
      .map((i) => i.id);
    if (ids.length) await bearer.deleteEmbeddedDocuments("Item", ids);
  } catch (err) {
    console.warn(`${MODULE_ID} | #1860: could not end the Feint Off-Guard:`, err?.message ?? err);
  }
}
