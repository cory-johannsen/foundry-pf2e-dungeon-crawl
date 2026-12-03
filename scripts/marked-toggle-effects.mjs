/**
 * Declarative table of marked-target effects whose benefit hangs on a
 * `toggleable` RollOption (#1046). Pure module, no imports.
 *
 * Closed-world: an effect is only supported when its slug is in the table
 * AND its live rule elements still match the entry (toggleEntryMatchesRules),
 * so an upstream rules change disables the entry instead of mis-toggling.
 */

export const MARKED_TOGGLE_EFFECTS = Object.freeze({
  "effect-harsh-judgement": Object.freeze({
    markSlug: "harsh-judgement",
    option: "harsh-judgement:seek-condemned-foe",
    domain: "perception",
    action: "seek",
    scope: "perAction",
    penaltyNote: "-1 to every Seek (+2 vs the marked foe with the toggle)",
    beneficiary: "demoralize",
  }),
  "effect-nothing-personal": Object.freeze({
    markSlug: "nothing-personal",
    option: "nothing-personal-first-strike",
    domain: "strike-damage",
    action: "strike",
    scope: "firstPerRound",
    penaltyNote: null,
    beneficiary: "strike",
  }),
});

export function toggleEntryForEffect(effectSlug) {
  if (typeof effectSlug !== "string") return null;
  return Object.hasOwn(MARKED_TOGGLE_EFFECTS, effectSlug) ? MARKED_TOGGLE_EFFECTS[effectSlug] : null;
}

const isToggle = (r) => r?.key === "RollOption" && r.toggleable === true;

export function toggleEntryMatchesRules(entry, rules) {
  if (!entry || !Array.isArray(rules)) return false;
  const marks = rules.filter((r) => r?.key === "TokenMark");
  if (marks.length !== 1 || marks[0].slug !== entry.markSlug) return false;
  const toggles = rules.filter(isToggle);
  const own = toggles.filter((r) => r.option === entry.option);
  if (own.length === 0) return false;
  if (own.some((r) => r.domain !== undefined && r.domain !== entry.domain)) return false;
  return toggles.every((r) => r.option === entry.option);
}

export function classifyToggleableMarked(effectSlug, rules) {
  const entry = toggleEntryForEffect(effectSlug);
  const covered =
    Array.isArray(rules) && rules.some(isToggle) && !!entry && toggleEntryMatchesRules(entry, rules);
  return { covered, entry: covered ? entry : null };
}

/**
 * Offer gate: does a beneficiary action against `opponent` exist for this
 * toggle entry? Binding the mark alone leaves the effect's standing penalty
 * (Harsh Judgement's -1 to Seek), so the effect is only worth offering when
 * the toggle's benefit is reachable now. `demoralize`: PF2e Demoralize needs
 * 30 ft and a creature that can see/hear the actor, and the target not be
 * temporarily immune; `strike`: a ready Strike and a creature in sight.
 */
export function toggleBeneficiaryHolds(entry, opponent, { hasReadyStrike = false } = {}) {
  if (!entry || !opponent) return false;
  if (entry.beneficiary === "demoralize") {
    return opponent.distanceFeet <= 30 && opponent.hasLineOfSight !== false && opponent.demoralizeImmune !== true;
  }
  if (entry.beneficiary === "strike") {
    return hasReadyStrike === true && opponent.hasLineOfSight !== false;
  }
  return false;
}
