/**
 * #1021: the AI-cast spell interception point. Called by the module's own
 * spell executors (dungeon-combat.mjs) right after the cast is announced and
 * before any save is rolled, it offers the `spellCast` reactions -- Canceling
 * Rune, Retune, Reflect Spell (portal eater), Counterspell, Alter Dweomer --
 * and reports what they decided. The Foundry-facing machinery (the reaction
 * dispatcher, economy flags, geometry, the feedback save) is injected through
 * `deps` by dungeon-combat.mjs, so this file stays free of the
 * dungeon-combat import cycle and is testable without a live combat.
 *
 * Capture Spell and Reflect Spell (silver dragon) are NOT here: they answer
 * the reactor's own save and ride #960's `saveRolled` seam
 * (npc-reactions-spells.mjs `runSpellSaveReaction`).
 */

import { anySegmentSees } from "./troop-reach.mjs"; // #4534
import { reactionItemsFor, reactionGmNoteHtml } from "./npc-reactions.mjs";
import { counteractRank, rollCounteract } from "./counteract.mjs";
import {
  spellReactionConfig,
  spellTraitSlugs,
  castRank,
  findCounterspellSource,
  expendCounterspellSlot,
} from "./npc-reactions-spells.mjs";

const MODULE_ID = "pf2e-dungeon-crawl";
const esc = (s) => foundry.utils?.escapeHTML?.(String(s)) ?? String(s);

/** The result of an interception that did nothing. */
export const NO_INTERCEPTION = Object.freeze({
  cancelledFor: new Set(),
  cancelledCasting: false,
  redirects: [],
  preEffects: [],
});

/** The reactor's Performance modifier (Retune's counteract check), or null. */
function performanceModifier(actor) {
  const skill = actor?.skills?.performance ?? actor?.system?.skills?.performance;
  const mod = skill?.check?.mod ?? skill?.mod;
  return typeof mod === "number" ? mod : null;
}

/** A spellcaster's counteract modifier: the entry's spell attack modifier. */
function spellAttackModifier(entry) {
  const mod = entry?.statistic?.check?.mod ?? entry?.statistic?.mod;
  return typeof mod === "number" ? mod : null;
}

/**
 * The `spellCast` options for one casting. `ctx.spell` is the cast spell,
 * `targets` the combatants it affects. A reactor must be agent-controlled,
 * standing, on the other side from the caster and have its reaction free.
 * Canceling Rune / Retune / Reflect Spell / Alter Dweomer answer a spell that
 * TARGETS the reactor; Counterspell answers any casting the reactor can see
 * that matches a spell it has a slot for.
 */
export function collectSpellCastReactionOptions(combat, caster, ctx, targets, deps) {
  const options = [];
  const targetIds = new Set(targets.map((t) => t.id));
  const traits = spellTraitSlugs(ctx.spell);
  const everyone = new Map();
  for (const t of targets) everyone.set(t.id, t);
  for (const c of Array.from(combat?.combatants ?? [])) if (!everyone.has(c.id)) everyone.set(c.id, c);
  for (const reactor of everyone.values()) {
    try {
      if (reactor.id === caster.id || reactor.isDefeated || !reactor.token || !reactor.actor) continue;
      if (reactor.actor.type === "character" || !reactor.getFlag?.(MODULE_ID, "agentControlled")) continue;
      if (deps.getReactionUsed(combat, reactor.id, combat.round)) continue;
      if (deps.sameSideAs(combat, reactor, caster)) continue;
      const isTarget = targetIds.has(reactor.id);
      for (const { def, item } of reactionItemsFor(reactor.actor)) {
        if (!def.triggers.includes("spellCast")) continue;
        const cfg = spellReactionConfig(def.id, item);
        if (!cfg) continue;
        const frequency = item.system?.frequency;
        if (frequency && !(frequency.value > 0)) continue;
        const extra = {};
        switch (cfg.variant) {
          case "cancelRune":
            if (!isTarget || !ctx.requiresSave) continue;
            if (!deps.isAbilityRecharged(combat, reactor.id, deps.actionItemSlug(item))) continue;
            extra.modifier = cfg.modifier;
            extra.rank = cfg.rank;
            break;
          case "reflectTargeted":
            if (!isTarget) continue;
            extra.modifier = cfg.modifier;
            extra.rank = cfg.rank;
            break;
          case "retune": {
            if (!isTarget || !traits.includes("auditory")) continue;
            const modifier = performanceModifier(reactor.actor);
            if (modifier == null) continue; // numbers unknown: not offered
            extra.modifier = modifier;
            extra.rank = counteractRank({ level: reactor.actor.level ?? reactor.actor.system?.details?.level?.value ?? 0 });
            break;
          }
          case "counterspell": {
            if (!anySegmentSees(reactor, caster, (a, b) => deps.hasLineOfSight(combat, a, b))) continue;
            const source = findCounterspellSource(reactor.actor, ctx.spell);
            if (!source) continue; // not prepared / no slot: no partial effects
            const base = spellAttackModifier(source.entry);
            if (base == null) continue;
            extra.source = source;
            extra.modifier = base + (cfg.bonus ?? 0);
            extra.rank = source.rank;
            break;
          }
          case "alterDweomer":
            if (!isTarget || !ctx.tradition) continue;
            break;
          default:
            continue;
        }
        options.push({ reactor, def, ctx: { item, cfg, caster, spell: ctx.spell, dc: ctx.dc, tradition: ctx.tradition, ...extra } });
      }
    } catch (err) {
      console.warn(`${MODULE_ID} | #1021: skipping ${reactor?.name} as a spell reactor:`, err?.message ?? err);
    }
  }
  return options;
}

async function announce(reactor, def, caster, spell, result, gmNote = "") {
  await ChatMessage.create({
    content:
      game.i18n.format("PF2EDC.Dungeon.Combat.SpellReactionChat", {
        name: esc(reactor.name),
        reaction: esc(def.label),
        caster: esc(caster.name),
        spell: esc(spell?.name ?? "the spell"),
        result: esc(result),
      }) + reactionGmNoteHtml(gmNote),
  });
}

/** Alter Dweomer's pre-effect: arcane feedback damage to the caster (basic
 * Reflex save), primal temporary HP; divine/occult are announced only. */
export async function executeAlterDweomer(combat, { reactor, def, ctx }, deps) {
  const { cfg, caster, spell, tradition } = ctx;
  let result;
  let note = "";
  if (tradition === "arcane" && cfg.feedback) {
    const outcome = await deps.feedbackDamage(combat, reactor, caster, cfg.feedback);
    result = `magical feedback lashes ${caster.name} (${cfg.feedback.formula} force, basic Reflex DC ${cfg.feedback.dc}: ${outcome ?? "no save"})`;
  } else if (tradition === "primal" && cfg.tempHp) {
    const current = reactor.actor.system?.attributes?.hp?.temp ?? 0;
    if (cfg.tempHp > current) await reactor.actor.update({ "system.attributes.hp.temp": cfg.tempHp });
    result = `it gains ${cfg.tempHp} temporary Hit Points`;
  } else {
    result = `its ${tradition} effect begins`;
    note =
      tradition === "divine"
        ? "Alter Dweomer (divine): +1 status bonus to all skill checks for 1 minute; not modeled, apply by hand."
        : tradition === "occult"
          ? "Alter Dweomer (occult): becomes invisible until it uses a hostile action; not modeled, apply by hand."
          : `Alter Dweomer (${tradition}): effect not modeled, apply by hand.`;
  }
  await announce(reactor, def, caster, spell, result, note);
  return { tradition, preEffect: true };
}

/** Re-resolve guard shared by every executor. */
async function executeSpellCastReaction(combat, chosen, decision, state, deps, rng) {
  const { reactor, def, ctx } = chosen;
  const { cfg, caster, spell, dc } = ctx;
  if (state.cancelledCasting) return {}; // an earlier Counterspell already ended the casting
  const targetRank = castRank(spell);
  if (targetRank == null) return {};

  if (cfg.variant === "alterDweomer") {
    await deps.markReactionUsed(combat, reactor.id, combat.round);
    const done = await executeAlterDweomer(combat, chosen, deps);
    state.preEffects.push({ reactorId: reactor.id, ...done });
    return done;
  }

  if (cfg.variant === "counterspell") {
    // No partial effects: confirm the slot can be expended before anything else.
    const source = findCounterspellSource(reactor.actor, spell);
    if (!source) return {};
    try {
      await expendCounterspellSlot(source);
    } catch (err) {
      console.warn(`${MODULE_ID} | #1021: ${reactor.name} could not expend a slot for Counterspell:`, err?.message ?? err);
      return {};
    }
  }

  await deps.markReactionUsed(combat, reactor.id, combat.round);
  if (cfg.variant === "cancelRune") {
    try {
      await deps.setAbilityRecharge(combat, reactor.id, deps.actionItemSlug(ctx.item), cfg.rechargeFormula);
    } catch (err) {
      console.warn(`${MODULE_ID} | #1021: could not set Canceling Rune's recharge:`, err?.message ?? err);
    }
  }
  const frequency = ctx.item.system?.frequency;
  if (frequency && typeof frequency.value === "number") {
    await ctx.item.update({ "system.frequency.value": Math.max(0, frequency.value - 1) });
  }

  const roll = rollCounteract({ modifier: ctx.modifier, dc, counteractorRank: ctx.rank, targetRank, rng });
  const detail = `Counteract rank ${ctx.rank}: ${roll.total} vs DC ${dc} (${roll.degree}) against rank ${targetRank}.`;
  const gmNote = deps.decisionNote(decision, detail);

  if (!roll.counteracted) {
    await announce(reactor, def, caster, spell, "it fails to counteract the spell", gmNote);
    return { counteracted: false };
  }
  if (cfg.variant === "counterspell") {
    state.cancelledCasting = true;
    await announce(reactor, def, caster, spell, "the casting is countered!", gmNote);
    return { counteracted: true, cancelledCasting: true };
  }
  state.cancelledFor.add(reactor.id);
  if (cfg.variant === "retune" || cfg.variant === "reflectTargeted") {
    state.redirects.push({ reactorId: reactor.id });
    await announce(
      reactor,
      def,
      caster,
      spell,
      `the spell is turned back on ${caster.name}!`,
      deps.autoRedirect
        ? gmNote
        : `${gmNote} This cast path cannot re-run the spell: resolve its effect against ${caster.name} by hand.`.trim(),
    );
    return { counteracted: true, redirected: true };
  }
  await announce(reactor, def, caster, spell, "it is unaffected by the spell", gmNote);
  return { counteracted: true, cancelForReactor: true };
}

/**
 * Offers the `spellCast` reactions for one AI casting. `caster` and `targets`
 * are combatants; `ctx` is `{ spell, dc, tradition, requiresSave }`. Never
 * throws: a failure leaves the spell unintercepted. Returns
 * `{ cancelledFor: Set<combatantId>, cancelledCasting, redirects, preEffects }`:
 * a combatant in `cancelledFor` is unaffected (others are untouched);
 * `cancelledCasting` ends the casting for everyone; each redirect names a
 * reactor whose spell effect now falls on the caster instead.
 */
export async function interceptAiCastSpell(combat, caster, ctx, targets, deps, { rng } = {}) {
  const state = { cancelledFor: new Set(), cancelledCasting: false, redirects: [], preEffects: [] };
  try {
    if (!combat || !caster || !ctx?.spell || castRank(ctx.spell) == null || !Number.isFinite(Number(ctx.dc))) return state;
    let options = collectSpellCastReactionOptions(combat, caster, ctx, targets, deps);
    // #1391: a player cast's commit only runs the reactors its marker named.
    if (ctx.onlyReactors) options = options.filter((o) => ctx.onlyReactors.has(o.reactor.id));
    if (!options.length) return state;
    await deps.resolveReactions(combat, { trigger: "spellCast", mover: caster, options }, (chosen, decision) =>
      executeSpellCastReaction(combat, chosen, decision, state, deps, rng),
    );
  } catch (err) {
    console.error(`${MODULE_ID} | #1021: spell interception failed, the spell resolves normally:`, err?.message ?? err);
  }
  return state;
}

/**
 * The player-cast-spell path's decide-and-mark half, called by #963's
 * `preCreateChatMessage` hook (reaction-intercept.mjs `interceptSpellMessage`,
 * #1391). It only stamps the decision on a copy
 * of the message data (`flags.pf2e-dungeon-crawl.spellReaction`); the
 * cancel/redirect itself is committed asynchronously on the GM client.
 */
export function markSpellReactionForPlayerCast(message, decision) {
  return {
    ...message,
    flags: {
      ...message?.flags,
      [MODULE_ID]: { ...message?.flags?.[MODULE_ID], spellReaction: decision },
    },
  };
}
