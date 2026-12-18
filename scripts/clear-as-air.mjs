/**
 * #2167: Clear as Air (kineticist level 6 impulse, pf2e 8.7.2, Rage of Elements). Pure rules, no Foundry globals:
 * "You become Invisible until the end of your next turn. You can Sustain the impulse. If you use a hostile action, the
 * impulse ends after that action is completed. ... Using it again within 10 minutes makes you Concealed instead of
 * invisible. Level (10th): the impulse doesn't end if you take a hostile action, but if you're invisible, you become
 * concealed instead of invisible until the start of your next turn. Level (16th): taking a hostile action has no effect."
 * The reviewed text is pinned by name and description hash; a reworded feat is not offered.
 */
import { descriptionHash } from "./npc-prose-table.mjs";
import { withEndsWithCombat } from "./combat-scoped-effect.mjs";

const MODULE_ID = "pf2e-dungeon-crawl";

export const CLEAR_AS_AIR_SLUG = "clear-as-air";
export const CLEAR_AS_AIR_HASH = "08e33095d4f6be";
/** "Using it again within 10 minutes": world-time seconds. */
export const REUSE_WINDOW_SECONDS = 600;
export const INVISIBLE_UUID = "Compendium.pf2e.conditionitems.Item.zJxUflt9np0q4yML";
export const CONCEALED_UUID = "Compendium.pf2e.conditionitems.Item.DmAIPqOBomZ7H95W";
export const CLEAR_AS_AIR_EFFECT_SLUG = "effect-clear-as-air";
export const CLEAR_AS_AIR_LAST_USE_FLAG = "clearAsAirLastUse";
const HEIGHTENED_10 = 10;
const HEIGHTENED_16 = 16;

/** True when `description` is exactly the reviewed pf2e 8.7.2 text (the hash is the pin). */
export function isReviewedClearAsAir(description) {
  if (typeof description !== "string" || !description) return false;
  return descriptionHash(description) === CLEAR_AS_AIR_HASH;
}

/** "invisible" on a first use or 600 s or more after the last; "concealed" inside the window (also for a last use in the future). */
export function conditionForUse({ lastUse, now }) {
  if (typeof lastUse !== "number" || !Number.isFinite(lastUse) || !Number.isFinite(now)) return "invisible";
  return now - lastUse < REUSE_WINDOW_SECONDS ? "concealed" : "invisible";
}

/** The hostile-action tier of the actor's level: "ends" (below 10), "weakens" (10 to 15), "none" (16 and up). */
export function tierOf(level) {
  if (typeof level !== "number" || !Number.isFinite(level)) return "ends";
  if (level >= HEIGHTENED_16) return "none";
  return level >= HEIGHTENED_10 ? "weakens" : "ends";
}

/** What a hostile action does to the effect now carrying `current` ("invisible" | "concealed"). */
export function onHostileAction({ level, current }) {
  const tier = tierOf(level);
  if (tier === "ends") return { action: "end" };
  if (tier === "weakens" && current === "invisible") return { action: "replaceConcealed" };
  return { action: "none" };
}

/** The effect item's creation data: an in-memory GrantItem of the condition, a round duration with `expiry`. */
export function clearAsAirEffectSource({ condition, expiry, level, now, name = "Clear as Air" }) {
  const uuid = condition === "concealed" ? CONCEALED_UUID : INVISIBLE_UUID;
  return withEndsWithCombat({
    type: "effect",
    name: `Effect: ${name}`,
    img: "icons/magic/air/wind-vortex-swirl-blue.webp",
    system: {
      slug: CLEAR_AS_AIR_EFFECT_SLUG,
      description: { value: `<p>${clearAsAirNote()}</p>` },
      duration: { value: 1, unit: "rounds", expiry, sustained: false },
      rules: [{ key: "GrantItem", uuid, inMemoryOnly: true }],
      tokenIcon: { show: true },
    },
    flags: { [MODULE_ID]: { agentSelfEffect: true, clearAsAir: { level, appliedWorldTime: now, condition } } },
  });
}

/** The aura clause, a card note only (the aura itself is not changed). */
export function clearAsAirNote() {
  return "If you activate your kinetic aura, the impulse conceals its elements; its special effects can still give away your location.";
}
