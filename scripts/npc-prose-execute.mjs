/**
 * #984: executes a prose-family npcSelf candidate. Lives in its own file so
 * dungeon-combat.mjs only wires it in; everything that file owns (the action
 * item lookup, the shared #915 expiry store, createTimedEffectFromRules) is
 * injected through `deps`.
 *
 * The item is re-read and re-matched to its table entry (it may have changed
 * since the vocabulary was built). Turning on runs the toggle mechanism, then
 * each step in order; a failing step is logged and reported but later steps
 * still run, except that a toggle that cannot be flipped, or a zone that
 * cannot be created, leaves the action unspent. Turning off reverses the
 * toggle the same way it was turned on and removes the ability's zones.
 */
import { matchProseEntry } from "./npc-prose-table.mjs";
import { effectIsLinked } from "./linked-effect.mjs";
import { toggleProseEntry } from "./npc-prose-toggle.mjs";
import { createZone, removeZonesOfSource, bestConeFacing } from "./prose-zones.mjs";
import { scheduleConditionRemoval } from "./condition-timers.mjs";
import { activeToggleList, getActiveToggle, hasEffectSlug, isProseToggleOn, proseRequirementHolds, setActiveToggleList } from "./npc-prose-abilities.mjs";
import { currentForm, enterForm, formEffectId, leaveForm, suspendRules } from "./form-state.mjs";
import { actorSpeedsOf, expandForms, formSpeedRules } from "./form-strikes.mjs";
import { deployAura, recallAura } from "./aura-source.mjs";
import { applyHazardBuff, hazardBuffSource } from "./hazard-buffs.mjs";
import { isOversizedFire } from "./fire-sources.mjs";
import { auraRadiusFeet } from "./npc-area-heal.mjs";
import { parseCounteractStats } from "./counteract.mjs";
import { creatureReachFeet, creatureSpellAttack, fireOutcomeFor, fireSideOf, fireTakenFromEnemy, npcCounteractRank, resolvableFire, rollRecorded } from "./npc-counteract-targets.mjs";
import { runConsumeItem } from "./arcane-consumption-item.mjs"; // #2334
import { runLightOfAvarice } from "./light-of-avarice-cast.mjs"; // #2353
import { controlMarker } from "./technology-control.mjs"; // #2340

const MODULE_ID = "pf2e-dungeon-crawl";

function tokenCenter(combatant, gridSize) {
  const t = combatant.token;
  const doc = t?.document ?? t;
  const w = (doc?.width ?? 1) * gridSize;
  const h = (doc?.height ?? 1) * gridSize;
  return { x: (doc?.x ?? 0) + w / 2, y: (doc?.y ?? 0) + h / 2, radiusPx: w / 2 };
}

const matchesRule = (rule, spec) => {
  if (rule?.key !== spec.key) return false;
  const selectors = Array.isArray(rule.selector) ? rule.selector : [rule.selector];
  if (!selectors.includes(spec.selector)) return false;
  return spec.slug === undefined || rule.slug === spec.slug;
};

/**
 * #1077: the effect-item data for an `assumeForm` step built on a base
 * effect: the cloned item's rules minus the stripped ones (Rushed
 * Transformation's Deception bonus), with the table's pre-selected
 * ChoiceSet picks baked in (so the system never opens a prompt). Pure.
 * Throws when a stripped rule is not found -- the base effect changed and
 * the entry needs re-review.
 */
export function buildFormEffectData(baseSource, step) {
  const rules = structuredClone(baseSource?.system?.rules ?? []);
  for (const spec of step.removeRules ?? []) {
    const at = rules.findIndex((r) => matchesRule(r, spec));
    if (at < 0) throw new Error(`base effect has no ${spec.key} rule for ${spec.selector}`);
    rules.splice(at, 1);
  }
  const rulesSelections = {};
  for (const rule of rules) {
    if (rule?.key !== "ChoiceSet") continue;
    const pick = step.selections?.[rule.flag ?? rule.rollOption];
    if (pick === undefined) continue;
    rule.selection = pick;
    if (rule.flag) rulesSelections[rule.flag] = pick;
  }
  const flags = Object.keys(rulesSelections).length ? { pf2e: { rulesSelections }, system: { rulesSelections: { ...rulesSelections } } } : {};
  return { rules, img: baseSource?.img ?? null, description: baseSource?.system?.description?.value ?? null, flags };
}

/** #1972: the token squares per side of a `CreatureSize` rule's size (ActorSizePF2e#tokenDimensions), or null. */
const SIZE_SQUARES = { lg: 2, large: 2, huge: 3, grg: 4, gargantuan: 4 };
function formTokenSquares(rules) {
  const rule = (Array.isArray(rules) ? rules : []).find((r) => r?.key === "CreatureSize");
  return SIZE_SQUARES[rule?.value] ?? null;
}

/** The public "scraps of conjured flesh" line (Rushed Transformation). Never throws. */
async function postScraps(actor, deps) {
  try {
    await deps.announce?.(`${actor?.name ?? "A creature"} leaves behind scraps of magically conjured flesh.`);
  } catch (err) {
    console.warn(`${MODULE_ID} | #1077: posting the scraps line failed:`, err?.message);
  }
}

/**
 * #1077: ends the actor's form (effect removed, record cleared) and, for a
 * form that leaves scraps, posts the line once -- whoever clears the record
 * posts it, so expiry, Dismiss, Revert and combat end never double up.
 * Returns the ended record or null.
 */
export async function endForm(actor, deps, { reason = null } = {}) {
  const record = await leaveForm(actor, { reason });
  if (record?.scraps) await postScraps(actor, deps);
  return record;
}

/** #1077: the `deleteItem` handler -- a deleted form effect (expiry or by hand) ends the form. */
export async function onFormEffectDeleted(item, deps) {
  const actor = item?.parent;
  if (item?.type !== "effect" || !actor?.getFlag) return;
  const record = actor.getFlag(MODULE_ID, "form");
  if (!record || formEffectId(record) !== item.id) return;
  await endForm(actor, deps, { reason: "effect-deleted" });
}

/**
 * #1931: the `createItem` handler -- a creature that falls Unconscious leaves a form recorded
 * `endsOnUnconscious` (Fold Form). Other conditions, and forms without the flag, are left alone.
 */
export async function onFormConditionCreated(item, deps) {
  const actor = item?.parent;
  if (item?.type !== "condition" || item?.slug !== "unconscious" || !actor?.getFlag) return;
  const record = actor.getFlag(MODULE_ID, "form");
  if (!record?.endsOnUnconscious) return;
  await endForm(actor, deps, { reason: "unconscious" });
}

/** #1077: combat end -- every combatant's form ends. Never throws. */
export async function endForms(combat, deps) {
  for (const combatant of Array.from(combat?.combatants ?? [])) {
    const actor = combatant?.actor;
    if (!actor?.getFlag?.(MODULE_ID, "form")) continue;
    try {
      await endForm(actor, deps, { reason: "combat-end" });
    } catch (err) {
      console.warn(`${MODULE_ID} | #1077: ending ${actor.name}'s form failed:`, err?.message);
    }
  }
}

/** The creature's own spell DC (an NPC's `attributes.spellDC`, else its first spellcasting statistic), or null. */
function creatureSpellDc(actor) {
  const direct = actor?.system?.attributes?.spellDC?.value;
  if (Number.isFinite(direct)) return direct;
  const entry = Array.from(actor?.spellcasting?.contents ?? actor?.spellcasting ?? [])[0];
  const dc = entry?.statistic?.dc?.value;
  return Number.isFinite(dc) ? dc : null;
}

/**
 * #1078: the counteract attempt against one magical fire (Drench). Modifier
 * and rank are the item's stated numbers when present; else the creature's
 * spell DC - 10 and half its level rounded up (the rules' counteract rank
 * for a non-spell effect). The target's DC and rank come from the fire
 * (`casterDc`, `spellRank`); a fire that doesn't carry them can't be rolled
 * and is reported for the GM. Returns { counteracted, detail, unresolved? }.
 */
export function counteractFireSource(combatant, item, source, rng = Math.random) {
  const stats = parseCounteractStats(item?.system?.description?.value);
  const actor = combatant?.actor;
  const spellDc = creatureSpellDc(actor);
  const modifier = stats.modifier ?? (spellDc != null ? spellDc - 10 : null);
  const rank = npcCounteractRank(actor, stats.rank);
  if (modifier == null || !Number.isFinite(source?.casterDc) || !Number.isFinite(source?.spellRank)) {
    return { counteracted: false, unresolved: true, detail: `counteract the magical ${source?.kind ?? "fire"} by hand (the fire's DC or rank is not recorded)` };
  }
  const result = rollRecorded({ modifier, dc: source.casterDc, counteractorRank: rank, targetRank: source.spellRank, rng });
  return { counteracted: result.counteracted, detail: `${source.kind}: counteract ${result.total} vs DC ${source.casterDc} (${result.degree})` };
}

/**
 * #1956: Inhale Light. The chosen source is re-read live (it must still be lit, within the far distance, and
 * reachable for the cost already paid); a non-magical flame is put out automatically with no rider, a magical
 * one is counteracted at the step's rank and modifier against its recorded DC, and only a successful
 * counteract grants the rider (the pack effect, lasting 1 + the counteracted effect's rank rounds).
 */
async function runCounteractLight(step, ctx) {
  const { combatant, item, deps, report, candidate } = ctx;
  const actor = combatant.actor;
  const near = deps.fireSourcesNear?.(combatant, step.farFeet) ?? [];
  const source = near.find((s) => s.id === candidate?.fireId && s.lit);
  if (!source) throw new Error("that light source is gone or out of range");
  const inReach = (deps.fireSourcesNear?.(combatant, creatureReachFeet(actor)) ?? []).some((s) => s.id === source.id);
  if (!inReach && (candidate?.cost ?? 0) < step.farCost) throw new Error("that light source is beyond reach and the action cost paid does not cover it");
  if (source.magical ? !resolvableFire(source) : isOversizedFire(source)) throw new Error("that light source cannot be resolved");
  const kind = source.kind ?? "light";
  if (!source.magical) {
    const result = await deps.extinguishFire(source);
    if (!result?.extinguished) throw new Error(result?.note ?? `could not put out the ${kind}`);
    report.applied.push(`extinguished the ${kind}`);
    report.text = `${item.name}: puts out the ${kind}`;
    return;
  }
  const roll = rollRecorded({ modifier: step.modifier, dc: source.casterDc, counteractorRank: npcCounteractRank(actor, step.rank), targetRank: source.spellRank, rng: deps.rng });
  const detail = `${kind}: counteract ${roll.total} vs DC ${source.casterDc} (${roll.degree})`;
  if (!roll.counteracted) {
    report.notes.push(detail);
    report.applied.push(`the ${kind} holds`);
    report.text = `${item.name}: the ${kind} holds`;
    return;
  }
  report.notes.push(detail);
  const result = await deps.extinguishFire(source);
  if (result?.extinguished) report.applied.push(`counteracted the ${kind}`);
  else report.notes.push(result?.note ?? `counteracted the ${kind} but could not remove it; remove it by hand`);
  report.text = `${item.name}: counteracts the ${kind}`;
  // The rider: a recast replaces the earlier one (matched by source uuid or the pack entry's name).
  const name = (await deps.linkedEffectName?.(step.riderEffect)) ?? null;
  for (const effect of Array.from(actor?.itemTypes?.effect ?? []).filter((e) => effectIsLinked(e, step.riderEffect, name))) await effect.delete?.();
  if (!(await deps.createLinkedEffect(combatant, item, step.riderEffect, { durationRounds: 1 + source.spellRank }))) throw new Error(`effect ${step.riderEffect} not created`);
  report.applied.push("inhaled its light");
}

/**
 * #1978: Manipulate Flames. The fire is re-read live (within the step's radius, lit, resolvable, not its own side's and
 * not already under this creature's control) and the outcome follows the live record: a fire an enemy owns is ended,
 * an unowned one is taken under control (a spell-in-play record, #2346, plus a GM note). The counteract rank and modifier are read from the item's own text, never defaulted: a
 * text without them aborts the action unspent. A failed counteract changes nothing and spends the action.
 */
async function runCounteractFire(step, ctx) {
  const { combat, combatant, item, deps, report, candidate } = ctx;
  const actor = combatant.actor;
  const source = (deps.fireSourcesNear?.(combatant, step.radiusFeet) ?? []).find((s) => s.id === candidate?.fireId);
  if (!source) throw new Error("that fire is gone or out of range");
  const controller = deps.fireControllerOf?.(combat, source) ?? null;
  const side = fireSideOf(combatant, deps.alliesOf?.(combat, combatant));
  const outcome = fireOutcomeFor(source, controller, side);
  if (!outcome) throw new Error("that fire cannot be counteracted");
  const stats = parseCounteractStats(item?.system?.description?.value);
  if (!Number.isFinite(stats.rank) || !Number.isFinite(stats.modifier)) throw new Error("the ability's text states no counteract rank and modifier");
  const kind = source.kind ?? "fire";
  const roll = rollRecorded({ modifier: stats.modifier, dc: source.casterDc, counteractorRank: stats.rank, targetRank: source.spellRank, rng: deps.rng });
  report.notes.push(`${kind}: counteract ${roll.total} vs DC ${source.casterDc} (${roll.degree})`);
  if (!roll.counteracted) {
    report.applied.push(`the ${kind} holds`);
    report.text = `${item.name}: the ${kind} holds`;
    return;
  }
  if (outcome === "end") {
    const result = await deps.extinguishFire(source);
    if (result?.extinguished) report.applied.push(`ended the ${kind}`);
    else report.notes.push(result?.note ?? `counteracted the ${kind} but could not remove it; remove it by hand`);
    report.text = `${item.name}: ends the ${kind}`;
    return;
  }
  report.text = `${item.name}: takes control of the ${kind}`;
  try {
    // #2346: through the spell-in-play record (the original caster loses control, it counts as sustained this round); the
    // older dependency stays for callers that only know the controller flag.
    if (deps.transferControl) await deps.transferControl(combat, source, combatant, { takenFromEnemy: fireTakenFromEnemy(source, controller, side) });
    else await deps.setFireController(combat.scene, source.id, { controllerTokenId: combatant.token?.id ?? null, controllerActorUuid: actor?.uuid ?? null, since: combat.round ?? null });
  } catch (err) {
    report.applied.push(`counteracted the ${kind}`);
    report.notes.push(`counteracted the ${kind} but could not record the control (${err?.message ?? err}); note it by hand`);
    return;
  }
  report.applied.push(`took control of the ${kind}`);
  try {
    await deps.whisperGm?.(`${combatant.name ?? actor?.name ?? "The creature"} now controls ${kind} (it counts as Sustaining the spell)`);
  } catch (err) {
    console.warn(`${MODULE_ID} | #1978: whispering the GM about the controlled ${kind} failed:`, err?.message);
  }
}

/** The creature's own healing roll, capped at its maximum Hit Points (the `heal` op, Drain Light, Arcane Consumption). */
async function healSelf(formula, { combatant, deps, report }) {
  const total = Number(await deps.rollTotal?.(formula));
  if (!Number.isFinite(total) || total <= 0) throw new Error(`the ${formula} healing roll failed`);
  const hp = combatant.actor?.system?.attributes?.hp;
  const room = Number.isFinite(hp?.max) && Number.isFinite(hp?.value) ? Math.max(0, hp.max - hp.value) : total;
  const amount = Math.min(total, room);
  if (amount > 0) await deps.healActor(combatant, amount);
  report.applied.push(`heals ${amount}`);
}

/**
 * #1956: Drain Light. The chosen source is re-read live (a lit, magical fire with a recorded DC and rank within
 * range); the shimmerthief's spell attack is the counteract check. A success removes the fire and heals
 * `step.heal`, a critical success `step.critHeal`; anything else only reports the roll (the action is spent).
 */
async function runDrainLight(step, ctx) {
  const { combatant, item, deps, report, candidate } = ctx;
  const actor = combatant.actor;
  const source = (deps.fireSourcesNear?.(combatant, step.rangeFeet) ?? []).find((s) => s.id === candidate?.fireId);
  if (!source || !resolvableFire(source)) throw new Error("that light source is gone, out of range or has no recorded DC and rank");
  const modifier = creatureSpellAttack(actor);
  if (modifier === null) throw new Error("the creature's spell attack modifier is unknown");
  const kind = source.kind ?? "light";
  const roll = rollRecorded({ modifier, dc: source.casterDc, counteractorRank: npcCounteractRank(actor), targetRank: source.spellRank, rng: deps.rng });
  report.notes.push(`${kind}: counteract ${roll.total} vs DC ${source.casterDc} (${roll.degree})`);
  if (!roll.counteracted) {
    report.applied.push(`the ${kind} holds`);
    report.text = `${item.name}: the ${kind} holds`;
    return;
  }
  const result = await deps.extinguishFire(source);
  if (result?.extinguished) report.applied.push(`drained the ${kind}`);
  else report.notes.push(result?.note ?? `counteracted the ${kind} but could not remove it; remove it by hand`);
  report.text = `${item.name}: drains the ${kind}`;
  await healSelf(roll.degree === "criticalSuccess" ? step.critHeal : step.heal, ctx);
}

/**
 * #1956: Arcane Consumption. The chosen effect is re-read live (still on the same adjacent creature, still recorded);
 * the counteract check rolls at the step's modifier against the recorded DC and rank. A success ends the effect and
 * heals `step.heal`; a failure only reports the roll (the action is spent).
 */
async function runConsumeMagic(step, ctx) {
  const { combat, combatant, item, deps, report, candidate } = ctx;
  if (candidate?.itemRefId) return await runConsumeItem(step, ctx, healSelf); // #2334: the unattended magic item half
  const row = (deps.adjacentRecordedEffects?.(combat, combatant) ?? []).find((r) => r.effect?.id === candidate?.effectId && r.holderCombatantId === candidate?.holderId);
  if (!row) throw new Error("that effect is gone, no longer adjacent or has no recorded DC and rank");
  const name = row.effect.name ?? "the effect";
  const roll = rollRecorded({ modifier: step.modifier, dc: row.dc, counteractorRank: npcCounteractRank(combatant.actor), targetRank: row.rank, rng: deps.rng });
  report.notes.push(`${name}: counteract ${roll.total} vs DC ${row.dc} (${roll.degree})`);
  if (!roll.counteracted) {
    report.applied.push(`${name} holds`);
    report.text = `${item.name}: ${name} holds`;
    await healSelf(step.heal, ctx); // #2334: RAW, the 2d8 is its own sentence: it heals on every outcome
    return;
  }
  const result = await deps.endRecordedEffect(row.effect);
  if (result?.removed) report.applied.push(`consumed ${name}`);
  else report.notes.push(result?.note ?? `counteracted ${name} but could not remove it; remove it by hand`);
  report.text = `${item.name}: consumes ${name}`;
  await healSelf(step.heal, ctx);
}

export { runStep as runProseStep };
async function runStep(step, ctx) {
  const { combat, combatant, item, entry, deps, report } = ctx;
  const actor = combatant.actor;
  switch (step.op) {
    case "deployAuraSource": {
      const point = ctx.candidate?.point;
      if (!point || !Number.isFinite(point.x) || !Number.isFinite(point.y)) throw new Error("no square chosen for the halo");
      if (!deps.haloSquareLegal?.(combat, combatant, point, step)) throw new Error("that square is out of range or has no line of effect");
      // #1593: the +1 status bonus of Inspiring Presence follows the halo: a zone of the dragon's own aura radius.
      const radiusFeet = step.effect ? auraRadiusFeet(actor, step.auraName) : null;
      const zone = step.effect && radiusFeet
        ? { radiusFeet, effect: { who: "notSource", ...step.effect }, sourceTokenId: combatant.token?.id ?? combatant.tokenId ?? null, name: item.name }
        : null;
      const deployed = await deployAura(actor, combat.scene, point, { zone });
      report.applied.push("halo tossed");
      if (step.effect && !deployed.zoneRegionId) report.notes.push("the halo's +1 status bonus is not applied (its zone could not be created); apply Effect: Inspiring Presence by hand");
      try {
        await deps.announce?.(`${actor.name ?? "A creature"} tosses their halo away; their aura now emanates from it.`);
      } catch (err) {
        console.warn(`${MODULE_ID} | #1078: announcing the halo failed:`, err?.message);
      }
      return;
    }
    case "recallAuraSource":
      if (await recallAura(actor, combat.scene)) report.applied.push("halo recalled");
      return;
    case "applyCondition": {
      // A toggle's own untilToggledOff conditions are applied by the toggle
      // mechanism (native roll option or the manual fallback).
      if (step.duration === "untilToggledOff") return;
      if (step.value != null) await actor.increaseCondition(step.slug, { value: step.value });
      else await actor.increaseCondition(step.slug);
      if (step.duration === "untilStartOfNextTurn" || step.duration === "untilEndOfNextTurn") {
        await scheduleConditionRemoval(combat, combatant, step.slug, { until: step.duration === "untilStartOfNextTurn" ? "startOfNextTurn" : "endOfNextTurn", source: item.name }, deps);
      } else if (typeof step.duration === "number") {
        await deps.record(combat, {
          targetId: combatant.id,
          conditionSlug: step.slug,
          expiry: { untilRoundTurn: { round: (combat.round ?? 0) + Math.ceil(step.duration / 6), turn: combat.turn ?? 0 } },
          expiresAtWorldTime: (globalThis.game?.time?.worldTime ?? 0) + step.duration,
          source: item.name,
        });
      }
      report.applied.push(step.value != null ? `${step.slug} ${step.value}` : step.slug);
      return;
    }
    case "removeCondition":
      await actor.decreaseCondition(step.slug, { forceRemove: true });
      report.applied.push(`no longer ${step.slug}`);
      return;
    case "applyEffect":
      await deps.createTimedEffectFromRules(combatant, item, combatant, step.rules, step.duration, { name: `${item.name} (effect)` });
      report.applied.push(`${item.name} effect`);
      return;
    case "createZone": {
      if (step.center !== "self") throw new Error("a chosen-point zone is not automated");
      const scene = combat.scene;
      const grid = scene?.grid ?? {};
      const center = tokenCenter(combatant, grid.size ?? 100);
      const sourceTokenId = combatant.token?.id ?? combatant.tokenId ?? null;
      // #1702: "once per source": the earlier zone (and its effect, below) goes first.
      if (step.replaceExisting) await removeZonesOfSource(scene, sourceTokenId, entry.key);
      const gridParams = { gridSize: grid.size ?? 100, gridDistance: grid.distance ?? 5, tokenRadiusPx: center.radiusPx };
      // #1702: a cone faces the compass direction that covers the most opponents.
      const facingRad = step.shape === "cone"
        ? bestConeFacing({ x: center.x, y: center.y }, deps.opponentPoints?.(combat, combatant) ?? [], step.distanceFeet, gridParams)
        : 0;
      const untilEndOfNextTurn = step.duration === "untilEndOfNextTurn";
      const { regionId } = await createZone(scene, {
        name: item.name,
        shape: step.shape,
        distanceFeet: step.distanceFeet,
        center: { x: center.x, y: center.y },
        tokenRadiusPx: gridParams.tokenRadiusPx,
        gridSize: gridParams.gridSize,
        gridDistance: gridParams.gridDistance,
        terrain: step.terrain,
        obscure: step.obscure,
        effect: step.effect,
        concealsWithin: step.concealsWithin,
        bleedLock: step.bleedLock,
        durationSeconds: step.duration === "untilToggledOff" || untilEndOfNextTurn ? null : step.duration,
        ...(untilEndOfNextTurn ? { expiresAtRoundTurn: deps.endOfNextTurn(combat, combatant.id) } : {}),
        facingRad,
        followsSource: step.followsSource,
        sourceTokenId,
        itemKey: entry.key,
      });
      report.regionIds.push(regionId);
      report.applied.push(step.obscure ? `ink cloud ${step.distanceFeet} ft zone` : !step.terrain ? `${step.distanceFeet} ft zone` : `${step.terrain.kind === "uneven" ? "uneven ground" : "terrain"} ${step.distanceFeet} ft zone`);
      return;
    }
    case "note":
      report.notes.push(step.text);
      return;
    case "heal":
      // #1931: the creature's own healing roll (Metabolize Mutagen), capped at its maximum Hit Points.
      await healSelf(step.formula, ctx);
      return;
    case "endEffect": {
      // #1931: removes the creature's own effect by slug; a no-op when it is not there.
      const ids = Array.from(actor?.items?.values?.() ?? []).filter((i) => i?.type === "effect" && i.slug === step.slug).map((i) => i.id);
      if (!ids.length) return;
      await actor.deleteEmbeddedDocuments("Item", ids);
      report.applied.push(`${step.slug} ends`);
      return;
    }
    case "assumeForm": {
      let formStep = step;
      if (Array.isArray(step.forms)) {
        // #1931: the candidate names which of the step's forms; one the creature cannot take is refused.
        const picked = expandForms(step, actor).find((f) => f.slug === ctx.candidate?.formSlug);
        if (!picked) throw new Error(`form ${ctx.candidate?.formSlug ?? "?"} is not available`);
        formStep = picked.step;
      }
      // #1931: Speed deltas read the creature's own Speeds, so a form it is already in goes first.
      if (formStep.speeds && currentForm(actor)) await endForm(actor, deps, { reason: "replaced" });
      let data = { rules: formStep.rules ?? [], img: null, description: null, flags: {} };
      if (formStep.base) {
        const source = await deps.loadFormBase(formStep.base);
        if (!source) throw new Error(`base effect ${formStep.base.name} unavailable`);
        data = buildFormEffectData(source, formStep);
      }
      if (formStep.speeds) data = { ...data, rules: [...data.rules, ...formSpeedRules(actorSpeedsOf(actor), formStep.speeds)] };
      const created = await deps.createTimedEffectFromRules(combatant, item, combatant, data.rules, step.durationSeconds ?? null, {
        name: formStep.name,
        img: data.img,
        description: data.description,
        flags: { ...data.flags, [MODULE_ID]: { agentSelfEffect: true, formEffect: true } },
      });
      if (!created?.uuid) throw new Error("the form effect was not created");
      const now = globalThis.game?.time?.worldTime ?? 0;
      // #1972: a form that shares squares grows the token (PF2e's CreatureSize rule changes only the prepared
      // size, never the token's width and height), so the footprint before it is kept to give back.
      const tokenDoc = combatant?.token?.document ?? combatant?.token ?? null;
      const grownTo = step.shareSpaces === true ? formTokenSquares(data.rules) : null;
      const previous = await enterForm(actor, {
        slug: formStep.slug,
        name: formStep.name,
        source: item.name,
        entryKey: entry.key,
        effectUuid: created.uuid,
        enteredAtWorldTime: now,
        expiresAtWorldTime: step.durationSeconds ? now + step.durationSeconds : null,
        dismissCost: step.dismissCost ?? null,
        scraps: step.scraps === true,
        restricts: step.restricts ?? [],
        ...(Array.isArray(step.forms) ? { formSlug: formStep.slug } : {}),
        ...(formStep.replacesStrikes !== undefined ? { replacesStrikes: formStep.replacesStrikes } : {}),
        ...(formStep.endsOnUnconscious === true ? { endsOnUnconscious: true } : {}),
        ...(step.onlyFly === true ? { onlyFly: true } : {}),
        ...(step.shareSpaces === true ? { shareSpaces: true } : {}),
        ...(step.giggles ? { giggles: { dc: step.giggles.dc } } : {}),
        ...(grownTo && tokenDoc ? { originalFootprint: { gw: Math.max(1, Math.round(tokenDoc.width ?? 1)), gh: Math.max(1, Math.round(tokenDoc.height ?? 1)) } } : {}),
      });
      if (grownTo && tokenDoc) {
        try {
          await tokenDoc.update?.({ width: grownTo, height: grownTo });
        } catch (err) {
          console.warn(`${MODULE_ID} | #1972: growing ${actor?.name}'s token for ${formStep.name} failed:`, err?.message ?? err);
        }
      }
      if (previous?.scraps) await postScraps(actor, deps);
      if (step.suspends?.includes("fast-healing")) {
        // #1556: after the record exists, so a crash between leaves a record the sweep can restore from.
        const suspended = await suspendRules(actor);
        if (suspended.length) await actor.setFlag(MODULE_ID, "form", { ...actor.getFlag(MODULE_ID, "form"), suspended });
      }
      report.applied.push(`assumes ${formStep.name}`);
      return;
    }
    case "leaveForm":
      if (await endForm(actor, deps, { reason: "revert" })) report.applied.push("resumes its true form");
      return;
    case "grantLinkedEffect":
      if (!(await deps.createLinkedEffect(combatant, item, step.uuid))) throw new Error(`linked effect ${step.uuid} not created`);
      report.applied.push("linked effect");
      return;
    case "selfEffect": {
      // #1702: the system's own bestiary effect on the creature (its rules and duration are the system's);
      // a replaced one goes first so a recast leaves one.
      if (step.replaceExisting) {
        // #2343: match by the effect's source uuid, or by the pack entry's name (the table carries an id, not a name).
        const name = (await deps.linkedEffectName?.(step.uuid)) ?? null;
        for (const effect of Array.from(actor?.itemTypes?.effect ?? []).filter((e) => effectIsLinked(e, step.uuid, name))) await effect.delete?.();
      }
      if (!(await deps.createLinkedEffect(combatant, item, step.uuid))) throw new Error(`effect ${step.uuid} not created`);
      report.applied.push("effect");
      return;
    }
    case "extinguishFires": {
      let fires;
      if (step.squareFeet) {
        // #1592: a single 5-foot square, re-resolved live; a non-magical fire larger than the square is noted and skipped.
        const point = ctx.candidate?.point;
        fires = point ? deps.fireSourcesInSquare?.(combatant, point) ?? [] : [];
        for (const source of fires.filter(isOversizedFire)) report.notes.push(`${source.kind ?? "fire"} is larger than a 5-foot square; not put out automatically`);
        fires = fires.filter((source) => !isOversizedFire(source));
      } else fires = deps.fireSourcesNear?.(combatant, step.radiusFeet) ?? [];
      if (!fires.length) throw new Error("no lit fire in range");
      let out = 0;
      let resisted = 0;
      for (const source of fires) {
        try {
          if (source.magical) {
            const attempt = counteractFireSource(combatant, item, source, deps.rng);
            if (!attempt.counteracted) {
              resisted += 1;
              report.notes.push(attempt.detail);
              continue;
            }
          }
          const result = await deps.extinguishFire(source);
          if (result?.extinguished) out += 1;
          else {
            resisted += 1;
            if (result?.note) report.notes.push(result.note);
          }
        } catch (err) {
          resisted += 1;
          report.notes.push(`could not put out ${source?.kind ?? "a fire"}: ${err?.message ?? err}`);
        }
      }
      if (out) {
        try {
          await deps.announce?.(`${actor.name ?? "A creature"} puts out ${out} ${out === 1 ? "fire" : "fires"}.`);
        } catch (err) {
          console.warn(`${MODULE_ID} | #1078: announcing the extinguished fires failed:`, err?.message);
        }
      }
      report.applied.push(`extinguished ${out}`);
      report.text = `${item.name}: extinguished ${out}, resisted ${resisted}`;
      return;
    }
    case "counteractLight":
      return await runCounteractLight(step, ctx);
    case "drainLight":
      return await runDrainLight(step, ctx);
    case "consumeMagic":
      return await runConsumeMagic(step, ctx);
    case "counteractFire":
      return await runCounteractFire(step, ctx);
    case "buffHazards":
      return await runBuffHazards(step, ctx);
    case "applyEffectToAllies":
      return await runApplyEffectToAllies(step, ctx);
    case "claimWealth":
      return await runClaimWealth(step, ctx);
    case "lightOfAvarice":
      return await runLightOfAvarice(step, ctx); // #2353
    case "chooseControlTarget":
      return await runChooseControlTarget(step, ctx);
    default:
      throw new Error(`unknown op ${step.op}`);
  }
}

/**
 * #1966: Catchy Slogan -- the pack's effect on every buffable hazard in the emanation, re-read live. Each
 * hazard gets one effect on a world-time clock (a second use refreshes it); one failing never stops the rest.
 * Nothing buffed throws, so the action stays unspent.
 */
async function runBuffHazards(step, ctx) {
  const { combatant, item, deps, report } = ctx;
  const hazards = deps.buffableHazardsNear?.(combatant, step.radiusFeet) ?? [];
  if (!hazards.length) throw new Error("no buffable hazard in range");
  const effect = await deps.loadEffectSource?.(step.effect);
  if (!effect) throw new Error(`effect ${step.effect} unavailable`);
  const worldTime = Number(deps.worldTime?.());
  if (!Number.isFinite(worldTime)) throw new Error("world time unavailable");
  const source = hazardBuffSource(effect, { worldTime, seconds: step.seconds, sourceActorUuid: combatant?.actor?.uuid ?? null });
  let buffed = 0;
  for (const { token, actor } of hazards) {
    if (await (deps.applyHazardBuff ?? applyHazardBuff)(actor, source)) buffed += 1;
    else report.notes.push(`could not buff ${token?.name ?? actor?.name ?? "a hazard"}`);
  }
  if (!buffed) throw new Error("no hazard could be buffed");
  report.applied.push(`buffed ${buffed} ${buffed === 1 ? "hazard" : "hazards"}`);
  report.text = `${item.name}: buffed ${buffed} ${buffed === 1 ? "hazard" : "hazards"}`;
}

/**
 * #3094: Cleansing Earth -- the pack's own effect (20 temporary HP, 1 minute) once to each ally standing in the emanation AT THIS MOMENT, re-read live
 * (same side, standing, never the user). An ally that cannot be given it is named for the GM and the rest still get it.
 */
async function runApplyEffectToAllies(step, ctx) {
  const { combat, combatant, item, deps, report } = ctx;
  const allies = deps.alliesInEmanation?.(combat, combatant, step.distanceFeet) ?? [];
  let given = 0;
  for (const ally of allies) {
    try {
      if (await deps.createEffectOn?.(combatant, item, ally, step.effectUuid)) given += 1;
      else report.notes.push(`could not give ${ally.name ?? "an ally"} the effect`);
    } catch (err) {
      report.notes.push(`could not give ${ally.name ?? "an ally"} the effect: ${err?.message ?? err}`);
    }
  }
  if (!given) throw new Error(allies.length ? "no ally could be given the effect" : "no ally in the emanation");
  report.applied.push(`effect on ${given} ${given === 1 ? "ally" : "allies"}`);
}

/**
 * #1979: Claim Wealth -- re-reads the flagged, unattended items in reach live and moves them into the creature's
 * stolenItems record. An item that vanished since the offer is simply not there; one that cannot be taken stays on its
 * loot actor and is named in a GM note. Nothing taken throws, so the action stays unspent.
 */
async function runClaimWealth(step, ctx) {
  const { combat, combatant, item, deps, report } = ctx;
  const entries = deps.flaggedItemsInReach?.(combat, combatant) ?? [];
  if (!entries.length) throw new Error("no glowing unattended item in reach");
  const result = await deps.claimItems?.(combatant.actor, entries);
  if (!result) throw new Error("claiming unavailable");
  const taken = entries.filter((e) => !Array.from(e.lootActor?.items ?? []).some((i) => i?.id === e.item?.id));
  if (!result.claimed.length) throw new Error(`could not claim ${result.failed.join(", ") || "any item"}`);
  const n = result.claimed.length;
  report.applied.push(`claimed ${n}`);
  report.text = `${item.name}: claims ${n} ${n === 1 ? "item" : "items"}: ${result.claimed.join(", ")}`;
  const from = [...new Set(taken.map((e) => e.lootActor?.name).filter(Boolean))];
  if (from.length) report.notes.push(`took the items from ${from.join(", ")}`);
  for (const name of result.failed) report.notes.push(`could not claim ${name}; it stays where it is`);
  // #2355: "consumes an extradimensional space" -- swallowing an extradimensional item (one claim, one vomit, naming the first).
  if (result.extradimensional?.length) {
    const trigger = result.extradimensional[0];
    const released = await deps.releaseStolenItems?.(combatant.actor, combatant.token, { reason: "extradimensional", triggeredBy: trigger });
    if (released && !released.error && released.dropped > 0) {
      report.applied.push("vomited");
      report.text += `; consumes ${trigger}, an extradimensional space, and vomits up everything it stole`;
    } else {
      report.notes.push(`could not vomit after claiming ${trigger}${released?.error ? ` (${released.error})` : ""}; use Regurgitate all`);
    }
  }
}

/**
 * #2340: Technology Control -- the (target, chosen creature) pair is re-read live and must still be one Khismar can set up; the
 * marker goes on the construct's or hazard's actor (a new pick replaces the old). A stale pair or a failed write throws, so the
 * free action stays unspent.
 */
async function runChooseControlTarget(step, ctx) {
  const { combat, combatant, item, deps, report, candidate } = ctx;
  const pair = (deps.controlPairs?.(combat, combatant, step.rangeFeet) ?? []).find((p) => p.target.tokenId === candidate?.targetTokenId && p.chosen.tokenId === candidate?.chosenTokenId);
  if (!pair) throw new Error("that target or creature is no longer a valid pick");
  const { target, chosen } = pair;
  const marker = controlMarker({
    sourceActorUuid: combatant.actor?.uuid ?? null, chosen, combatId: combat.id ?? null, round: combat.round ?? null, worldTime: Number(deps.worldTime?.()),
    until: target.kind === "construct" ? deps.endOfNextTurn?.(combat, target.combatantId) ?? null : null, kind: target.kind,
  });
  if (target.kind === "hazard" && !Number.isFinite(marker.expiresWorldTime)) throw new Error("world time unavailable");
  await deps.writeControlMarker(target.actor, marker);
  report.applied.push(`${target.name} will attack ${chosen.name}`);
  report.text = `${item.name}: ${target.name} will attack ${chosen.name}, taking a -2 circumstance penalty to its attack rolls and DCs against them`;
}

/** Zones and forms are the steps whose failure leaves the action unspent. */
const ABORTS_ACTION = new Set(["createZone", "assumeForm", "extinguishFires", "counteractLight", "drainLight", "consumeMagic", "counteractFire", "buffHazards", "applyEffectToAllies", "claimWealth", "lightOfAvarice", "chooseControlTarget"]);

/**
 * #3234: turns the actor's own prose toggle `abilityName` (Go Dark) off when it is on, the way the executor's own
 * off path does (`toggleProseEntry`, then the module's active-toggle record cleared so the ability can be used
 * again). `deps` is `{ table, actorActionItems }` (proseDeps). True when it turned a toggle off; false when there is
 * no such item, no reviewed toggle entry, or it is already off; never throws.
 */
export async function endNamedToggle(actor, abilityName, deps) {
  try {
    const item = deps?.actorActionItems?.(actor)?.find((i) => i.name === abilityName);
    const entry = item ? matchProseEntry(deps.table, item).entry : null;
    if (!entry?.toggleVia || !isProseToggleOn(actor, entry)) return false;
    await toggleProseEntry(actor, item, entry, false);
    await setActiveToggleList(actor, activeToggleList(actor).filter((t) => t.stateKey !== entry.key));
    return true;
  } catch (err) {
    console.warn(`${MODULE_ID} | #3234: ending ${abilityName} failed:`, err?.message);
    return false;
  }
}

export async function executeNpcProseCandidate(combat, combatant, candidate, deps) {
  const actor = combatant?.actor;
  const item = deps.actorActionItems(actor).find((i) => i.id === candidate.itemId);
  if (!item) return { performed: false };
  const { entry } = matchProseEntry(deps.table, item);
  if (!entry || entry.key !== candidate.entryKey) return { performed: false };
  // #1077: a generated Dismiss entry ends the form its own ability put the creature in.
  if (candidate.mode === "dismiss") {
    const record = currentForm(actor);
    if (!record || record.entryKey !== entry.key || record.dismissCost == null) return { performed: false };
    // #1972: re-checked at execution; a creature may have moved in since the offer.
    if (record.shareSpaces && deps.originalFootprintFree?.(combat, combatant) !== true) return { performed: false };
    await endForm(actor, deps, { reason: "dismiss" });
    return { performed: true, text: `${item.name}: returns to its true form`, tone: "success", attacks: 0 };
  }
  const turnOn = candidate.mode === "on";
  // #1077: a form requirement is re-checked against the live record.
  const formReqs = entry.requirements.filter((r) => /^(?:inForm|notInForm)/.test(r));
  if (turnOn && formReqs.some((r) => !proseRequirementHolds(r, actor))) return { performed: false };
  // #1931: an effect requirement (Metabolize Mutagen needs the mutagen effect) is re-checked live.
  if (turnOn && entry.requirements.some((r) => /^hasEffect:/.test(r) && !hasEffectSlug(actor, r.slice("hasEffect:".length)))) return { performed: false };
  // #1774: a terrain requirement is re-checked against the live scene.
  const terrainReqs = entry.requirements.filter((r) => /^onTerrain:/.test(r));
  if (turnOn && terrainReqs.length) {
    const ctx = { terrainKinds: deps.terrainKindsAt?.(combat, combatant) ?? null };
    if (terrainReqs.some((r) => !proseRequirementHolds(r, actor, ctx))) return { performed: false };
  }
  // #1702: a grabbed-count requirement is re-checked against the live grab record.
  const grabReqs = entry.requirements.filter((r) => /^grabbedCountAtMost:/.test(r));
  if (turnOn && grabReqs.length) {
    const ctx = { grabbedCount: deps.grabbedCountOf?.(combat, combatant) };
    if (grabReqs.some((r) => !proseRequirementHolds(r, actor, ctx))) return { performed: false };
  }
  // #3094: Cleansing Earth is not used (no zone, nothing spent) when no ally is left in its emanation by now.
  const alliesStep = entry.steps.find((s) => s.op === "applyEffectToAllies");
  if (turnOn && alliesStep && !(deps.alliesInEmanation?.(combat, combatant, alliesStep.distanceFeet) ?? []).length) return { performed: false };
  const frequency = item.system?.frequency;
  if (turnOn && frequency && !(frequency.value > 0)) return { performed: false };
  if (entry.toggleVia && turnOn === isProseToggleOn(actor, entry)) return { performed: false };

  const sourceTokenId = combatant.token?.id ?? combatant.tokenId ?? null;
  const report = { applied: [], failed: [], notes: [], regionIds: [] };

  if (!turnOn) {
    try {
      await toggleProseEntry(actor, item, entry, false);
    } catch (err) {
      console.error(`${MODULE_ID} | #984: turning ${item.name} off failed:`, err?.message);
      return { performed: false };
    }
    const removed = await removeZonesOfSource(combat.scene, sourceTokenId, entry.key);
    await setActiveToggleList(actor, activeToggleList(actor).filter((t) => t.stateKey !== entry.key));
    // #1078: steps that run on turning off (Direct Halo's recall).
    for (const step of entry.offSteps ?? []) {
      try {
        await runStep(step, { combat, combatant, item, entry, deps, report, candidate });
      } catch (err) {
        console.error(`${MODULE_ID} | #1078: ${item.name} off-step ${step.op} failed:`, err?.message);
        report.failed.push(`${step.op}: ${err?.message ?? err}`);
      }
    }
    return await finish({ combat, combatant, item, entry, turnOn, report, removedZones: removed.length, deps });
  }

  if (entry.toggleVia) {
    try {
      await toggleProseEntry(actor, item, entry, true);
    } catch (err) {
      console.error(`${MODULE_ID} | #984: turning ${item.name} on failed:`, err?.message);
      return { performed: false };
    }
  }
  const ctx = { combat, combatant, item, entry, deps, report, candidate };
  for (const step of entry.steps) {
    try {
      await runStep(step, ctx);
    } catch (err) {
      console.error(`${MODULE_ID} | #984: ${item.name} step ${step.op} failed:`, err?.message);
      report.failed.push(`${step.op}: ${err?.message ?? err}`);
      // #1078: a halo that could not be tossed leaves the ability off and the action unspent.
      if (step.op === "deployAuraSource") {
        if (entry.toggleVia) await toggleProseEntry(actor, item, entry, false).catch(() => {});
        return { performed: false };
      }
      if (ABORTS_ACTION.has(step.op) && !report.applied.length && !entry.toggleVia) return { performed: false };
    }
  }
  if (entry.toggleVia) {
    await setActiveToggleList(actor, [
      ...activeToggleList(actor).filter((t) => t.stateKey !== entry.key),
      { stateKey: entry.key, itemId: item.id, regionIds: report.regionIds },
    ]);
  }
  return await finish({ combat, combatant, item, entry, turnOn, report, deps });
}

async function finish({ combat, combatant, item, entry, turnOn, report, removedZones = 0, deps }) {
  try {
    await item.toMessage?.();
  } catch (err) {
    console.warn(`${MODULE_ID} | #984: posting ${item.name}'s usage card failed:`, err?.message);
  }
  if (turnOn && item.system?.frequency && item.system.frequency.value > 0) {
    await item.update({ "system.frequency.value": item.system.frequency.value - 1 });
  }
  // #1774: a used ability that recharges (Ink Cloud) goes on cooldown.
  if (turnOn && entry.recharge) await deps.setAbilityRecharge?.(combat, combatant.id, deps.actionItemSlug(item), entry.recharge);
  const gm = [];
  if (turnOn) for (const l of entry.limitations) gm.push(`${item.name}: not modeled: ${l}`);
  for (const n of report.notes) gm.push(`${item.name}: ${n}`);
  for (const f of report.failed) gm.push(`${item.name}: step failed (${f})`);
  const base = turnOn ? entry.summary : (entry.offSummary ?? `${item.name}: ended`);
  const text = report.failed.length ? `${report.text ?? base} (partly applied; see GM note)` : (report.text ?? base);
  return {
    performed: true,
    text,
    tone: report.failed.length ? "neutral" : "success",
    attacks: 0,
    ...(removedZones ? { removedZones } : {}),
    ...(gm.length ? { gmNote: gm.join("\n") } : {}),
  };
}

/**
 * Combat-end cleanup: every toggle still on is turned off the way it was
 * turned on and its record cleared (zones are removed by prose-zones.mjs's
 * deleteCombat hook). Never throws.
 */
export async function endProseToggles(combat, deps) {
  for (const combatant of Array.from(combat?.combatants ?? [])) {
    const actor = combatant?.actor;
    const toggles = activeToggleList(actor);
    if (!toggles.length) continue;
    for (const toggle of toggles) {
      try {
        const item = deps.actorActionItems(actor).find((i) => i.id === toggle.itemId);
        const entry = item ? matchProseEntry(deps.table, item).entry : null;
        if (item && entry && getActiveToggle(actor, entry.key)) await toggleProseEntry(actor, item, entry, false);
      } catch (err) {
        console.warn(`${MODULE_ID} | #984: ending toggle ${toggle?.stateKey} failed:`, err?.message);
      }
    }
    try {
      await setActiveToggleList(actor, []);
    } catch (err) {
      console.warn(`${MODULE_ID} | #984: clearing toggle state failed:`, err?.message);
    }
  }
}
