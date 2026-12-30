/**
 * Foundry glue for core trap mechanics (#134) — the live-document half of
 * trap-mechanics.mjs's pure detection/disable/classification logic. Kept in
 * its own file rather than folded into dungeon-combat.mjs: a trap isn't a
 * Combatant (it can trigger outside a tracked Combat entirely, on room
 * reveal or a party member simply walking somewhere), so it has no `combat`
 * object to thread through the way every function in that file does.
 */
import { rollStatisticForActor, outcomeOfRoll } from "./roll-statistic-for-actor.mjs"; // #2863
import { controlDc, withControlExtras } from "./technology-control-combat.mjs"; // #2340
import { areaEffectOptionsFor } from "./area-effect-option.mjs"; // #4005
import {
  parseDisableChecks,
  trapDetectionDC,
  isSimpleAutomatableTrap,
  classifyTrapMove,
  trapMinProficiencyRank,
  detectionEligibility,
  withinSearchRange,
  parseBasicSaveAction,
  basicSaveDamageMultiplier,
  parseAreaFeet,
  plainDescriptionText,
  footprintDistanceFeet,
} from "./trap-mechanics.mjs";
import { actorIdsWithExplorationActivity } from "./stealth-detection.mjs";
import { applyTrapRoomState, getRunState } from "./dungeon-runner.mjs";
import { userMayAttemptTrapDisable } from "./dungeon-permissions.mjs";
import { footprint, isPositionChange } from "./placement.mjs";
import { noteArrival, positionOf } from "./token-destination.mjs"; // #3581
import { playTrapTriggerSound } from "./dungeon-sound.mjs";
import { rollStrikeDamage } from "./strike-damage.mjs";
import { joinHazard, leaveHazard, moduleCombatOn } from "./hazard-turn.mjs"; // #2664
import { traceTrap } from "./trap-trace.mjs"; // #3581
import { guidedBeforeHazardSave } from "./guided-hazard-save.mjs"; // #4112
import { blockedEdgesFromWalls, hasLineOfSight, wallBlocksMovement } from "./pathfinding.mjs";
import { triggerOf } from "./trap-placement.mjs"; // #4140

const MODULE_ID = "pf2e-dungeon-crawl";

/**
 * #2311: the hazard-reaction hooks (scripts/hazard-reaction-runtime.mjs registers them; this file cannot import it,
 * it imports this one). `kindsFor(hazardActor)` -> the trigger kinds of the hazard's reaction entries, or null for an
 * ordinary hazard; the `on*` hooks run after the existing event they are named for and never throw into it.
 */
let hazardReactionHooks = {};
export function setHazardReactionHooks(hooks) {
  hazardReactionHooks = hooks ?? {};
}

/** #2311: whether a hazard with reaction entries is a walk-over trap: only a trip wire is. */
function reactionWalkOver(hazardActor) {
  const kinds = hazardReactionHooks.kindsFor?.(hazardActor) ?? null;
  return { kinds, walkOver: !kinds || kinds.includes("tripWire") };
}

/**
 * #4140: the walk-over decision. A door trap whose table trigger is an event (the door opening, the seal, a Pick a Lock attempt) and whose token is linked to its door (`trapDoorWallId`)
 * is not a walk-over trap; a walk trap, a trap with no entry and a trap on an older scene (no link) keep the walking trigger. Classification (`classifyTrap`) does not read this: whether a
 * trap's attack is automatable depends on its own text, not on what sets it off.
 */
function walkOverKinds(hazardActor, hazardToken = null) {
  const base = reactionWalkOver(hazardActor);
  const linked = hazardToken?.getFlag?.(MODULE_ID, "trapDoorWallId") != null;
  return linked && triggerOf(hazardActor) !== "walk" ? { ...base, walkOver: false } : base;
}

async function runReactionHook(name, payload) {
  try {
    await hazardReactionHooks[name]?.(payload);
  } catch (err) {
    console.error(`${MODULE_ID} | #2311: hazard reaction hook ${name} failed:`, err?.message ?? err);
  }
}

/**
 * Classifies a live hazard Actor the same way trap-mechanics.mjs's pure
 * `isSimpleAutomatableTrap` does, pulling the plain values off the real
 * document first — the one place that extraction happens, so nothing else
 * needs to know hazard Actors keep this data at `system.details`/
 * `system.actions` rather than trust the shape blind.
 */
export function classifyTrap(hazardActor) {
  const disableChecks = parseDisableChecks(
    hazardActor.system?.details?.disable,
  );
  const strikeActionCount = (hazardActor.system?.actions ?? []).filter(
    (a) => a.type === "strike" && a.ready !== false,
  ).length;
  const isComplex = !!hazardActor.system?.details?.isComplex;
  // #839: action items whose own description is a basic save + damage.
  const basicSaveActionCount = Array.from(hazardActor.items ?? []).filter(
    (i) => i.type === "action" && parseBasicSaveAction(i.system?.description?.value),
  ).length;
  return {
    isComplex,
    strikeActionCount,
    basicSaveActionCount,
    disableChecks,
    // #2311: a hazard whose reaction fires from its own event (not a trip wire) is never a walk-over trap.
    automatable:
      reactionWalkOver(hazardActor).walkOver &&
      isSimpleAutomatableTrap({
        isComplex,
        strikeActionCount,
        basicSaveActionCount,
        disableChecks,
      }),
  };
}

/** Suppresses PF2e's own check/damage confirmation dialogs for the duration
 * of `fn`, restoring whatever they were set to afterward — the exact same
 * pattern every roll in dungeon-combat.mjs already uses, so an automated
 * trap roll doesn't sit blocked on a dialog nobody's there to click. */
export async function withDialogsSuppressed(fn) {
  const prevShowCheck = game.user.flags?.pf2e?.settings?.showCheckDialogs;
  const prevShowDamage = game.user.flags?.pf2e?.settings?.showDamageDialogs;
  await game.user.update({
    "flags.pf2e.settings.showCheckDialogs": false,
    "flags.pf2e.settings.showDamageDialogs": false,
  });
  try {
    return await fn();
  } finally {
    await game.user.update({
      "flags.pf2e.settings.showCheckDialogs": prevShowCheck,
      "flags.pf2e.settings.showDamageDialogs": prevShowDamage,
    });
  }
}

/** PF2e degreeOfSuccess (0 crit failure .. 3 crit success) -> outcome slug. */
export const DEGREE_OUTCOMES = ["criticalFailure", "failure", "success", "criticalSuccess"];

/**
 * #755: the SECRET Perception check against a hazard's Stealth DC (10 + its
 * Stealth modifier). Per PF2e RAW (Hazards / Search: "the GM will attempt a
 * free secret check"), no roll card is created (`createMessage: false`);
 * the caller whispers the result to GMs. The outcome is read from the
 * returned roll's `degreeOfSuccess` (set because a dc is passed), never from
 * the last chat message. If `degreeOfSuccess` is missing, fall back to
 * comparing `roll.total` with the DC (>= DC success, >= DC+10 critical
 * success, <= DC-10 critical failure). Returns
 * `{detected, dc, outcome, total}`. See
 * docs/superpowers/specs/2026-10-06-trap-detection-raw-design.md.
 */
export async function rollTrapDetection(hazardActor, seeker, deps = {}) {
  const suppress = deps.suppress ?? withDialogsSuppressed;
  const dc = trapDetectionDC(hazardActor.system?.attributes?.stealth?.value);
  return suppress(async () => {
    const roll = await seeker.perception.roll({
      dc: { value: dc },
      createMessage: false,
    });
    const total = roll?.total ?? null;
    let outcome = DEGREE_OUTCOMES[roll?.degreeOfSuccess] ?? null;
    if (outcome === null && total !== null) {
      outcome =
        total >= dc + 10
          ? "criticalSuccess"
          : total >= dc
            ? "success"
            : total <= dc - 10
              ? "criticalFailure"
              : "failure";
    }
    const detected = outcome === "success" || outcome === "criticalSuccess";
    return { detected, dc, outcome, total };
  });
}

/**
 * Attempts to disable `hazardActor` using `actor`'s skill against one of the
 * hazard's own parsed disable options — `skill` should be a slug a
 * `classifyTrap`/`parseDisableChecks` entry actually offered; falls back to
 * the first parsed option if the requested one isn't found (matching a
 * caller that doesn't yet have a picker UI to offer a real choice with, per
 * #134's own "core mechanics, not the room-dialog UI" scope). On success,
 * flags the hazard `trapDisabled` so `triggerTrap` treats it as inert —
 * the hazard Actor itself is left alone, still visible/present, the same
 * way #96's cover items stay on the scene until the encounter that spawned
 * them resolves, rather than being deleted the moment it's beaten.
 */
export async function rollTrapDisableAttempt(hazardActor, actor, skill) {
  const checks = parseDisableChecks(hazardActor.system?.details?.disable);
  const check = checks.find((c) => c.skill === skill) ?? checks[0];
  if (!check) return null;
  const skillStat = actor.skills?.[check.skill];
  if (!skillStat) return null;

  return withDialogsSuppressed(async () => {
    const disableRoll = await rollStatisticForActor(actor, `skill:${check.skill}`, { dc: { value: check.dc }, createMessage: true }); // #2863
    const outcome = outcomeOfRoll(disableRoll);
    const disabled = outcome === "success" || outcome === "criticalSuccess";
    if (disabled) await hazardActor.setFlag(MODULE_ID, "trapDisabled", true);
    return { disabled, outcome, dc: check.dc, skill: check.skill };
  });
}

/** #1452: cover on a trap's area Reflex save. trap-combat cannot import
 * dungeon-combat (it imports this file), so dungeon-combat registers the
 * wrapper `({scene, hazardToken, target:{actor, token}}, roll) => roll()`. */
let trapSaveCover = null;
export function setTrapSaveCover(fn) {
  trapSaveCover = typeof fn === "function" ? fn : null;
}

/**
 * Triggers `hazardActor`'s own single ready strike against `target`
 * (`{actor, token}`, a real placed Token — same shape `rollAndApplyStrike`'s
 * own `target` parameter already takes, since triggering a trap only ever
 * meaningfully happens against a party member actually on the scene) and
 * applies damage on a hit — the exact same roll/damage/applyDamage sequence
 * dungeon-combat.mjs's `rollAndApplyStrike` already uses for a combatant's
 * strike, since a simple trap's routine compiles into a real Strike the
 * same way (confirmed live: `hazardActor.system.actions[0]` has the same
 * `.variants[0].roll()`/`.damage()` shape).
 *
 * Confirmed live the hard way: `strike.variants[0].roll({target: {document:
 * ...}})` needs that document to actually be a Token, not a bare Actor — a
 * bare Actor resolves to `target: null` on the resulting chat message and
 * therefore `outcome: null`, silently, with no error at all. An earlier
 * version of this function fell back to a bare Actor when no token was
 * given, which is exactly this failure mode; removed rather than left in
 * as a trap for the next caller.
 *
 * No-op if the trap has already been disabled (`rollTrapDisableAttempt`).
 * Without a ready strike it (#839) resolves a basic-save-plus-damage action
 * item (`parseBasicSaveAction`) -- the triggerer alone or everything in the
 * parsed area -- or, for any other hazard, whispers the GM a guard rail
 * instead of staying silent. `deps` = `{hazardToken, scene}` (the hazard's
 * TokenDocument and its scene) for area geometry.
 */
export async function triggerTrap(hazardActor, target, deps = {}) {
  if (hazardActor.getFlag(MODULE_ID, "trapDisabled")) return null;
  const strike = (hazardActor.system?.actions ?? []).find(
    (a) => a.type === "strike" && a.ready !== false,
  );
  if (strike) {
    // #3451: a hazard part's Nth Strike names its variant index (`deps.variant`: 0, then 1 for the -5 multiple attack penalty); no variant means the first, a variant the Strike lacks rolls nothing
    const variant = deps.variant === undefined ? 0 : deps.variant;
    const variantRoll = Number.isInteger(variant) ? strike.variants?.[variant] : undefined;
    if (!variantRoll) return null;
    return withDialogsSuppressed(async () => {
      const targetRef = { document: target.token };
      await variantRoll.roll({ target: targetRef, createMessage: true, ...(withControlExtras(deps.combat ?? game.combat, hazardActor, target, null) ?? {}) }); // #2340
      const outcome =
        game.messages.contents.at(-1)?.flags?.pf2e?.context?.outcome ?? null;
      if (outcome === "success" || outcome === "criticalSuccess") {
        const damageRoll = await rollStrikeDamage(strike, {
          target: targetRef,
          outcome,
          createMessage: true,
        });
        if (damageRoll) {
          await target.actor.applyDamage({ // dmg-reaction: hazard trap damage
            damage: damageRoll,
            token: target.token,
            outcome,
          });
        }
      }
      return outcome;
    });
  }

  // #839: no strike -- look for a hazard action item whose own description
  // is a basic save + structured damage (parseBasicSaveAction). Resolved
  // against the triggering creature alone, or every creature in the parsed
  // area (RAW: an area effect hits whoever is in it, with line of effect).
  const hazardItems = Array.from(hazardActor.items ?? []);
  let parsed = null;
  let actionItem = null;
  for (const item of hazardItems) {
    if (item.type !== "action") continue;
    parsed = parseBasicSaveAction(item.system?.description?.value);
    if (parsed) {
      actionItem = item;
      break;
    }
  }
  if (parsed) {
    // #2311: a hazard whose area is a crash rectangle needs its caller's targets (deps.areaTargets); without them
    // it is not guessed at.
    const area = deps.areaTargets
      ? { targets: deps.areaTargets }
      : parsed.areaRectFeet
        ? { geometryMissing: true, targets: [] }
        : resolveAreaTargets(parsed.areaFeet, target, hazardActor, deps);
    if (area.geometryMissing) {
      await whisperGMEscaped("PF2EDC.Dungeon.Trap.AreaUnavailableChat", {
        trap: hazardActor.name,
        names: target.actor.name,
      });
      return null;
    }
    return withDialogsSuppressed(async () => {
      const results = [];
      let damageRoll = null;
      for (const { actor, token } of area.targets) {
        const saveStat = actor.saves?.[parsed.save];
        // #1452: an area trap's Reflex save is an area-effect save, so standard
        // or greater cover between the trap's origin and the creature applies.
        const areaSave = !!parsed.areaFeet && parsed.save === "reflex";
        const doSave = async () => {
          await guidedBeforeHazardSave(hazardActor, { actor, token }, parsed.save, deps.combat); // #4112
          return rollStatisticForActor(actor, `save:${parsed.save}`, { // #2863
            dc: { value: controlDc(deps.combat ?? game.combat, hazardActor, { actor, token }, parsed.dc) }, // #2340
            origin: hazardActor,
            item: actionItem,
            token,
            traits: parsed.traits,
            extraRollOptions: [
              "damaging-effect",
              ...areaEffectOptionsFor({ area: parsed.areaFeet ? "area" : null, text: actionItem?.system?.description?.value, save: parsed.save }), // #4005: every save type
              ...parsed.traits.map((t) => `item:trait:${t}`),
              ...parsed.options,
            ],
            createMessage: true,
          });
        };
        const cover = deps.saveCover ?? trapSaveCover;
        const trapScene = deps.scene ?? target.token?.document?.parent;
        const saveRoll = saveStat?.roll
          ? areaSave && cover && deps.hazardToken && trapScene
            ? await cover({ scene: trapScene, hazardToken: deps.hazardToken, target: { actor, token } }, doSave)
            : await doSave()
          : null;
        const outcome = DEGREE_OUTCOMES[saveRoll?.degreeOfSuccess] ?? null;
        results.push({ actor, outcome });
        if (!outcome) {
          // Never reuse another target's card or guess: skip and tell the GM.
          await whisperGMEscaped("PF2EDC.Dungeon.Trap.SaveUnavailableChat", {
            trap: hazardActor.name,
            name: actor.name,
            save: parsed.save,
          });
          continue;
        }
        const multiplier = basicSaveDamageMultiplier(outcome);
        if (multiplier > 0) {
          // One damage roll per trigger, shared by every target (RAW), applied
          // through PF2e's own path so IWR applies.
          damageRoll ??= await rollHazardDamage(hazardActor, parsed, deps);
          // #884: the same item/trait rollOptions the save roll above
          // already builds (minus "damaging-effect", a save-DC trait, not
          // a damage-matching one) -- without these, a resistance or
          // weakness whose own predicate depends on the hazard's traits
          // (e.g. a ward with resistance keyed to item:trait:electricity)
          // never matches.
          await actor.applyDamage({ // dmg-reaction: hazard trap damage
            damage: multiplier === 1 ? damageRoll : damageRoll.alter(multiplier, 0),
            token,
            item: actionItem,
            rollOptions: new Set([ // #3249: a Set, as pf2e's applyDamage requires (it calls .has at 0 HP)
              ...parsed.traits.map((t) => `item:trait:${t}`),
              ...parsed.options,
            ]),
          });
        }
        if (outcome === "criticalFailure" && parsed.proneOnCritFail) {
          await actor.increaseCondition?.("prone");
        }
      }
      // #2311: riders the caller handles itself (difficult terrain, a chain) are not whispered as unhandled.
      const riders = deps.handledRiders?.length
        ? parsed.unparsedText
            .split(/(?<=[.!?])\s+/)
            .filter((sentence) => !deps.handledRiders.some((re) => re.test(sentence)))
            .join(" ")
        : parsed.unparsedText;
      if (riders) {
        await whisperGMEscaped("PF2EDC.Dungeon.Trap.RiderChat", {
          trap: hazardActor.name,
          text: riders,
        });
      }
      const own = results.find((r) => r.actor === target.actor) ?? results[0];
      return own?.outcome ?? null;
    });
  }

  // Nothing automatable -- guard rail, never silence (#839). GM-only whisper
  // with the hazard's own text and the creatures actually near it.
  const description = hazardDescriptionText(hazardActor, hazardItems);
  const rangeFeet =
    hazardItems
      .filter((i) => i.type === "action")
      .map((i) => parseAreaFeet(i.system?.description?.value))
      .find((f) => f) ?? GUARD_RAIL_RANGE_FEET;
  const area = resolveAreaTargets(rangeFeet, target, hazardActor, deps);
  if (area.geometryMissing) {
    await whisperGMEscaped("PF2EDC.Dungeon.Trap.UnautomatedNoMapChat", {
      trap: hazardActor.name,
      description,
      names: target.actor.name,
    });
    return null;
  }
  await whisperGMEscaped("PF2EDC.Dungeon.Trap.UnautomatedChat", {
    trap: hazardActor.name,
    description,
    range: rangeFeet,
    names: area.targets.map(({ actor }) => actor.name).join(", ") || "-",
  });
  return null;
}

/** #839: radius (feet) used to name who is near an un-automated hazard whose
 * own text states no area. */
const GUARD_RAIL_RANGE_FEET = 15;

/** #839: escapes text for HTML chat content. */
export function escapeText(value) {
  const text = String(value ?? "");
  const esc = globalThis.foundry?.utils?.escapeHTML;
  return typeof esc === "function"
    ? esc(text)
    : text.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
}

/** #839: GM whisper with every interpolated value HTML-escaped. */
export async function whisperGMEscaped(key, data) {
  const safe = Object.fromEntries(
    Object.entries(data).map(([k, v]) => [k, escapeText(v)]),
  );
  await whisperGMChat(key, safe);
}

/** #839: plain text of a hazard's own effect description(s) for the GM whisper. */
function hazardDescriptionText(hazardActor, items) {
  const parts = items
    .filter((i) => i.type === "action")
    .map((i) => i.system?.description?.value)
    .filter((v) => typeof v === "string" && v.trim());
  if (!parts.length) {
    const routine = hazardActor.system?.details?.routine;
    if (typeof routine === "string" && routine.trim()) parts.push(routine);
  }
  return plainDescriptionText(parts.join(" ")) || hazardActor.name;
}

/** #839: ONE typed PF2e DamageRoll for the whole trigger, posted once with
 * its apply buttons suppressed (so nobody applies it to a whole selection). */
export async function rollHazardDamage(hazardActor, parsed, deps = {}) {
  const DamageRoll = globalThis.CONFIG?.Dice?.rolls?.find(
    (R) => R.name === "DamageRoll",
  );
  if (!DamageRoll) throw new Error("PF2e DamageRoll class not available");
  const formula = parsed.damage.map((t) => `${t.formula}[${t.type}]`).join(",");
  const roll = await new DamageRoll(formula).evaluate();
  await roll.toMessage({
    speaker: ChatMessage.getSpeaker?.({
      token: deps.hazardToken,
      actor: hazardActor,
    }),
    flavor: hazardActor.name,
    flags: { pf2e: { suppressDamageButtons: true } },
  });
  return roll;
}

/** The center square of a footprint. */
function centerCell(fp) {
  return {
    gx: fp.gx + Math.floor((fp.gw - 1) / 2),
    gy: fp.gy + Math.floor((fp.gh - 1) / 2),
  };
}

/** Whether `actor` is a living creature a hazard's area can affect. */
export function isAffectableCreature(actor) {
  if (!actor) return false;
  if (typeof actor.isOfType === "function" && !actor.isOfType("creature")) return false;
  if (actor.statuses?.has?.("dead")) return false;
  return true;
}

/**
 * #839: `{actor, token}` pairs a hazard's effect reaches. With no stated area
 * (`areaFeet` null) that is the triggering creature alone ("the triggering
 * creature"). With an area it is EVERY creature token on the scene -- party,
 * hostile or neutral, hidden or not (PF2e area effects don't care) -- within
 * `areaFeet` of the hazard by PF2e's 5-10-5 diagonal counting and with an
 * unobstructed straight line from the hazard (walls block, open doors don't;
 * pathfinding.mjs's wall-aware `hasLineOfSight`), excluding the hazard token
 * itself and dead creatures.
 * Line of effect is checked center cell to center cell (centerCell below),
 * matching dungeon-combat.mjs's own hasLineOfSight (tokenCell-based)
 * convention exactly -- a known, accepted limitation shared by both: a
 * 2x2+ creature whose own center square sits behind a wall corner is
 * excluded even when part of its real footprint is actually exposed.
 * Neither module does per-corner/multi-point line of effect today; fixing
 * this for traps without also fixing it for the identical combat case
 * would be a narrower, inconsistent improvement, not a real fix (#884).
 * The triggerer is in the result only when it is
 * really inside the area (a walk-over trigger is at distance 0). Returns
 * `{geometryMissing: true}` when an area is needed but the hazard token or
 * scene is unavailable, so the caller can tell the GM instead of guessing.
 * Geometry reads token DOCUMENTS (pixel x/y, width in squares).
 */
function resolveAreaTargets(areaFeet, target, hazardActor, deps = {}) {
  if (!areaFeet) {
    return { targets: [{ actor: target.actor, token: target.token }] };
  }
  const scene = deps.scene ?? target.token?.document?.parent;
  const hazardToken = deps.hazardToken;
  if (!scene?.grid || !hazardToken) return { geometryMissing: true, targets: [] };
  const size = scene.grid.size;
  const hazardFp = footprint(hazardToken, size);
  const walls = (scene.walls?.contents ?? [])
    .filter(wallBlocksMovement)
    .map((w) => ({ x1: w.c[0], y1: w.c[1], x2: w.c[2], y2: w.c[3] }));
  const isBlocked = blockedEdgesFromWalls(walls, size);
  const origin = centerCell(hazardFp);
  const targets = Array.from(scene.tokens ?? [])
    .filter((t) => t !== hazardToken && !(t.id && t.id === hazardToken.id))
    .filter((t) => t.actor && t.actor !== hazardActor && isAffectableCreature(t.actor))
    .filter((t) => {
      const fp = footprint(t, size);
      return (
        footprintDistanceFeet(hazardFp, fp, scene.grid.distance || 5) <= areaFeet &&
        hasLineOfSight(origin, centerCell(fp), isBlocked)
      );
    })
    .map((t) => ({ actor: t.actor, token: t.object ?? t }));
  return { targets };
}

/** #820: optional trailing chat clause from a hazard's own short narrative
 * description (system.details.description, the field #136 customization
 * targets). Empty/missing renders as "" so the message is unchanged. */
function descriptionClause(hazardActor) {
  const text = hazardActor?.system?.details?.description;
  return text ? ` — ${text}` : "";
}

/** Posts a localized public chat line for a trap event (#753). */
export async function announceTrap(key, data) {
  await ChatMessage.create({ content: game.i18n.format(key, data) });
}

/** #755: whispers a localized line to every GM. */
export async function whisperGMChat(key, data) {
  await ChatMessage.create({
    content: game.i18n.format(key, data),
    whisper: ChatMessage.getWhisperRecipients("GM"),
  });
}

/** #755: whether one of this module's own combats is running on `scene`
 * (same flag test as dungeon-combat.mjs's private `isModuleCombat`, inlined
 * here because dungeon-combat.mjs already imports this file). */
function moduleCombatActive(scene) {
  return (globalThis.game?.combats?.contents ?? []).some(
    (c) =>
      c.scene?.id === scene?.id &&
      (c.getFlag?.(MODULE_ID, "dungeonSlot") != null ||
        c.getFlag?.(MODULE_ID, "encounterId") != null),
  );
}

/** #2664: a triggered complex hazard joins the scene's module combat (never throws; a simple hazard or no combat does nothing). */
async function joinTriggeredHazard(hazardToken, scene, deps) {
  await (deps.joinHazard ?? ((t, sc) => joinHazard(moduleCombatOn(sc), t)))(hazardToken, scene);
}

/** #2664: a hazard the module disabled or destroyed leaves the tracker at once (the token stays). */
async function leaveDisabledHazard(hazardToken, scene, deps) {
  await (deps.leaveHazard ?? ((t, sc) => leaveHazard(moduleCombatOn(sc), t)))(hazardToken, scene);
}

/** #755: whether `actor` has the Search exploration activity selected (an
 * owned item with slug `search` whose id is in `system.exploration`). */
function isSearching(actor) {
  return (
    actorIdsWithExplorationActivity(
      [
        {
          id: actor.id,
          exploration: actor.system?.exploration ?? [],
          items: Array.from(actor.items ?? []).map((i) => ({ id: i.id, slug: i.slug })),
        },
      ],
      "search",
    ).length > 0
  );
}

/** #754: marks a hazard TOKEN spent (disabled or triggered). Players can't
 * read the hazard actor, so the click control keys off this token flag. */
export async function markTrapSpent(hazardToken) {
  await hazardToken?.setFlag?.(MODULE_ID, "trapSpent", true);
}

/** #2234: request the trap trigger sound; a failing or throwing sound never stops the trap. */
function soundTrapTrigger(play) {
  try {
    const r = play();
    if (r && typeof r.catch === "function") r.catch((e) => console.warn(`${MODULE_ID} | #2234: trap sound failed`, e));
  } catch (e) {
    console.warn(`${MODULE_ID} | #2234: trap sound failed`, e);
  }
}

/** Hazard actor ids with a trap check in flight (#753). Taken synchronously
 * before any await so two quick `updateToken` events can't both fire. */
const trapChecksInFlight = new Set();

/** #973: a token at or above this elevation (ft) flies over a walk-over trap. */
export const TRAP_ELEVATION_THRESHOLD_FT = 5;

export function isPartyActor(actor) {
  if (!actor) return false;
  return (game.actors?.party?.members ?? []).some((m) => m.id === actor.id);
}

/**
 * #4140: what happens once a trap has been triggered, whatever triggered it (a party token walking onto it, a door opening, a Pick a Lock attempt): the once-only flag, the
 * sound, the announcement, the trap's own effect, the hazard-turn join, spent and unhidden, then the trip-wire reaction hook. A disabled trap is spent without effect.
 * `mover` is `{ actor, token (the mover's TokenDocument), name }`. The caller holds the in-flight lock (`fireTrapOnce` takes it for the event triggers).
 */
export async function fireTrap({ hazardToken, hazardActor, scene, mover, deps = {} }) {
  const trigger = deps.triggerTrap ?? triggerTrap;
  const announce = deps.announce ?? announceTrap;
  const playTrapSound = deps.playTrapSound ?? playTrapTriggerSound;
  const trace = deps.trace ?? traceTrap; // #3581
  const tokenDoc = mover.token;
  const disabled = hazardActor.getFlag(MODULE_ID, "trapDisabled");
  await hazardActor.setFlag(MODULE_ID, "trapTriggered", true);
  trace("step:flag", hazardActor, `trapTriggered set (disabled: ${!!disabled})`); // #3581
  if (!disabled) {
    soundTrapTrigger(playTrapSound); // #2234: before the announcement and the damage
    await announce("PF2EDC.Dungeon.Trap.TriggeredChat", {
      name: mover.name,
      trap: hazardActor.name,
      description: descriptionClause(hazardActor),
    });
    trace("step:announce", hazardActor, "the triggered line was posted"); // #3581
    await trigger(
      hazardActor,
      { actor: mover.actor, token: tokenDoc.object },
      { hazardToken, scene },
    );
    trace("step:trigger", hazardActor, "the trap's attack resolved"); // #3581
    await joinTriggeredHazard(hazardToken, scene, deps); // #2664
    trace("step:join", hazardActor, "the hazard-turn join step returned"); // #3581
  }
  await markTrapSpent(hazardToken);
  if (hazardToken.hidden) await hazardToken.update({ hidden: false });
  if (!disabled) await runReactionHook("onTripWire", { hazardToken, hazardActor, tokenDoc, scene });
}

/**
 * #4140: `fireTrap` for the event triggers (door, Pick a Lock): once only through `trapTriggered`, and under the same in-flight lock as the walk-over trigger so the two cannot both fire.
 * Returns true when the trap fired (or was spent), false when it had already gone off or another trigger holds it. Never throws.
 */
export async function fireTrapOnce(args) {
  const { hazardActor } = args;
  try {
    if (!hazardActor || hazardActor.getFlag(MODULE_ID, "trapTriggered") || trapChecksInFlight.has(hazardActor.id)) return false;
    trapChecksInFlight.add(hazardActor.id);
    try {
      await fireTrap(args);
      return true;
    } finally {
      trapChecksInFlight.delete(hazardActor.id);
    }
  } catch (err) {
    console.error(`${MODULE_ID} | #4140: firing the trap failed:`, err?.message ?? err);
    return false;
  }
}

/** Hook target for `updateToken` (module.mjs, #753). Acts only on a GM
 * client and only for party tokens. Checks every not-yet-triggered trap
 * hazard on the token's scene against the mover's new footprint: overlap
 * triggers it (a disabled trap is marked triggered but doesn't attack).
 *
 * #755 detection follows PF2e rules as written: each character gets ONE
 * secret Perception check per hazard, the first time they are within 30 ft
 * (`30 / scene.grid.distance` squares) of it while exploring (no module
 * combat). A hazard listing a minimum proficiency in its Stealth details is
 * checked only for a character who has the Search exploration activity
 * selected and meets the rank; an ineligible character does not consume
 * their roll. "Already rolled" lives on the hazard actor's
 * `trapDetectionRolls` flag (GM client only). Every roll is whispered to
 * GMs; only a success is public, and it unhides the token for everyone.
 * Named out of scope: the Seek action during encounters (no rolls while a
 * module combat is active), XP for hazards, and complex-hazard
 * initiative-Stealth nuances (the `10 + modifier` DC is kept). Spec:
 * docs/superpowers/specs/2026-10-06-trap-detection-raw-design.md.
 * `deps` is injectable for tests. */
export async function handleTrapTokenMove(tokenDoc, changes, deps = {}) {
  // #1648: updateToken fires on every GM client; only the active GM triggers.
  const isGM = deps.isGM ?? (() => game.users?.activeGM?.isSelf ?? game.user.isGM);
  const isParty = deps.isPartyActor ?? isPartyActor;
  const detect = deps.rollTrapDetection ?? rollTrapDetection;
  const announce = deps.announce ?? announceTrap;
  const whisperGM = deps.whisperGM ?? whisperGMChat;
  const combatActive = deps.isCombatActive ?? moduleCombatActive;
  const trace = deps.trace ?? traceTrap; // #3581

  if (!isPositionChange(changes)) return;
  if (!isGM()) { trace("2", { id: "client", name: "(this client)" }, "not the active GM client"); return; } // #3581
  if (!isParty(tokenDoc.actor)) { trace("3", { id: tokenDoc.actor?.id, name: tokenDoc.name }, "the mover is not a party actor"); return; }
  const scene = tokenDoc.parent;
  if (!scene) return;
  // #3581: v14 fires updateToken once, when the move starts; the document keeps the old square until the animation lands. Judge where the mover WILL be.
  noteArrival(tokenDoc, changes);
  const moverFootprint = footprint({ ...tokenDoc, width: tokenDoc.width, height: tokenDoc.height, ...positionOf(tokenDoc) }, scene.grid.size);

  const hazardTokens = scene.tokens.filter((t) =>
    t.getFlag(MODULE_ID, "trapHazard"),
  );
  if (!hazardTokens.length) trace("4", { id: scene.id, name: scene.name }, "no token on the scene carries the trapHazard flag");
  for (const hazardToken of hazardTokens) {
    const hazardActor = hazardToken.actor;
    trace("enter", hazardToken.actor ?? { id: hazardToken.id, name: hazardToken.name }, `${tokenDoc.name} moved: checking this hazard (combat on scene: ${combatActive(scene)})`);
    if (!hazardActor) { trace("5a", { id: hazardToken.id, name: hazardToken.name }, "the hazard token has no actor"); continue; }
    if (hazardActor.getFlag(MODULE_ID, "trapTriggered")) { trace("5b", hazardActor, "trapTriggered is already set on the hazard actor"); continue; }
    if (trapChecksInFlight.has(hazardActor.id)) { trace("5c", hazardActor, "a trap check for this actor is still in flight"); continue; }

    const trapFootprint = footprint(hazardToken, scene.grid.size);
    const classification = classifyTrapMove(trapFootprint, moverFootprint);
    // #973: a token flying at or above the threshold passes over a
    // pressure-plate trap; a token that has landed (elevation 0) triggers it.
    const flyingOver = (Number(tokenDoc.elevation) || 0) >= TRAP_ELEVATION_THRESHOLD_FT;
    // #2311: a hazard whose reaction fires from its own event is not a walk-over trap (a trip wire is).
    const walkOver = walkOverKinds(hazardActor, hazardToken).walkOver;
    const isTrigger = classification === "trigger" && !flyingOver && walkOver;
    if (classification !== "trigger") trace("6", hazardActor, `footprints do not overlap (${classification}): mover ${JSON.stringify(moverFootprint)}, trap ${JSON.stringify(trapFootprint)}, grid ${scene.grid.size}`);
    else if (flyingOver) trace("7", hazardActor, `mover elevation ${tokenDoc.elevation} is at or above ${TRAP_ELEVATION_THRESHOLD_FT}`);
    else if (!walkOver) trace("8", hazardActor, "the hazard has reaction entries and none is a trip wire");
    let detectionActor = null;
    let minRank = null;
    if (!isTrigger) {
      // #755: cheap pre-checks before taking the lock.
      if (hazardActor.getFlag(MODULE_ID, "trapDetected")) continue;
      if (combatActive(scene)) continue;
      const mover = tokenDoc.actor;
      const already = hazardActor.getFlag(MODULE_ID, "trapDetectionRolls") ?? [];
      if (already.includes(mover.id)) continue;
      const rangeSquares = 30 / (scene.grid.distance || 5);
      if (!withinSearchRange(trapFootprint, moverFootprint, rangeSquares)) continue;
      minRank = trapMinProficiencyRank(
        hazardActor.system?.attributes?.stealth?.details,
      );
      const eligible = detectionEligibility({
        minRank,
        searching: isSearching(mover),
        perceptionRank: mover.perception?.rank ?? 0,
      });
      if (!eligible) continue;
      detectionActor = mover;
    }

    trapChecksInFlight.add(hazardActor.id);
    try {
      if (isTrigger) {
        await fireTrap({ hazardToken, hazardActor, scene, mover: { actor: tokenDoc.actor, token: tokenDoc, name: tokenDoc.name ?? tokenDoc.actor.name }, deps });
      } else {
        const prior = hazardActor.getFlag(MODULE_ID, "trapDetectionRolls") ?? [];
        // Record before rolling so a re-entrant move can never roll twice.
        await hazardActor.setFlag(MODULE_ID, "trapDetectionRolls", [
          ...prior,
          detectionActor.id,
        ]);
        const name = tokenDoc.name ?? detectionActor.name;
        const result = await detect(hazardActor, detectionActor);
        await whisperGM("PF2EDC.Dungeon.Trap.DetectionRollGM", {
          name,
          trap: hazardActor.name,
          total: result?.total ?? "?",
          dc: result?.dc ?? "?",
          outcome: result?.outcome ?? "?",
        });
        // #2311: a failed check is the Apple Turnover's trigger.
        if (!result?.detected) await runReactionHook("onDetectionFailed", { hazardToken, hazardActor, tokenDoc, scene });
        if (result?.detected) {
          await hazardActor.setFlag(MODULE_ID, "trapDetected", true);
          if (hazardToken.hidden) await hazardToken.update({ hidden: false });
          await announce("PF2EDC.Dungeon.Trap.DetectedChat", {
            name,
            trap: hazardActor.name,
            description: descriptionClause(hazardActor),
          });
        }
      }
    } finally {
      trapChecksInFlight.delete(hazardActor.id);
    }
  }
}

/** Shared entry point for a disable attempt (#753/#754) -- finds the scene's
 * own live, unspent trap hazard and rolls against it. Returns null when
 * there is no such hazard/actor, the requester is not allowed (only checked
 * when `deps.requestingUserId` is given; omitted means a trusted direct
 * GM-client call), or (via rollTrapDisableAttempt) the actor lacks the
 * skill. Critical failure triggers the trap on the attempter; success marks
 * it spent; failure leaves it clickable. */
export async function attemptTrapDisableForScene(
  sceneId,
  actorId,
  skill,
  deps = {},
) {
  const trapScene = game.scenes.get(sceneId);
  const hazardToken = trapScene?.tokens.find(
    (t) =>
      t.getFlag(MODULE_ID, "trapHazard") &&
      !t.getFlag(MODULE_ID, "trapSpent") &&
      !t.actor?.getFlag(MODULE_ID, "trapTriggered"),
  );
  const hazardActor = hazardToken?.actor;
  const actor = actorId ? game.actors.get(actorId) : null;
  if (!hazardActor || !actor) return null;

  if (deps.requestingUserId !== undefined) {
    const userId = deps.requestingUserId;
    const isHost = deps.isHost
      ? deps.isHost(sceneId, userId)
      : !!userId && getRunState(sceneId)?.hostUserId === userId;
    const allowed = userMayAttemptTrapDisable({
      userId,
      isGM: !!game.users?.get(userId)?.isGM,
      isHost,
      actor,
      partyMembers: game.actors?.party?.members ?? [],
    });
    if (!allowed) return null;
  }
  if (trapChecksInFlight.has(hazardActor.id)) return null;

  const roll = deps.rollTrapDisableAttempt ?? rollTrapDisableAttempt;
  const announce = deps.announce ?? announceTrap;
  const trigger = deps.triggerTrap ?? triggerTrap;
  const playTrapSound = deps.playTrapSound ?? playTrapTriggerSound;
  // #2311: a skill check to disable the hazard is By the Horns' trigger, before the check resolves.
  await runReactionHook("onDisableAttempt", { hazardToken, hazardActor, actor, scene: trapScene, skill });
  const result = await roll(hazardActor, actor, skill);
  if (!result) return result;

  if (result.outcome === "criticalFailure") {
    // Same in-flight lock as the walk-over trigger so the two can't both fire.
    if (trapChecksInFlight.has(hazardActor.id)) return result;
    if (hazardActor.getFlag(MODULE_ID, "trapTriggered")) return result;
    trapChecksInFlight.add(hazardActor.id);
    try {
      await hazardActor.setFlag(MODULE_ID, "trapTriggered", true);
      soundTrapTrigger(playTrapSound); // #2234: a critically failed disable fires the trap too
      await markTrapSpent(hazardToken);
      await announce("PF2EDC.Dungeon.Trap.TriggeredChat", {
        name: actor.name,
        trap: hazardActor.name,
        description: descriptionClause(hazardActor),
      });
      const attempterToken = trapScene.tokens.find(
        (t) => t.actor?.id === actor.id,
      );
      if (attempterToken?.object) {
        await trigger(
          hazardActor,
          { actor, token: attempterToken.object },
          { hazardToken, scene: trapScene },
        );
        await joinTriggeredHazard(hazardToken, trapScene, deps); // #2664
      }
    } finally {
      trapChecksInFlight.delete(hazardActor.id);
    }
    return result;
  }

  if (result.disabled) {
    await markTrapSpent(hazardToken);
    await leaveDisabledHazard(hazardToken, trapScene, deps); // #2664
    await runReactionHook("onHazardDisabled", { hazardToken, hazardActor, scene: trapScene }); // #3450: the creatures it set dancing are released
  }
  await announce(
    result.disabled
      ? "PF2EDC.Dungeon.Trap.DisableSuccessChat"
      : "PF2EDC.Dungeon.Trap.DisableFailureChat",
    { name: actor.name, trap: hazardActor.name },
  );
  return result;
}

// --- #136: external agent customization of a trap's narrative flavor ----

/**
 * The trap-tagged hazard `dungeon-scene.mjs`'s `populateSlotTrap` most
 * recently spawned and flagged `trapCustomization: {status: 'pending'}`,
 * or `null` if there's nothing for an external agent to customize right
 * now. The *only* read surface `tools/agent-loop`'s poller uses for this
 * feature — mirrors `dungeon-combat.mjs`'s `getPendingAgentTurn` exactly:
 * a thin, narrow read surface rather than exposing arbitrary script access.
 *
 * Scoped to still-hidden tokens only: `dungeon-scene.mjs`'s
 * `revealSlotTokens` un-hides a room's tokens the moment its own reveal
 * door opens, with no idea any of them might be mid-customization —
 * rather than coordinate that race, a trap simply stops being offered for
 * customization the instant it's actually revealed, so the agent can
 * never rewrite a name/description a player has already seen in chat.
 * Falling back to the un-customized template past that point is exactly
 * the same "unreachable/timed-out agent" fallback #94's combat-AI design
 * already establishes — reached here by construction (nothing ever blocks
 * room reveal on this), not by an explicit timeout.
 *
 * Deliberately narrow about what it hands the agent: the hazard's own
 * name/description/level and the room's terrain tag and party level —
 * never `system.details.disable`/`system.actions`, so a customization
 * response has no way to touch (or even see) the mechanical data #134's
 * engine actually runs.
 */
export function getPendingTrapCustomization(sceneId = canvas?.scene?.id) {
  const scene = game.scenes.get(sceneId);
  if (!scene) return null;
  const token = scene.tokens.find((t) => {
    if (t.hidden !== true) return false;
    return (
      t.actor?.getFlag(MODULE_ID, "trapCustomization")?.status === "pending"
    );
  });
  if (!token?.actor) return null;
  const actor = token.actor;
  const pending = actor.getFlag(MODULE_ID, "trapCustomization");
  return {
    sceneId: scene.id,
    actorId: actor.id,
    name: actor.name,
    // A hazard Actor's own description is a plain string at
    // system.details.description — confirmed live against Scythe Blades —
    // not the {value} wrapper an NPC's own system.details.description
    // uses. Read/written as a bare string throughout this pair for exactly
    // that reason.
    description: actor.system?.details?.description ?? "",
    trapLevel: actor.system?.details?.level?.value ?? null,
    locationTag: pending?.locationTag ?? null,
    partyLevel: pending?.partyLevel ?? null,
  };
}

/**
 * Applies an external agent's customized name/description to a pending
 * trap (or, called with no `name`/`description` at all, just marks it
 * no-longer-pending — the "decline to customize" case a provider can
 * return instead of forcing one). Only ever touches display fields never
 * read by `classifyTrap`/`parseDisableChecks`/`triggerTrap` above — this
 * cannot change a trap's DC, damage, or whether it's automatable, by
 * construction, since it never writes to `system.details.disable` or
 * `system.actions`. See module.mjs's api.applyTrapCustomization.
 *
 * #56: also mirrors the customization onto the room's own persisted `trap`
 * state via `applyTrapRoomState`, using the `sceneId`/`roomId` stashed on
 * the actor's own `trapCustomization` flag at spawn time (dungeon-scene.mjs's
 * `populateSlotTrap`) — read out here *before* the flag gets overwritten to
 * `{status: 'customized'}` below. Without this, the actor.update above was
 * the whole bug: it writes real data onto a hazard Actor spawned with
 * `ownership.default: 0`, which no player-facing surface in this module ever
 * reads, so a customization landed somewhere no player could ever see it.
 */
export async function applyTrapCustomization(
  actorId,
  { name = null, description = null } = {},
) {
  const actor = game.actors.get(actorId);
  if (!actor) return null;
  const { sceneId, roomId } = actor.getFlag(MODULE_ID, "trapCustomization") ?? {};
  const updates = {};
  if (name) updates.name = name;
  if (description) updates["system.details.description"] = description;
  if (Object.keys(updates).length) await actor.update(updates);
  if (sceneId && roomId) {
    await applyTrapRoomState(sceneId, roomId, { name, description });
  }
  await actor.setFlag(MODULE_ID, "trapCustomization", { status: "customized" });
  return { actorId, name: actor.name };
}
