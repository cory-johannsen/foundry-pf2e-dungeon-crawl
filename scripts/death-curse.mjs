/**
 * #2763: the Unrisen family's Death Grip (pf2e 8.7.2: Unrisen DC 30, The Mistake DC 32, Unrisen Slithermaw DC 40; 1 action, curse and occult).
 * "The creature must succeed at a Fortitude save or become Doomed 1. While the curse lasts, the creature regains only half as many HP from effects
 * with both the healing and vitality traits [the Slithermaw: 'from vitality healing effects']; if it dies, any attempt to raise it from the dead
 * causes it to return as an unrisen. The curse ends automatically if the creature's doomed value is reduced to 0."
 *
 * The curse is a module effect (`flags[MODULE_ID].deathGrip = { sourceActorId, sourceTokenId, halves, dc }`): cursed-healing.mjs reads it to halve
 * a heal, curse-hooks.mjs deletes it when Doomed is removed and notes the unrisen raising at death. No save degree split: a failure and a critical
 * failure both apply it, a success and a critical success nothing (the text gives no other outcome). Doomed does not stack: a creature already
 * Doomed 2 stays Doomed 2 and is still cursed; a creature that cannot take Doomed is not cursed (the curse would end at once).
 * Pure: every Foundry-touching step is injected. No dungeon-combat import.
 */
import { MODULE_ID, flaggedEffects, nameOf } from "./curse-common.mjs";

export const DEATH_GRIP_FLAG = "deathGrip";
const TAG = `${MODULE_ID} | #2763:`;

/** The effect item source for the curse. `source`: { actorId, tokenId, name }. A world-time-unlimited effect: it ends with Doomed, never with the combat. */
export function deathGripEffect({ source, halves, dc }) {
  const what = halves.length === 2 ? "effects with both the healing and vitality traits" : "vitality healing effects";
  return {
    name: `Effect: Death Grip curse (${source?.name ?? "unknown source"})`,
    type: "effect",
    img: "icons/svg/skull.svg",
    system: {
      slug: "effect-death-grip-curse",
      description: { value: `<p>${source?.name ?? "An unrisen"}'s Death Grip curse: this creature regains only half as many HP from ${what}; if it dies, any attempt to raise it from the dead causes it to return as an unrisen. The curse ends automatically if its doomed value is reduced to 0.</p>` },
      duration: { value: -1, unit: "unlimited", sustained: false, expiry: null },
      rules: [],
    },
    flags: { [MODULE_ID]: { [DEATH_GRIP_FLAG]: { sourceActorId: source?.actorId ?? null, sourceTokenId: source?.tokenId ?? null, halves: [...halves], dc } } },
  };
}

/** The Death Grip curse effects on `actor` (those of `source` only, when given). */
export function deathGripCursesOn(actor, source = null) {
  return flaggedEffects(actor, DEATH_GRIP_FLAG, source);
}

/**
 * `ctx`: { combatant, item, entry, target }. `deps`: rollSaveFor(target, dc) -> { outcome } | null (nothing rolled: nothing is spent);
 * conditionValue(actor, slug) -> number; applyCondition(target, slug, value) -> true | false | "negated"; createEffect(actor, source).
 * Returns `{ performed, text?, tone?, target?, gmNote? }`. Never throws: a failing step is a GM note and the earlier steps stand.
 */
export async function applyDeathGripCurse(ctx, deps) {
  const { combatant, entry, target } = ctx;
  const victim = nameOf(target);
  const base = { target: { id: target?.id, name: victim } };
  let saved = null;
  try {
    saved = await deps.rollSaveFor(target, entry.dc);
  } catch (err) {
    console.error(`${TAG} Death Grip's save failed:`, err?.message ?? err);
  }
  if (!saved) return { performed: false };
  if (saved.outcome !== "failure" && saved.outcome !== "criticalFailure") return { performed: true, tone: "neutral", ...base, text: `${victim} resists the Death Grip (Fortitude DC ${entry.dc}), unaffected` };

  const parts = [];
  const notes = [];
  let doomed = 0;
  try {
    doomed = Number(deps.conditionValue(target.actor, "doomed")) || 0;
  } catch {
    doomed = 0;
  }
  if (doomed < entry.doomed) {
    try {
      await deps.applyCondition(target, "doomed", entry.doomed);
    } catch (err) {
      notes.push(`${victim}: could not apply Doomed ${entry.doomed} (${err?.message ?? err}); add it by hand.`);
    }
    try {
      doomed = Number(deps.conditionValue(target.actor, "doomed")) || 0;
    } catch {
      doomed = 0;
    }
    if (doomed >= entry.doomed) parts.push(`${victim} becomes Doomed ${doomed}`);
  } else {
    parts.push(`${victim} is already Doomed ${doomed}`);
  }
  if (doomed < 1) {
    notes.push(`${victim} did not take Doomed ${entry.doomed} (immune or negated): the curse would end at once, so it was not applied.`);
    return { performed: true, tone: "neutral", ...base, text: `${victim} resists the Death Grip`, gmNote: notes.join(" ") };
  }

  const source = { actorId: combatant?.actor?.id ?? combatant?.actorId ?? null, tokenId: combatant?.tokenId ?? combatant?.token?.id ?? null, name: combatant?.name ?? combatant?.actor?.name ?? null };
  if (deathGripCursesOn(target.actor, source).length) {
    parts.push("already under this curse");
  } else {
    try {
      await deps.createEffect(target.actor, deathGripEffect({ source, halves: entry.halves, dc: entry.dc }));
      parts.push(`cursed: regains only half as many HP from ${entry.halves.length === 2 ? "healing vitality effects" : "vitality healing effects"}`);
    } catch (err) {
      notes.push(`${victim}: the Death Grip curse effect could not be added (${err?.message ?? err}); halve its healing by hand until Doomed ends.`);
    }
  }
  notes.push(`If ${victim} dies under the Death Grip curse, any attempt to raise it from the dead returns it as an unrisen (not modeled).`);
  return { performed: true, tone: "success", ...base, text: parts.join("; "), gmNote: notes.join(" ") };
}
