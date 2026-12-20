/**
 * #3147: a feat the AI vocabulary hides because its linked effect asks for a choice (a ChoiceSet that
 * isn't on CHOICE_EFFECT_ALLOWLIST) was silent: that is how Arcane Cascade stayed hidden (#3134).
 * `noteHiddenForChoice` names it once per actor and feat in a console.debug line (no chat output).
 * Pure apart from the log; the once-memory is a module-level Set (a world reload resets it).
 */
import { CHOICE_EFFECT_ALLOWLIST } from "./feat-effect-choices.mjs";

const seenDefault = new Set();

/** "ChoiceSet: list of 3 options", "ChoiceSet: query", plus "; GrantItem" when the effect also grants an item. */
function reasonOf(rules) {
  const sets = rules.filter((r) => r?.key === "ChoiceSet");
  const parts = sets.map((r) => (Array.isArray(r.choices) ? `list of ${r.choices.length} options` : "query"));
  const reason = `ChoiceSet: ${parts.join(", ")}`;
  return rules.some((r) => r?.key === "GrantItem") ? `${reason}; GrantItem` : reason;
}

/**
 * Called where `isUnsafeSelfEffect` skips a self-effect feat. Logs (and returns true) only when the
 * effect's rules hold a ChoiceSet, the feat isn't allowlisted, and this actor and feat haven't been
 * logged yet. `duration` is accepted for the call site's symmetry and not read.
 * deps: { debug, seen } for tests.
 */
export function noteHiddenForChoice(actor, item, rules, duration, { debug = (m) => console.debug(m), seen = seenDefault } = {}) {
  if (!Array.isArray(rules) || !rules.some((r) => r?.key === "ChoiceSet")) return false;
  const slug = item?.slug ?? item?.name;
  if (!slug || CHOICE_EFFECT_ALLOWLIST[slug]) return false;
  const key = `${actor?.id ?? actor?.name ?? "?"}|${slug}`;
  if (seen.has(key)) return false;
  seen.add(key);
  debug(`#3147: ${actor?.name ?? "an actor"} has ${item?.name ?? slug} hidden from the AI: its effect asks for a choice (${reasonOf(rules)})`);
  return true;
}
