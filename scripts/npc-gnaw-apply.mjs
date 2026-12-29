/**
 * #2730: runs a reviewed Gnaw (npc-gnaw.mjs): the piercing part, then the cold part, each as its own roll and its own damage application so the
 * cold part's dealt damage (after immunity and resistance) is known; Clumsy 1 until healed (until-healed.mjs, the #2367 effect) only when that
 * cold part dealt more than 0. Every Foundry step is injected. No Foundry and no combat imports.
 */

const nameOf = (c) => c?.name ?? c?.actor?.name ?? c?.id ?? "a creature";
const cap = (s) => s.charAt(0).toUpperCase() + s.slice(1);

/**
 * `ctx`: { combatant, item, entry, target }. `deps`: rollDamage(formula, type) -> roll; applyDamage(roll, target, { multiplier }) -> { dealt };
 * applyUntilHealed(target, value, conditionSlug) -> "applied" | "present" | "failed".
 * Returns `{ performed, text, tone, target, gmNote? }`. Never throws: a failing step is a GM note and the earlier steps stand.
 */
export async function applyGnaw(ctx, deps) {
  const { combatant, item, entry, target } = ctx;
  const victim = nameOf(target);
  const user = nameOf(combatant);
  const base = { target: { id: target?.id, name: victim } };
  const notes = [];
  const parts = [];
  let landed = false;
  let coldDealt = null;
  try {
    const rule = entry.untilHealed;
    for (const part of entry.damage) {
      let dealt = null;
      try {
        const roll = await deps.rollDamage(part.formula, part.type);
        const res = await deps.applyDamage(roll, target, { multiplier: 1 }); // dmg-reaction: dep supplied by the NPC ability executors
        dealt = Number.isFinite(res?.dealt) ? res.dealt : null;
        parts.push(`${victim} takes ${part.formula} ${part.type} damage`);
        if (dealt > 0) landed = true;
      } catch (err) {
        notes.push(`${victim}: ${item?.name ?? "Gnaw"}'s ${part.type} damage could not be applied (${err?.message ?? err}); apply ${part.formula} ${part.type} damage by hand${part.type === rule.whenDamageType ? `, then ${cap(rule.conditionSlug)} ${rule.value} until healed if it dealt any` : ""}.`);
      }
      if (part.type === rule.whenDamageType) coldDealt = dealt;
    }

    const label = `${cap(rule.conditionSlug)} ${rule.value} until healed`;
    const hadColdStep = !notes.some((n) => n.includes(`${rule.whenDamageType} damage could not be applied`));
    if (hadColdStep && coldDealt === null) {
      notes.push(`${victim}: the ${rule.whenDamageType} damage ${item?.name ?? "Gnaw"} dealt could not be read; if it was above 0, make ${victim} ${label} by hand (remove it when ${victim} receives any healing).`);
    } else if (hadColdStep && coldDealt > 0) {
      let result = "failed";
      try {
        result = await deps.applyUntilHealed(target, rule.value, rule.conditionSlug);
      } catch (err) {
        console.error("#2730: applying Clumsy until healed threw:", err?.message ?? err);
      }
      if (result === "applied") { landed = true; parts.push(`${victim} is ${label}`); }
      else if (result === "present") parts.push(`${victim} is already ${cap(rule.conditionSlug)} from ${user} (not raised)`);
      else notes.push(`${victim}: ${label} could not be applied; add it by hand (remove it when ${victim} receives any healing).`);
    } else if (hadColdStep) {
      parts.push(`${victim} takes no ${rule.whenDamageType} damage, so no ${cap(rule.conditionSlug)}`);
    }
  } catch (err) {
    notes.push(`${victim}: ${item?.name ?? "Gnaw"} could not be completed (${err?.message ?? err}); apply it by hand.`);
  }
  return { performed: true, tone: landed ? "success" : "failure", ...base, text: parts.join("; "), ...(notes.length ? { gmNote: notes.join("\n") } : {}) };
}
