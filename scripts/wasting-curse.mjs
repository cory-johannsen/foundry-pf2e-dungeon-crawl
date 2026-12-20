/**
 * #2763: the Baykok's Devour Life and the wasting curse it leaves (pf2e 8.7.2, Bestiary 3). "The target must succeed at a Fortitude save
 * [DC 26] or be afflicted with the baykok's wasting curse. If the target fails and wasn't already affected by the wasting curse, the baykok gains
 * 20 temporary Hit Points that last for 1 hour." Wasting Curse: "If a target fails its save against Devour Life, it becomes Drained 1. Each time
 * the target gets a full night's rest, it must succeed at a Fortitude save (DC 26) or its drained value increases rather than decreasing. The
 * curse ends if the creature recovers from the drained condition, but if the creature would reach drained 5 from this effect, it dies."
 *
 * "It becomes Drained 1": Drained does not stack, so a creature already Drained 2 stays Drained 2 (only the rest saves raise it). The curse is a
 * module effect (`flags[MODULE_ID].wastingCurse = { sourceActorId, sourceTokenId, dc }`); curse-hooks.mjs rolls it on rest. The baykok's temporary
 * HP are the larger of the existing and 20 (temporary HP do not stack) and, when they were raised, an effect of 1 hour of world time
 * (`wastingTempHp = { amount, sourceActorId }`) whose deletion takes them away. Pure: every Foundry-touching step is injected.
 */
import { MODULE_ID, flaggedEffects, nameOf } from "./curse-common.mjs";

export const WASTING_FLAG = "wastingCurse";
export const WASTING_TEMP_FLAG = "wastingTempHp";
const TAG = `${MODULE_ID} | #2763:`;

/** The wasting-curse effect item source. `source`: { actorId, tokenId, name }. */
export function wastingCurseEffect({ source, dc }) {
  return {
    name: `Effect: Wasting Curse (${source?.name ?? "unknown source"})`,
    type: "effect",
    img: "icons/svg/skull.svg",
    system: {
      slug: "effect-wasting-curse",
      description: { value: `<p>${source?.name ?? "A baykok"}'s wasting curse: each time this creature gets a full night's rest it must succeed at a Fortitude save (DC ${dc}) or its drained value increases rather than decreasing. The curse ends if it recovers from the drained condition; if it would reach drained 5 from this effect, it dies.</p>` },
      duration: { value: -1, unit: "unlimited", sustained: false, expiry: null },
      rules: [],
    },
    flags: { [MODULE_ID]: { [WASTING_FLAG]: { sourceActorId: source?.actorId ?? null, sourceTokenId: source?.tokenId ?? null, dc } } },
  };
}

/** The baykok's temporary-HP effect: `seconds` of world time (3600 = 1 hour), recording the amount so its end can take them away. */
export function wastingTempHpEffect({ source, amount, seconds }) {
  return {
    name: `Effect: Devour Life temporary Hit Points (${source?.name ?? "unknown source"})`,
    type: "effect",
    img: "icons/svg/regen.svg",
    system: {
      slug: "effect-devour-life-temp-hp",
      description: { value: `<p>${amount} temporary Hit Points from Devour Life, which last for 1 hour.</p>` },
      duration: { value: Math.round(seconds / 3600), unit: "hours", sustained: false, expiry: null },
      rules: [],
    },
    flags: { [MODULE_ID]: { [WASTING_TEMP_FLAG]: { amount, sourceActorId: source?.actorId ?? null } } },
  };
}

/** The wasting-curse effects on `actor` (those of `source` only, when given). */
export function wastingCursesOn(actor, source = null) {
  return flaggedEffects(actor, WASTING_FLAG, source);
}

/**
 * `ctx`: { combatant, item, entry, target }. `deps`: rollSaveFor(target, dc) -> { outcome } | null; conditionValue(actor, slug); applyCondition(target, slug, value);
 * createEffect(actor, source); grantTempHp(amount) (to the user: the larger of the existing and `amount`). Returns `{ performed, text?, tone?, target?, gmNote? }`.
 * Never throws.
 */
export async function applyDevourLife(ctx, deps) {
  const { combatant, entry, target } = ctx;
  const victim = nameOf(target);
  const user = nameOf(combatant);
  const base = { target: { id: target?.id, name: victim } };
  let saved = null;
  try {
    saved = await deps.rollSaveFor(target, entry.dc);
  } catch (err) {
    console.error(`${TAG} Devour Life's save failed:`, err?.message ?? err);
  }
  if (!saved) return { performed: false };
  if (saved.outcome !== "failure" && saved.outcome !== "criticalFailure") return { performed: true, tone: "neutral", ...base, text: `${victim} resists ${user}'s Devour Life (Fortitude DC ${entry.dc}), unaffected` };

  const source = { actorId: combatant?.actor?.id ?? combatant?.actorId ?? null, tokenId: combatant?.tokenId ?? combatant?.token?.id ?? null, name: user };
  const alreadyCursed = wastingCursesOn(target.actor, source).length > 0;
  const parts = [];
  const notes = [];

  let drained = 0;
  try {
    drained = Number(deps.conditionValue(target.actor, "drained")) || 0;
  } catch {
    drained = 0;
  }
  if (drained < entry.drained) {
    try {
      await deps.applyCondition(target, "drained", entry.drained);
    } catch (err) {
      notes.push(`${victim}: could not apply Drained ${entry.drained} (${err?.message ?? err}); add it by hand.`);
    }
    try {
      drained = Number(deps.conditionValue(target.actor, "drained")) || 0;
    } catch {
      drained = 0;
    }
    if (drained >= entry.drained) parts.push(`${victim} becomes Drained ${drained}`);
  } else {
    parts.push(`${victim} is already Drained ${drained}`);
  }

  if (drained < 1) {
    notes.push(`${victim} did not take Drained ${entry.drained} (immune or negated): the wasting curse would end at once, so it was not applied.`);
  } else if (alreadyCursed) {
    parts.push("still under the wasting curse");
  } else {
    try {
      await deps.createEffect(target.actor, wastingCurseEffect({ source, dc: entry.wasting.dc }));
      parts.push(`${victim} is afflicted with the wasting curse`);
    } catch (err) {
      notes.push(`${victim}: the wasting curse effect could not be added (${err?.message ?? err}); roll Fortitude DC ${entry.wasting.dc} for it at each full night's rest by hand.`);
    }
  }

  if (!alreadyCursed) {
    const { amount, seconds } = entry.userTempHp;
    const current = Number(combatant?.actor?.system?.attributes?.hp?.temp) || 0;
    if (current >= amount) {
      parts.push(`${user} already has ${current} temporary HP`);
    } else {
      try {
        await deps.grantTempHp(amount);
        await deps.createEffect(combatant.actor, wastingTempHpEffect({ source, amount, seconds }));
        parts.push(`${user} gains ${amount} temporary HP for 1 hour`);
      } catch (err) {
        notes.push(`${user}: the ${amount} temporary HP (1 hour) could not be fully applied (${err?.message ?? err}); apply them by hand.`);
      }
    }
  }
  return { performed: true, tone: "success", ...base, text: parts.join("; "), gmNote: notes.length ? notes.join(" ") : undefined };
}
