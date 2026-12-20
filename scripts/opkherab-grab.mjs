/**
 * #2763: Opkherab's passive Death Grip (pf2e 8.7.2, Blood Lords; traits death and occult): "When Opkherab Grabs a living creature, including a Grab
 * to extend the effect on a grabbed creature, he gains 3 temporary Hit Points, and the creature must succeed at a Fortitude save [DC 17] or become
 * Drained 1. This increases the value of the creature's drained condition by 1, to a maximum of drained 4."
 *
 * Fired from the grab record: `recordGrab` (dungeon-strike-riders.mjs) notifies its observers on EVERY call, a re-grab included, so a re-grab triggers
 * it again (the larger of the temporary HP stands: they do not stack). The pin is data/npc-curse-passives.json (curse-passives.mjs): Opkherab
 * must carry the Death Grip text whose hash the entry pins. The ability's death trait is honoured: a creature immune to death effects takes no
 * Drained (Opkherab's own temporary HP are not an effect on the creature). A creature that is not living starts nothing.
 *
 * Pure: every Foundry-touching step is injected. Imports the observer registry only (no dungeon-combat import).
 */
import { onGrabRecorded } from "./dungeon-strike-riders.mjs";
import { cursePassiveFor, OPKHERAB_KIND } from "./curse-passives.mjs";
import { immuneToTraitEffects, nameOf, MODULE_ID } from "./curse-common.mjs";

/**
 * `deps`: table() -> entries; isLiving(actor); rollSaveFor(victim, dc, { combat, grabber }) -> { outcome } | null; conditionValue(actor, slug);
 * applyCondition(victim, slug, value, { combat, grabber }) -> true | false | "negated"; grantTempHp(actor, amount) (the larger of the existing and `amount`); post(html). Returns `{ performed, ... }`; never throws.
 */
export async function opkherabGrab(combat, grabber, victim, deps) {
  const none = { performed: false };
  try {
    const entry = opkherabEntry(grabber?.actor, deps.table?.() ?? []);
    if (!entry || !victim?.actor || victim.id === grabber?.id) return none;
    if (deps.isLiving?.(victim.actor) !== true) return none;
    const user = nameOf(grabber);
    const name = nameOf(victim);
    const parts = [];
    try {
      await deps.grantTempHp(grabber.actor, entry.tempHp);
      parts.push(`${user} gains ${entry.tempHp} temporary Hit Points`);
    } catch (err) {
      parts.push(`${user}'s ${entry.tempHp} temporary Hit Points could not be applied (${err?.message ?? err}): apply them by hand`);
    }
    if (immuneToTraitEffects(victim.actor, entry.traits)) {
      parts.push(`${name} is immune to death effects: no Drained`);
    } else {
      let saved = null;
      try {
        saved = await deps.rollSaveFor(victim, entry.dc, { combat, grabber });
      } catch (err) {
        console.error(`${MODULE_ID} | #2763: Opkherab's save failed:`, err?.message ?? err);
      }
      if (!saved) {
        parts.push(`${name}'s Fortitude DC ${entry.dc} save could not be rolled: roll it by hand (a failure makes it Drained, up to ${entry.drained.max})`);
      } else if (saved.outcome !== "failure" && saved.outcome !== "criticalFailure") {
        parts.push(`${name} resists (Fortitude DC ${entry.dc})`);
      } else {
        const current = Number(deps.conditionValue(victim.actor, "drained")) || 0;
        if (current >= entry.drained.max) {
          parts.push(`${name} fails the Fortitude DC ${entry.dc} save but is already Drained ${current}, the maximum`);
        } else {
          const value = Math.min(entry.drained.max, current + 1);
          try {
            await deps.applyCondition(victim, "drained", value, { combat, grabber });
          } catch (err) {
            console.error(`${MODULE_ID} | #2763: applying Opkherab's Drained failed:`, err?.message ?? err);
          }
          const after = Number(deps.conditionValue(victim.actor, "drained")) || 0;
          parts.push(after >= value ? `${name} fails the Fortitude DC ${entry.dc} save and becomes Drained ${after}` : `${name} fails the Fortitude DC ${entry.dc} save but Drained ${value} did not take effect (immune or negated)`);
        }
      }
    }
    await deps.post?.(`<p><strong>Death Grip</strong>: ${parts.join("; ")}.</p>`);
    return { performed: true, text: parts.join("; ") };
  } catch (err) {
    console.error(`${MODULE_ID} | #2763: Opkherab's Death Grip failed:`, err?.message ?? err);
    return none;
  }
}

function opkherabEntry(actor, table) {
  if (!actor) return null;
  for (const item of Array.from(actor.items ?? [])) {
    if (item?.name !== "Death Grip") continue;
    const entry = cursePassiveFor(item, table);
    if (entry?.kind === OPKHERAB_KIND) return entry;
  }
  return null;
}

/**
 * Registers the passive on the grab record (active GM client only, `deps.isActiveGm()`); returns the unsubscribe. `deps` as `opkherabGrab`'s, plus
 * `isActiveGm()`.
 */
export function registerOpkherabGrab(deps) {
  return onGrabRecorded(async (combat, grabber, target) => {
    if (deps.isActiveGm?.() !== true) return;
    await opkherabGrab(combat, grabber, target, deps);
  });
}
