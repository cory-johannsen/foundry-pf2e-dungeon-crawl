/**
 * #1684: executing a reviewed drain ability (the table of npc-drain.mjs): Drink Blood, Drink Essence, Slurp Blood.
 * The offer (`drainCandidates` in dungeon-combat.mjs) has already read the target rule; this file runs the check,
 * the drain state machine (drainStep), the heal split and the kill. Every Foundry-touching step is injected
 * (`deps`), so the file imports only the pure drain module.
 */
import { withEndsWithCombat } from "./combat-scoped-effect.mjs"; // #2878
import { drainStep, drainHealAmount, splitHeal, drainCheckNeeded } from "./npc-drain.mjs";

const MODULE_ID = "pf2e-dungeon-crawl";
const nameOf = (c) => c?.name ?? c?.actor?.name ?? c?.id ?? "a creature";
const cap = (s) => s.charAt(0).toUpperCase() + s.slice(1);

/** The one-line summary the reasoning model sees for an offered drain. `grabbed`: whether the victim is Grabbed. */
export function describeDrainOffer(entry, targetName, { grabbed = false } = {}) {
  const heal = entry.heal.shape === "percentMax" ? `${entry.heal.percent}% of its maximum HP` : `${entry.heal.amount} HP`;
  const check = drainCheckNeeded(entry, grabbed) ? "an Athletics check against its Fortitude DC, then " : "";
  if (entry.kind === "damage") return `${check}${targetName} takes ${entry.damage.formula} ${entry.damage.type} damage and the user regains ${heal} (the excess as temporary HP)`;
  const conds = entry.conditions.map((c) => `${cap(c.slug)} ${c.start}`).join(" and ");
  const kill = entry.killAt ? `; a victim already at Drained ${entry.killAt - 1} dies` : "";
  return `${check}${targetName} becomes ${conds} and the user regains ${heal} (the excess as temporary HP); a victim already drained loses another point and the user is not healed${kill}`;
}

/**
 * `ctx`: { combatant, item, entry, target, grabbed, dc }. `deps`:
 *  rollCheck(dc) -> { degree } | null (Athletics against the victim's Fortitude DC);
 *  conditionValue(actor, slug) -> number; applyCondition(target, slug, value) -> true | false | "negated" (raises to value);
 *  kill(target); rollDamage(formula, type) -> roll; applyDamage(roll, target);
 *  heal(amount) -> { performed, healed }; grantTempHp(actor, amount);
 *  grantEffect(combatant, uuid) -> { performed, name?, already? } (#2847: the entry's `grantsEffect`, Vikandian's panache).
 * Returns `{ performed, text?, tone?, target?, healed?, died?, gmNote? }`; `performed: false` means nothing was spent.
 */
export async function applyDrain(ctx, deps) {
  const { combatant, item, entry, target, grabbed } = ctx;
  const victim = nameOf(target);
  const base = { target: { id: target.id, name: victim } };
  const notes = [];

  if (drainCheckNeeded(entry, grabbed)) {
    const rolled = await deps.rollCheck(ctx.dc);
    if (!rolled) return { performed: false };
    if (rolled.degree !== "success" && rolled.degree !== "criticalSuccess") {
      return { performed: true, tone: "failure", ...base, text: `fails to drain ${victim} (${item.name}: Athletics ${rolled.degree === "criticalFailure" ? "critical failure" : "failure"} against Fortitude DC ${ctx.dc})` };
    }
  }

  const parts = [];
  let died = false;
  let heals = true;
  let drained = true; // #2847: the drain took (a victim that resists, or a kill, grants nothing)

  if (entry.kind === "damage") {
    const roll = await deps.rollDamage(entry.damage.formula, entry.damage.type);
    await deps.applyDamage(roll, target); // dmg-reaction: dep supplied by the NPC ability executors
    parts.push(`${victim} takes ${entry.damage.formula} ${entry.damage.type} damage`);
  } else {
    const held = Object.fromEntries(entry.conditions.map((c) => [c.slug, deps.conditionValue(target.actor, c.slug)]));
    const step = drainStep(entry, held);
    if (step.kind === "kill") {
      try {
        await deps.kill(target);
        died = true;
        parts.push(`${victim} is drained to death`);
      } catch (err) {
        notes.push(`${victim}: ${item.name} drained it to death but the death could not be applied (${err?.message ?? err}); mark it dead by hand.`);
      }
      heals = false;
      drained = false;
    } else {
      const results = [];
      for (const [slug, value] of Object.entries(step.set)) {
        try {
          results.push([slug, value, await deps.applyCondition(target, slug, value)]);
        } catch (err) {
          results.push([slug, value, "error"]);
          notes.push(`${victim}: could not apply ${cap(slug)} ${value} (${err?.message ?? err}); add it by hand.`);
        }
      }
      const failed = results.some(([, , r]) => r === "error" || r === "negated" || (step.kind === "first" && r === false));
      if (failed) {
        heals = false;
        drained = false;
        if (!notes.length) notes.push(`${victim}: ${results.map(([s, v]) => `${cap(s)} ${v}`).join(" and ")} did not take effect; no healing was applied.`);
        parts.push(`${victim} resists the drain`);
      } else {
        const changed = results.filter(([, , r]) => r === true);
        parts.push(changed.length ? `${victim} becomes ${changed.map(([s, v]) => `${s} ${v}`).join(" and ")}` : `${victim} is already at the limit`);
      }
      heals = heals && step.heals;
    }
  }

  let healed = null;
  if (heals) {
    const actor = combatant.actor;
    const amount = drainHealAmount(entry, actor);
    const hp = actor?.system?.attributes?.hp ?? {};
    if (amount === null || !(typeof hp.value === "number" && typeof hp.max === "number")) {
      notes.push(`${nameOf(combatant)}: its maximum HP could not be read; apply ${item.name}'s healing (${entry.heal.shape === "percentMax" ? `${entry.heal.percent}% of maximum HP` : `${entry.heal.amount} HP`}) by hand.`);
    } else {
      const existing = Number.isFinite(hp.temp) ? hp.temp : 0;
      const split = splitHeal(hp.value, hp.max, amount, existing);
      healed = 0;
      if (split.heal > 0) {
        const result = await deps.heal(split.heal);
        if (result?.performed) healed = result.healed ?? split.heal;
        else notes.push(`${nameOf(combatant)}: could not apply ${item.name}'s healing; apply ${split.heal} HP by hand.`);
      }
      if (split.temp > existing) {
        await deps.grantTempHp(actor, split.temp);
        parts.push(`${split.temp} temporary HP`);
      }
      if (healed > 0) parts.push(`regains ${healed} HP`);
    }
  } else if (!died) {
    parts.push("no healing");
  }

  // #2847: the effect the drain grants on a success (Vikandian's panache), after the heal; also against an already-drained victim.
  if (entry.grantsEffect && drained) {
    try {
      const granted = await deps.grantEffect(combatant, entry.grantsEffect);
      const label = String(granted?.name ?? "the effect").replace(/^Effect:\s*/i, "").toLowerCase();
      if (granted?.performed) parts.push(granted.already ? `already has ${label}` : `gains ${label}`);
      else notes.push(`${nameOf(combatant)}: could not apply ${item.name}'s ${label}; add ${entry.grantsEffect} by hand.`);
    } catch (err) {
      notes.push(`${nameOf(combatant)}: could not apply ${item.name}'s effect (${err?.message ?? err}); add ${entry.grantsEffect} by hand.`);
    }
  }

  return {
    performed: true,
    tone: "success",
    ...base,
    ...(healed !== null ? { healed } : {}),
    ...(died ? { died: true } : {}),
    text: parts.join("; "),
    ...(notes.length ? { gmNote: notes.join("\n") } : {}),
  };
}

/**
 * #2847: gives `combatant` the pack effect `uuid` (a drain entry's `grantsEffect`: Vikandian's Effect: Panache), once:
 * `{ performed: true, name }`, `{ performed: true, name, already: true }` when the actor already carries an effect with
 * that slug, `{ performed: false }` when the effect cannot be resolved. The copy is tagged `agentSelfEffect` so the
 * combat-end sweep removes it like the module's other effects.
 */
export async function grantDrainEffect(combatant, uuid) {
  const effect = await globalThis.fromUuid?.(uuid);
  if (typeof effect?.toObject !== "function") return { performed: false };
  const actor = combatant?.actor;
  if (Array.from(actor?.itemTypes?.effect ?? []).some((e) => e?.slug === effect.slug)) return { performed: true, name: effect.name, already: true };
  const { _id, ...source } = effect.toObject();
  await actor.createEmbeddedDocuments("Item", [withEndsWithCombat({ ...source, flags: { ...(source.flags ?? {}), [MODULE_ID]: { ...(source.flags?.[MODULE_ID] ?? {}), agentSelfEffect: true } } })]);
  return { performed: true, name: effect.name };
}
