/**
 * #992: evaluation of the three Requirements predicates that read tracked
 * per-feature state rather than the actor's sheet (marked-target-
 * requirements.mjs parses them; the stateless ones -- handFree, wielding,
 * hasCondition ... -- stay in dungeon-combat.mjs's npcSelfRequirementHolds).
 * Pure: everything it reads arrives in `ctx` (built by agent-feature-
 * state.mjs's buildFeatureContext). Closed-world: no context, or any state
 * that was never recorded, is false -- nothing is guessed.
 *
 * #1389 adds `spellstrikeCharged` and `lastActionWasSpellstrike` (ctx
 * `spellstrikeCharged`, `lastSpellstrike: {hit, spellRank, fromSlot,
 * damageTypes} | null`).
 *
 * ctx: `{ lastAction, bonusDamageTypes(weaponSlug) -> string[],
 * courseOfActionActive, isSwornAgainst(opponent) -> boolean }`.
 */

export const STATEFUL_PREDICATE_TYPES = new Set([
  "previousActionWasStrike",
  "courseOfActionActive",
  "swornOathAgainst",
  "spellstrikeCharged",
  "lastActionWasSpellstrike",
  // #1390: firearm wielding, read from ctx.firearms (firearm-state.mjs's firearmFacts).
  "wieldingFirearm",
  "wieldingTwoHandedRanged",
  "wieldingFirearmOrCrossbowOneHand",
]);

// #1389: a Spellstrike includes a Strike (Player Core 2), so a "previous action was a Strike" gate sees it.
const STRIKE_ACTION_TYPES = new Set(["strike", "multiStrike", "npcStrike", "spellstrike"]);

/** The energy damage types Cascading Ray's Requirements list. */
const ENERGY_DAMAGE_TYPES = new Set(["acid", "cold", "electricity", "fire", "force", "sonic", "vitality", "void"]);

/** "Your last action was a successful Spellstrike[, and the spell you cast
 * dealt energy damage]": the last action's Spellstrike record. */
function lastSpellstrikeHolds(predicate, ctx) {
  const last = ctx?.lastSpellstrike;
  if (!last) return false;
  if (predicate.success && last.hit !== true) return false;
  if (predicate.energyDamage && !(last.damageTypes ?? []).some((t) => ENERGY_DAMAGE_TYPES.has(t))) return false;
  return true;
}

/** #1390: the wielded weapons' facts (`ctx.firearms.wielded`); [] when unknown. */
const wieldedFacts = (ctx) => (Array.isArray(ctx?.firearms?.wielded) ? ctx.firearms.wielded : []);

/** "You're wielding a [loaded] firearm [or crossbow]" / "a loaded crossbow":
 * `loaded` needs the weapon loaded; `crossbowToo` admits a crossbow; `crossbowOnly` admits only one. */
function wieldingFirearmHolds(predicate, ctx) {
  const groups = predicate.crossbowOnly ? ["crossbow"] : predicate.crossbowToo ? ["firearm", "crossbow"] : ["firearm"];
  return wieldedFacts(ctx).some((w) => w.rangedFirearm === true && groups.includes(w.group) && (!predicate.loaded || w.loaded === true));
}

const slugOf = (value) =>
  String(value ?? "")
    .toLowerCase()
    .replace(/['’]/g, "")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");

/**
 * "Your previous action was a Strike [with your <weapon>] [that dealt <type>
 * damage]": the turn's `lastAction` (agent-candidates.mjs recordLastAction,
 * fresh each turn) must be a Strike; a stated weapon must be the Strike's
 * own (by slug); a stated damage type needs the Strike to have hit and
 * dealt it -- the weapon's own damage types plus any damage the actor's
 * rules add to that weapon's `<slug>-damage` selector (the spectral
 * dagger's spirit damage lives there, not on the weapon). Both qualifiers
 * are required when both are stated. With an `opponent`, it must be the
 * creature that Strike targeted (Hungry Blade's mark goes on "the target of
 * the required Strike").
 */
function previousStrikeHolds(predicate, ctx, opponent) {
  const last = ctx?.lastAction;
  const strike = last?.strike;
  if (!strike || !STRIKE_ACTION_TYPES.has(last.type)) return false;
  if (predicate.weaponSlug && slugOf(strike.limb) !== predicate.weaponSlug) return false;
  if (predicate.damageType) {
    if (!strike.dealtDamage) return false;
    const types = new Set([...(strike.damageTypes ?? []), ...(ctx.bonusDamageTypes?.(predicate.weaponSlug) ?? [])]);
    if (!types.has(predicate.damageType)) return false;
  }
  if (opponent && strike.targetId !== opponent.id) return false;
  return true;
}

/** One stateful predicate. `opponent` (`{id, tokenUuid, actor}`) is the
 * candidate target for the per-target check; without it the predicate's
 * feat-level part is checked and a target-dependent clause (a sworn oath)
 * passes through to the per-target check. */
export function statefulPredicateHolds(predicate, ctx, opponent = null) {
  if (!ctx) return false;
  try {
    switch (predicate?.type) {
      case "previousActionWasStrike":
        return previousStrikeHolds(predicate, ctx, opponent);
      case "courseOfActionActive":
        return ctx.courseOfActionActive === true;
      case "swornOathAgainst":
        return opponent ? ctx.isSwornAgainst?.(opponent) === true : true;
      case "spellstrikeCharged":
        return ctx.spellstrikeCharged === true;
      case "lastActionWasSpellstrike":
        return lastSpellstrikeHolds(predicate, ctx);
      case "wieldingFirearm":
        return wieldingFirearmHolds(predicate, ctx);
      case "wieldingTwoHandedRanged":
        return wieldedFacts(ctx).some((w) => w.rangedFirearm === true && w.hands === 2);
      case "wieldingFirearmOrCrossbowOneHand":
        return wieldedFacts(ctx).some(
          (w) => w.rangedFirearm === true && w.hands === 1 && w.handsHeld === 1 && w.otherHandMeleeOrEmpty === true,
        );
      default:
        return false;
    }
  } catch {
    return false;
  }
}

/** Every requirement holds: stateful ones through `statefulPredicateHolds`,
 * the rest through `baseHolds` (npcSelfRequirementHolds). With an
 * `opponent` only the stateful, target-dependent check is made (the feat-
 * level stateless pass already ran once for the feat). */
export function featRequirementsHold(requirements, ctx, baseHolds, opponent = null) {
  return (requirements ?? []).every((p) => {
    if (STATEFUL_PREDICATE_TYPES.has(p.type)) return statefulPredicateHolds(p, ctx, opponent);
    return opponent ? true : baseHolds(p);
  });
}
