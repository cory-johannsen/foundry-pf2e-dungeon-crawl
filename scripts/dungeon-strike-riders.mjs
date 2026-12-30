/**
 * GM-facing chat reminders for a landed Strike's rider effects and critical
 * specialization (#36) -- chat-reminder-only, deliberately: converting these
 * into real mechanical automation (auto-rolling a Grapple check for `grab`,
 * etc.) is tracked separately in #51, one mechanic at a time starting with
 * Grab.
 *
 * Research behind this file (see the #36 progress comment for the fuller
 * write-up):
 *   - `strike.item.system.attackEffects.value` is a real array of ability
 *     slugs on a strike item (confirmed live against the bestiary mirror --
 *     `grab` alone appears 901 times, plus `improved-grab`, `knockdown`,
 *     `push`, `drain-life`, etc). PF2e's own `Actor#getAttackEffects`
 *     (pf2e.mjs) does something very similar already -- matches each slug
 *     against `(item.slug ?? sluggify(item.name)) === slug` on the actor's
 *     own non-`melee`-type items, falling back to the bestiary-ability-
 *     glossary-srd compendium -- and folds the result into the *attack-roll*
 *     message's own GM-visibility notes, unconditionally (not gated on
 *     hit/outcome). This module's own lookup is independent of that: it's
 *     gated on an actual hit (matching #36's ask), doesn't hit a compendium
 *     (keeps the lookup pure and synchronous), and posts as its own clearly
 *     GM-flagged message rather than relying on players never noticing a
 *     GM-visibility note buried in the public attack card.
 *   - Critical specialization is PF2e's own `CritSpecRuleElement`
 *     (pf2e.mjs, ~line 42704). Confirmed by reading that source directly:
 *     the note it attaches (title `PF2E.Actor.Creature.CriticalSpecialization`,
 *     selector `strike-damage`, outcome `["criticalSuccess"]`) is consumed
 *     by `WeaponDamagePF2e.calculate` and ends up in the **damage** roll
 *     ChatMessage's `flags.pf2e.context.notes` -- NOT the attack-roll
 *     message this module reads `outcome` from. The attack-roll message's
 *     own notes come from a different synthetic entirely
 *     (`extractNotes(actor.synthetics.rollNotes, ...)` plus the
 *     `getAttackEffects` notes above); nothing in that path ever reads
 *     `actor.synthetics.criticalSpecializations`, which is the only place
 *     `CritSpecRuleElement` writes to. #36's own text assumed both landed on
 *     the same message read right after the attack roll -- corrected here
 *     after tracing both code paths, the same kind of assumption-correction
 *     the issue's persistent-damage research already did. Practically: the
 *     rider-effect check runs right after the attack roll (all it needs is
 *     the strike item + actor items), but the critical-specialization check
 *     has to run after `strike.damage()` has created its own message, since
 *     that's the message that actually carries the note. Live verification
 *     against a running world wasn't reachable this session (relay reports
 *     no client registered), so this relies on the static pf2e.mjs source
 *     read above plus unit tests against real bestiary fixture data.
 */
import { rollStatisticForActor, outcomeOfRoll } from "./roll-statistic-for-actor.mjs"; // #2863
import { forcesWriteValue } from "./force-hostility.mjs";
import { conditionValueOf, clumsyToRemove } from "./npc-carry-rider.mjs";
import { carryEntries } from "./npc-carry.mjs"; // #1863
import { sizeRank, actorSizeOf, fallDamage, fallPhrase } from "./area-move.mjs"; // #1863, #1868, #2592
import { catFallReduction } from "./cat-fall.mjs"; // #2592
import { drainBloodRiderHandled } from "./drain-blood-rider.mjs"; // #2369
import { attachRiderHandled } from "./npc-attach.mjs"; // #2738
import { strikeExposureHandled, strikeExposureTable, looksLikeAffliction } from "./strike-exposure-rider.mjs"; // #3665
import { descriptionHash } from "./npc-prose-table.mjs"; // #3665
import { softLandingReduction, landingKinds, landingOccupant } from "./carry-landing.mjs"; // #2220

const CRIT_SPEC_NOTE_TITLE = "PF2E.Actor.Creature.CriticalSpecialization";
import { troopConditions } from "./troop-segments.mjs"; // #3480

/** Same default-mode behavior as pf2e.mjs's own `sluggify()` (camelCase
 * boundary -> hyphen, lowercase, strip apostrophes, collapse anything
 * non-alphanumeric into a single hyphen) -- only needed here as a fallback
 * for an actor item with no `system.slug` at all, same as PF2e's own
 * `getAttackEffects` falls back to `sluggify(item.name)`. */
function slugifyName(name) {
  return String(name ?? "")
    .replace(/([a-z0-9])([A-Z])/g, "$1-$2")
    .toLowerCase()
    .replace(/['’]/g, "")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
}

/** An item's own slug, the same fallback chain #36 describes: a real
 * `system.slug` field first (the common case), a top-level `.slug` (how a
 * live PF2e Item document's own getter exposes it), and finally a
 * slugified name for an item that has neither. */
function itemSlug(item) {
  return item?.system?.slug ?? item?.slug ?? slugifyName(item?.name);
}

/** The actor item carrying rider ability `slug`, or `null`. Deliberately
 * excludes `type === "melee"` items -- a strike's own synthetic melee item
 * can incidentally share its rider's slug (see the "grab" strike whose own
 * `system.slug` is also "grab" in the test fixtures), and matching that
 * would misreport the strike as its own rider ability. PF2e's own
 * `Actor#getAttackEffects` excludes the same type for the same reason. */
function findRiderAbilityItem(slug, actorItems) {
  return (
    actorItems.find(
      (item) => item?.type !== "melee" && itemSlug(item) === slug,
    ) ?? null
  );
}

/**
 * Every rider effect a strike carries, matched against the attacking
 * actor's own items -- pure, so it's testable without a live Foundry strike
 * or actor. `strike` is the `system.actions` entry this module already
 * works with elsewhere (`strike.item.system.attackEffects.value`);
 * `actorItems` is the attacker's `actor.items` (or an equivalent plain
 * array in tests).
 *
 * Returns one entry per slug in `attackEffects.value`, in order:
 *   - `{ slug, found: true, name, description }` when a matching ability
 *     item was found (`description` is that item's own
 *     `system.description.value`, left as HTML -- see this file's header
 *     for why raw HTML rather than stripped text).
 *   - `{ slug, found: false }` when no matching item exists on this actor,
 *     so the GM still gets the slug named rather than nothing at all.
 */
export function extractRiderEffects(strike, actorItems = []) {
  const slugs = strike?.item?.system?.attackEffects?.value ?? [];
  return slugs.map((slug) => {
    const item = findRiderAbilityItem(slug, actorItems);
    if (!item) return { slug, found: false };
    return {
      slug,
      found: true,
      name: item.name,
      description: item.system?.description?.value ?? null,
    };
  });
}

/**
 * The critical-specialization note on a chat message's data, if PF2e's own
 * system already attached one -- pure, testable with a fixture object (no
 * live Foundry message). `messageData` is whatever shape a ChatMessage
 * document's own data exposes (`{ flags: { pf2e: { context: { notes } } } }`
 * -- confirmed against pf2e.mjs, see this file's header). Identified by
 * `title === "PF2E.Actor.Creature.CriticalSpecialization"`, the one literal
 * string `CritSpecRuleElement#getEffect` always uses for it regardless of
 * weapon group or `alternate` mode. Returns `{ title, text }` (both still
 * i18n keys/raw text at this point -- localization is the orchestrator's
 * job, same as PF2e's own `RollNotePF2e#toHTML` localizes at render time)
 * or `null` if this message carries no such note.
 */
export function extractCriticalSpecializationNote(messageData) {
  const notes = messageData?.flags?.pf2e?.context?.notes ?? [];
  const note = notes.find((n) => n?.title === CRIT_SPEC_NOTE_TITLE);
  if (!note) return null;
  return { title: note.title, text: note.text };
}

function escapeHtml(value) {
  return foundry.utils.escapeHTML?.(String(value)) ?? String(value);
}

async function whisperGm(content) {
  const gmIds = ChatMessage.getWhisperRecipients("GM").map((u) => u.id);
  await ChatMessage.create({ content, whisper: gmIds });
}

/**
 * On a hit (`success`/`criticalSuccess`), whispers the GM one reminder
 * listing every rider effect `strike` carries -- a matched ability's name
 * and description, or (per #36) just the bare slug when no matching item
 * was found so the GM isn't left with nothing. Posts nothing when the
 * strike carries no `attackEffects` at all, matching #36's "don't spam
 * empty reminders."
 *
 * Excludes `grab`/`improved-grab`/`tongue-grab` (#51's `GRAB_RIDER_SLUGS`,
 * defined below), `knockdown`/`improved-knockdown` (`KNOCKDOWN_RIDER_SLUGS`),
 * and `push`/`improved-push` (`PUSH_RIDER_SLUGS`): `resolveGrabRider`/
 * `resolveKnockdownRider`/dungeon-combat.mjs's own push resolution now
 * auto-resolve those (and #2369's `resolveDrainBloodRider` the Anophilex's Drain Blood) and whisper their own real result immediately after
 * this call at both call sites -- leaving them in here would whisper a
 * stale "resolve this manually" reminder right next to the actual
 * automated outcome, telling the GM to do work that already happened.
 */
export async function postStrikeRiderReminder(combatant, strike, outcome) {
  if (outcome !== "success" && outcome !== "criticalSuccess") return;
  const found = extractRiderEffects(strike, combatant?.actor?.items ?? []);
  const exposureTable = found.some((rider) => rider.found && looksLikeAffliction(rider.description)) ? await strikeExposureTable() : null; // #3665
  const riders = found.filter(
    (rider) =>
      !GRAB_RIDER_SLUGS.has(rider.slug) &&
      !KNOCKDOWN_RIDER_SLUGS.has(rider.slug) &&
      !PUSH_RIDER_SLUGS.has(rider.slug) &&
      // #2369: the Anophilex's own Drain Blood is resolved by resolveDrainBloodRider right after this call.
      !(rider.found && drainBloodRiderHandled({ name: rider.name, system: { description: { value: rider.description } } }, undefined, strike)) &&
      // #2738: a reviewed Attach is resolved by resolveAttachRider right after this call.
      !(rider.found && attachRiderHandled({ name: rider.name, system: { description: { value: rider.description } } }, undefined, strike)) &&
      // #3665: a reviewed affliction (filth fever) is exposed by resolveStrikeExposureRider once the damage lands.
      !(rider.found && strikeExposureHandled({ name: rider.name, system: { description: { value: rider.description } } }, strike, exposureTable, descriptionHash)),
  );
  if (riders.length === 0) return;

  const attacker = escapeHtml(combatant?.name ?? "Attacker");
  const lines = riders.map((rider) => {
    if (rider.found) {
      return `<p><strong>Rider effect (${attacker}):</strong> ${escapeHtml(rider.name)}</p>${rider.description ?? ""}`;
    }
    return `<p><strong>Rider effect (${attacker}):</strong> ${escapeHtml(rider.slug)} (no matching ability item found on this actor — check its stat block manually)</p>`;
  });
  await whisperGm(lines.join(""));
}

// #1385: the jungle drake's Fangs list `predatory-grab` ("As Grab, but ... carry").
export const GRAB_RIDER_SLUGS = new Set(["grab", "improved-grab", "tongue-grab", "predatory-grab"]);
const KNOCKDOWN_RIDER_SLUGS = new Set(["knockdown", "improved-knockdown"]);
export const PUSH_RIDER_SLUGS = new Set(["push", "improved-push"]);

/**
 * Shared shape behind every #51 mechanized rider so far: on a hit whose
 * strike carries one of `slugs`, rolls the attacker's own Athletics check
 * against the target's `saveKey` DC and, on success, runs `onSuccess`
 * (given the roll's own outcome, `"success"` or `"criticalSuccess"`) --
 * PF2e's real action (Grapple, Trip, Shove, ...) these rider abilities
 * each trigger. `onSuccess` performs whatever that action's real effect is
 * (apply a condition, move a token, ...) and returns a short description
 * used in the GM-whispered result; `label` names the action itself in that
 * same whisper.
 *
 * Only fires on an actual hit (`success`/`criticalSuccess`), matching
 * `postStrikeRiderReminder`'s own gate, and only when both an Athletics
 * statistic (attacker) and the named save DC (target) actually exist -- a
 * creature with no `skills.athletics` (some incorporeal/mindless
 * creatures) or a target with no matching save safely no-ops rather than
 * throwing. No dialog-suppression wrapping here: both call sites
 * (`rollAndApplyStrike`/`rollAndApplyStrikeAtVariant` in
 * dungeon-combat.mjs) already suppress check/damage dialogs for their
 * whole strike sequence before this ever runs -- the same reason
 * `postStrikeRiderReminder`/`drawCriticalCardForStrike` alongside it don't
 * re-wrap either.
 *
 * Exported (not just used internally by `resolveGrabRider`/
 * `resolveKnockdownRider` below) so dungeon-combat.mjs's push resolution
 * can call it directly with a movement `onSuccess` -- pushing a token is
 * combat/pathfinding-coupled enough (reuses `posturePath`/`walkPath`) that
 * it has to live in dungeon-combat.mjs itself rather than importing that
 * machinery into this file, which would create a circular import (this
 * file's own resolvers are already imported the other way, by
 * dungeon-combat.mjs).
 *
 * Returns the triggered action's own outcome (distinct from `outcome`, the
 * Strike's own attack-roll outcome this was gated on), or `null` when
 * nothing was rolled at all.
 */
export async function resolveAthleticsRider(
  combatant,
  target,
  strike,
  outcome,
  { slugs, saveKey, onSuccess, label },
) {
  if (outcome !== "success" && outcome !== "criticalSuccess") return null;
  const riders = extractRiderEffects(strike, combatant?.actor?.items ?? []);
  if (!riders.some((rider) => slugs.has(rider.slug))) return null;

  const athletics = combatant?.actor?.skills?.athletics;
  const dc = target?.actor?.saves?.[saveKey]?.dc?.value;
  if (!athletics || dc == null) return null;

  const athleticsRoll = await rollStatisticForActor(combatant.actor, "skill:athletics", { dc: { value: dc }, createMessage: true }); // #2863
  const rollOutcome = outcomeOfRoll(athleticsRoll);

  const attacker = escapeHtml(combatant?.name ?? "Attacker");
  if (rollOutcome === "success" || rollOutcome === "criticalSuccess") {
    const resultText = await onSuccess(rollOutcome);
    await whisperGm(
      `<p><strong>${label} (${attacker}):</strong> Athletics check succeeded — ${resultText}.</p>`,
    );
  } else {
    await whisperGm(
      `<p><strong>${label} (${attacker}):</strong> Athletics check failed — no effect.</p>`,
    );
  }
  return rollOutcome;
}

/** Wraps a plain condition-application `onSuccess` for `resolveAthleticsRider`
 * -- the shape `resolveGrabRider`/`resolveKnockdownRider` both need, spelled
 * out once. */
function applyConditionOnSuccess(target, conditionSlug, conditionLabel) {
  return async () => {
    await target.actor.increaseCondition(conditionSlug);
    return `target is now ${conditionLabel}`;
  };
}

/**
 * #51's first mechanized rider (of #36's chat-reminder-only set):
 * `grab`/`improved-grab`/`tongue-grab` -> Athletics vs. Fortitude DC ->
 * Grabbed, via `resolveAthleticsRider`. Deliberately a baseline resolution
 * only: `improved-grab`'s "grab a second target simultaneously" / "no hand
 * needs to be free" wording, and `tongue-grab`'s reach/release rules, are
 * NOT modeled -- all three get the same treatment. `knockdown`, `push`,
 * `drain-life` and the rest of #51's slug list are handled elsewhere (or
 * not yet); each is its own follow-up mechanic per that issue's own scope.
 */
export async function resolveGrabRider(combatant, target, strike, outcome, combat = null) {
  const applyGrabbed = applyConditionOnSuccess(target, "grabbed", "Grabbed");
  return resolveAthleticsRider(combatant, target, strike, outcome, {
    slugs: GRAB_RIDER_SLUGS,
    saveKey: "fortitude",
    onSuccess: async (rollOutcome) => {
      const text = await applyGrabbed(rollOutcome);
      // #933: who grabbed whom, and with which body part (the Strike the
      // Grab rides on -- "has a creature Grabbed with its talons").
      if (combat) {
        await recordGrab(combat, combatant, target, {
          limb: strike?.item?.slug ?? strike?.slug ?? strike?.label ?? null,
          single: false, // #1917: a hold belongs to a limb, so a free limb adds a captive
          holdsByLimb: true,
          condition: "grabbed",
        });
      }
      return text;
    },
    label: "Grapple",
  });
}

/**
 * #1863: the Pagulin's Tail Impalement, a passive Strike rider ("A creature hit by a pagulin's tail
 * becomes impaled ... The creature becomes Grabbed ... Large and larger creatures are immune").
 * Hook point: both Strike resolvers in dungeon-combat.mjs (`rollAndApplyStrike`,
 * `rollAndApplyStrikeAtVariant`) call `resolveTailImpalement` right after `resolveGrabRider`, with the
 * attacker, target, Strike and the final outcome. Runs only for a hit by the Strike whose slug or
 * label equals the reviewed row's `strikeLimb`, on a row the attacker holds with an unchanged text
 * (`carryEntries`), while no creature is impaled, and on a target whose size is readable and below
 * `immuneAtSizeOrLarger`. Never throws. Returns `{ impaled, note }`.
 */
export async function applyTailImpale({ combat, attacker, target, strike, outcome, table } = {}) {
  const none = { impaled: false, note: null };
  try {
    if (outcome !== "success" && outcome !== "criticalSuccess") return none;
    if (!combat || !attacker?.id || !target?.id || !target.actor || target.isDefeated) return none;
    const limb = String(strike?.item?.slug ?? strike?.slug ?? strike?.label ?? "").toLowerCase();
    const entry = carryEntries(attacker.actor, table).find((e) => e.impale?.trigger === "strikeHit" && e.impale.strikeLimb === limb);
    if (!entry) return none;
    if (carrierHasImpaled(combat, attacker.id)) return none;
    const size = actorSizeOf(target.actor);
    if (size === null) return none; // fail closed: an unreadable size cannot be shown to be below the immunity
    const immuneAt = entry.impale.immuneAtSizeOrLarger;
    if (immuneAt && sizeRank(size) >= sizeRank(immuneAt)) return none;
    await target.actor.increaseCondition("grabbed");
    if (!actorHasAnyCondition(target.actor, GRAB_CONDITION_SLUGS)) return none; // immune: no half record
    await recordGrab(combat, attacker, target, { limb, escapeDc: entry.impale.escapeDC ?? null, impaled: true, single: false, condition: "grabbed" });
    return { impaled: true, note: `${target.name ?? "target"} is impaled on ${attacker.name ?? "the attacker"}'s ${limb} and Grabbed` };
  } catch (err) {
    console.error(`${MODULE_ID} | #1863: tail impalement failed:`, err?.message ?? err);
    return none;
  }
}

/** #1863: the post-hit call (see applyTailImpale): impales, then whispers the GM the result. Never throws. */
export async function resolveTailImpalement(combatant, target, strike, outcome, combat, table) {
  const result = await applyTailImpale({ combat, attacker: combatant, target, strike, outcome, table });
  if (result.note) {
    try {
      await whisperGm(`<p><strong>Tail Impalement (${escapeHtml(combatant?.name ?? "Attacker")}):</strong> ${escapeHtml(result.note)}; it is carried along when the attacker moves and escapes as normal.</p>`);
    } catch (err) {
      console.error(`${MODULE_ID} | #1863: posting the impalement note failed:`, err?.message ?? err);
    }
  }
  return result;
}

// --- #933: grab-state tracking ------------------------------------------

const GRABS_FLAG = "grabs";
const MODULE_ID = "pf2e-dungeon-crawl";

/** The `grabbed`/`restrained` conditions a grab can leave on its target --
 * the abilities that need "a creature it has Grabbed" accept either
 * (Restrained overrides Grabbed; Constrict's glossary names both). */
export const GRAB_CONDITION_SLUGS = Object.freeze(["grabbed", "restrained"]);

function actorHasAnyCondition(actor, slugs) {
  const conditions = troopConditions(actor);
  return conditions.some((c) => slugs.includes(c?.slug));
}

/** #1385: writes the grab map. Foundry's setFlag MERGES plain objects, so a
 * record that ended (or an optional field a new record omits, such as
 * `carry`) must go out as a `-=key` deletion marker or it stays stored; this
 * is the module's `forcesWriteValue` convention (#1444). #1865: this is also
 * how an old flat record's keys go out when the first write converts it. */
async function writeGrabs(combat, next) {
  await combat.setFlag(MODULE_ID, GRABS_FLAG, forcesWriteValue(readGrabs(combat), next));
}

function readGrabs(combat) {
  const stored = combat?.getFlag?.(MODULE_ID, GRABS_FLAG);
  return stored && typeof stored === "object" && !Array.isArray(stored) ? stored : {};
}

/**
 * #1865: a grabber's stored record as a list, `{ targets: entry[] }` (entry =
 * `{ targetId, targetActorUuid, limb, round, escapeDc?, expiresOnGrabberTurn?, carry? }`).
 * Pure. Nothing or a malformed value gives no targets; an old flat record (it has
 * a `targetId`) reads as a list of one, so a live combat needs no migration; a list
 * record is returned with any entry that has no `targetId` dropped.
 */
export function normalizeGrabRecord(stored) {
  if (!stored || typeof stored !== "object" || Array.isArray(stored)) return { targets: [] };
  if (Array.isArray(stored.targets)) {
    return { targets: stored.targets.filter((e) => e && typeof e === "object" && e.targetId != null) };
  }
  if (stored.targetId != null) return { targets: [stored] };
  return { targets: [] };
}

/** #1865: `grabberId`'s entries (the list form), possibly none. */
export function grabEntriesOf(combat, grabberId) {
  return normalizeGrabRecord(readGrabs(combat)[grabberId]).targets;
}

/** #1865: the grab map with `grabberId`'s list replaced by `entries` (the key goes when the list is empty). */
function withEntries(grabs, grabberId, entries) {
  const { [grabberId]: _old, ...rest } = grabs;
  return entries.length ? { ...rest, [grabberId]: { targets: entries } } : rest;
}

/**
 * #933: records that `grabber` (a combatant) has `target` (a combatant)
 * Grabbed/Restrained -- PF2e's own `increaseCondition("grabbed")` carries
 * no origin, and the grab follow-up abilities (Wrestle, Death Roll, Gnaw,
 * Constrict) all need to know who holds whom. #1865: a grabber's record is a
 * list of targets; `single` (the default) keeps today's one-creature rule (a
 * different target replaces the record), `single: false` adds an entry (or
 * refreshes the matching one). On the Combat document so it ends with the fight. `limb` is the body part the grab was made
 * with (the Grab rider's Strike), or null (the Grapple action). #1863: `impaled`
 * marks an Impaling Charge / Tail Impalement grab: it has no expiry, may carry its own `escapeDc`
 * (Cuetzmonquali's 40; none means the grabber's Athletics DC), and a re-record of the same target keeps both.
 * #1917: `condition` ("grabbed" | "restrained") is the condition the grab applied, stored on the entry so `endHold` removes
 * exactly that one; a re-record without it keeps the stored one. `holdsByLimb` makes the hold belong to its `limb`: a free
 * limb adds a captive, an occupied limb releases the creature it held (see `storeGrab`).
 */
export async function recordGrab(combat, grabber, target, { limb = null, expiresOnGrabberTurn = false, escapeDc = null, single = true, impaled = false, holdsByLimb = false, condition = null } = {}) {
  await storeGrab(combat, grabber, target, { limb, expiresOnGrabberTurn, escapeDc, single, impaled, holdsByLimb, condition });
  if (!combat || !grabber?.id || !target?.id) return;
  // #1030: observers (Liberating Step's grab trigger) run once the record is
  // stored, each isolated; they never change this function's result.
  for (const observer of [...grabObservers]) {
    try {
      await observer(combat, grabber, target);
    } catch (err) {
      console.error(`${MODULE_ID} | #1030: grab observer failed:`, err?.message ?? err);
    }
  }
}

const grabObservers = new Set();

/**
 * #1030: registers an async `(combat, grabber, target) => void` observer that
 * `recordGrab` awaits after storing a record (the champion reaction
 * Liberating Step reacts to "an enemy grabs or restrains your ally"). Returns
 * an unsubscribe function. A registry rather than an import so this file does
 * not depend on the combat code.
 */
export function onGrabRecorded(fn) {
  grabObservers.add(fn);
  return () => {
    grabObservers.delete(fn);
  };
}

async function storeGrab(combat, grabber, target, { limb, expiresOnGrabberTurn, escapeDc, single = true, impaled = false, holdsByLimb = false, condition = null }) {
  if (!combat || !grabber?.id || !target?.id) return;
  const grabs = readGrabs(combat);
  const entries = grabEntriesOf(combat, grabber.id);
  // #1038: a grab that ends at the start of the grabber's next turn (Impaling
  // Charge) keeps its expiry when the same grabber re-records it on the same
  // target ("can't Grapple to extend the duration of this grab").
  const previous = entries.find((e) => e.targetId === target.id);
  const keepsExpiry = previous?.expiresOnGrabberTurn === true && !impaled; // #1863: an explicit impale replaces a timed grab
  // #1385: a re-Grab of the creature already being carried keeps its carry block.
  const keepsCarry = previous?.carry;
  // #1863: an impaled grab (no expiry) keeps its flag and Escape DC through a re-record of the same target.
  const keepsImpaled = previous?.impaled === true && !expiresOnGrabberTurn;
  const impaledDc = keepsImpaled ? previous.escapeDc : escapeDc;
  const heldCondition = condition ?? previous?.condition ?? null; // #1917: what the grab applied, for endHold
  const entry = {
    targetId: target.id,
    targetActorUuid: target.actor?.uuid ?? null,
    limb: limb ? String(limb).toLowerCase() : null,
    round: keepsExpiry ? (previous.round ?? 0) : (combat.round ?? 0),
    ...(expiresOnGrabberTurn || keepsExpiry ? { expiresOnGrabberTurn: true, escapeDc: keepsExpiry ? previous.escapeDc ?? null : escapeDc } : {}),
    ...((impaled || keepsImpaled) && !(expiresOnGrabberTurn || keepsExpiry)
      ? { impaled: true, ...(Number.isFinite(impaledDc) && impaledDc > 0 ? { escapeDc: impaledDc } : {}) }
      : {}),
    ...(keepsCarry ? { carry: previous.carry } : {}),
    ...(heldCondition ? { condition: heldCondition } : {}),
  };
  let next;
  if (single || holdsByLimb) {
    // #1907: grabbing a different creature while carrying the first settles the
    // old carry block (captive elevation, module-applied Encumbered) before the
    // new record replaces it; settleCarry isolates each step.
    // #2213: an impaled creature is held without the grabber's limb ("the claws become free to Grab other creatures"), so
    // another single-creature Grab never drops it; the newest grab is read first.
    // #1917: a hold belongs to a limb. Only the creature held by the SAME limb is replaced (a limb-less Grapple replaces only
    // limb-less holds); the other limbs' captives stay, and the replaced creature is released through endHold.
    const slot = entry.limb;
    const replaced = entries.filter((e) => e.targetId !== target.id && e.impaled !== true && (slot ? e.limb === slot : e.limb == null));
    const kept = entries.filter((e) => e.targetId !== target.id && !replaced.includes(e));
    next = holdsByLimb ? (previous ? entries.filter((e) => !replaced.includes(e)).map((e) => (e === previous ? entry : e)) : [...kept, entry]) : [entry, ...kept];
    await writeGrabs(combat, withEntries(grabs, grabber.id, next));
    for (const old of replaced) await endHold(combat, grabber.id, old);
    return;
  }
  next = previous ? entries.map((e) => (e === previous ? entry : e)) : [...entries, entry];
  await writeGrabs(combat, withEntries(grabs, grabber.id, next));
}

/**
 * #2213: Diabolic Impalement converts a creature the grabber already holds into an impaled one, in place: the entry's limb is
 * cleared (the claw is free to Grab again), it is marked `impaled` and gets `escapeDc` (a positive number; none leaves the
 * grabber's Athletics DC to apply, as the other impale rows do). Round, expiry and the carry block are untouched, so the creature
 * keeps moving with the grabber. True when the entry was converted; false for a creature not held, or on a failed write (logged).
 */
export async function convertToImpaled(combat, grabberId, targetId, { escapeDc = null } = {}) {
  try {
    if (!combat || !grabberId || !targetId) return false;
    const entries = grabEntriesOf(combat, grabberId);
    const entry = entries.find((e) => e.targetId === targetId);
    if (!entry) return false;
    const converted = { ...entry, limb: null, impaled: true };
    if (Number.isFinite(escapeDc) && escapeDc > 0) converted.escapeDc = escapeDc;
    await writeGrabs(combat, withEntries(readGrabs(combat), grabberId, entries.map((e) => (e === entry ? converted : e))));
    return true;
  } catch (err) {
    console.error(`${MODULE_ID} | #2213: converting a grab to an impaling one failed:`, err?.message ?? err);
    return false;
  }
}

/** #1863: whether a grab entry is an impaling one (Impaling Charge, Tail Impalement). */
export function isImpaled(record) {
  return record?.impaled === true;
}

/**
 * #1863: whether `carrierId` really has a creature impaled right now: an `impaled` entry whose target is
 * in the combat, alive and still Grabbed/Restrained (a stale entry a cleanup path missed never blocks a new
 * impale). The "doesn't have a creature impaled" gate of Impaling Charge. Pure; never throws.
 */
export function carrierHasImpaled(combat, carrierId) {
  try {
    const combatants = Array.from(combat?.combatants ?? []);
    return grabEntriesOf(combat, carrierId).some((entry) => {
      if (!isImpaled(entry)) return false;
      const target = combatants.find((c) => c.id === entry.targetId);
      return !!target && !target.isDefeated && !!target.actor && actorHasAnyCondition(target.actor, GRAB_CONDITION_SLUGS);
    });
  } catch {
    return false;
  }
}

/**
 * #1385: merges a `carry` block `{ mode, restoreElevation, encumberedApplied, clumsyApplied? }`
 * into `grabberId`'s entry for `targetId` (default: the first entry): the grabber is carrying the creature along with
 * its moves. `restoreElevation` is the elevation the carried token gets back
 * when the carry ends; `encumberedApplied` says the module (not the actor's
 * own state) put Encumbered on the carrier, so only then is it removed. #1862: `clumsyApplied` `{ slug, value }` is the
 * Clumsy a carry rider added to the captive; it comes off when the record ends.
 * #1865: `encumbering` marks an entry that itself needs the Encumbered the module applied.
 * No record, no change. Never throws.
 */
export async function setGrabCarry(combat, grabberId, carry, { targetId = null } = {}) {
  try {
    const entries = grabEntriesOf(combat, grabberId);
    const entry = targetId == null ? entries[0] : entries.find((e) => e.targetId === targetId);
    if (!entry) return;
    const next = entries.map((e) => (e === entry ? { ...entry, carry: { ...(entry.carry ?? {}), ...carry } } : e));
    await writeGrabs(combat, withEntries(readGrabs(combat), grabberId, next));
  } catch (err) {
    console.error(`${MODULE_ID} | #1385: recording a carry failed:`, err?.message ?? err);
  }
}

/**
 * #1868: the distance (feet) a carried creature falls when its grab ends: the positive difference
 * between its current elevation and the elevation it gets back, only when both are finite numbers
 * and it is more than 5 ft (pf2e Falling: "more than 5 feet"). Anything else is 0. Pure.
 */
export function carryFall(currentElevation, restoreElevation) {
  if (!Number.isFinite(currentElevation) || !Number.isFinite(restoreElevation)) return 0;
  const feet = currentElevation - restoreElevation;
  return feet > 5 ? feet : 0;
}

let carryFallApplier = null;

/**
 * #1868: registers the async `(combat, captiveCombatant, fall, { feet }) => void` that applies a
 * carried creature's fall damage and Prone (`null` clears it). A registry rather than an import so
 * this file does not depend on the combat code (same pattern as `onGrabRecorded`).
 */
export function setCarryFallApplier(fn) {
  carryFallApplier = typeof fn === "function" ? fn : null;
}

let carryLandingApplier = null;

/**
 * #2220: registers the async `(combat, faller, occupant, fall) => void` that runs the DC 15 Reflex save and
 * damage for a creature a released carried creature lands on (`null` clears it). Same registry pattern as
 * `setCarryFallApplier`: this file does not import combat code. It throws when it cannot resolve the save.
 */
export function setCarryLandingApplier(fn) {
  carryLandingApplier = typeof fn === "function" ? fn : null;
}

/** #1868: applies the base fall of a carried creature set down `feet` above where it lands, and returns the
 * `fall` it computed (#2220 needs its damage). #2220: a water landing adds 20 ft to the reduction (pf2e Falling:
 * "as though the fall were 20 feet shorter"). Isolated: a failure is logged, the GM is told to resolve it by
 * hand, and the release is never undone. */
async function applyCarryFall(combat, captive, feet, { soft = 0 } = {}) {
  // #2592: Cat Fall shortens the fall (or lands the faller on its feet); an unreadable actor falls normally.
  const cat = catFallReduction(captive?.actor);
  const adjust = soft ? { ...cat, reduction: (cat?.reduction ?? 0) + soft } : cat;
  const fall = fallDamage(feet, adjust);
  const name = captive?.name ?? "A creature";
  const catPhrase = fallPhrase(feet, cat);
  const phrase = soft ? `${catPhrase} (soft landing: water, fall reduced by ${soft} ft)` : catPhrase;
  if (!fall.damage) {
    // A fall Cat Fall or water cancelled is told to the GM; a fall that never hurt stays silent as before.
    if (soft || phrase !== `falls ${feet} ft`) {
      try {
        await whisperGm(`<p>${escapeHtml(name)} ${phrase}: no damage.</p>`);
      } catch (noteErr) {
        console.error(`${MODULE_ID} | #2592: posting the GM note failed:`, noteErr?.message ?? noteErr);
      }
    }
    return fall;
  }
  try {
    if (!carryFallApplier) throw new Error("no fall applier registered");
    await carryFallApplier(combat, captive, fall, { feet });
    await whisperGm(`<p>${escapeHtml(name)} ${phrase}: ${fall.damage} bludgeoning damage and lands Prone.</p>`);
  } catch (err) {
    console.error(`${MODULE_ID} | #1868: applying ${name}'s fall failed:`, err?.message ?? err);
    try {
      await whisperGm(`<p>${escapeHtml(name)} ${phrase} (${fall.damage} bludgeoning damage and Prone) -- resolve by hand.</p>`);
    } catch (noteErr) {
      console.error(`${MODULE_ID} | #1868: posting the GM note failed:`, noteErr?.message ?? noteErr);
    }
  }
  return fall;
}

/** #2220: a creature on the landing square makes a DC 15 Reflex save and takes bludgeoning damage by degree
 * of the faller's fall damage (pf2e Falling on a Creature). Isolated like the fall itself. */
async function applyCarryLanding(combat, faller, carrierId, elevation, fall) {
  if (!(fall?.damage > 0)) return;
  const occupant = landingOccupant(combat, faller, carrierId, elevation);
  if (!occupant) return;
  const names = `${escapeHtml(occupant.name ?? "A creature")} is landed on by ${escapeHtml(faller?.name ?? "a creature")} (${fall.damage} fall damage)`;
  try {
    if (!carryLandingApplier) throw new Error("no landing applier registered");
    await carryLandingApplier(combat, faller, occupant, fall);
  } catch (err) {
    console.error(`${MODULE_ID} | #2220: landing on ${occupant.name} failed:`, err?.message ?? err);
    try {
      await whisperGm(`<p>${names}: DC 15 Reflex save, bludgeoning damage by degree (critical success none, success a quarter, failure half, critical failure the full amount) -- resolve by hand.</p>`);
    } catch (noteErr) {
      console.error(`${MODULE_ID} | #2220: posting the GM note failed:`, noteErr?.message ?? noteErr);
    }
  }
}

/**
 * #1385: undoes what a carry did when its grab record ends, every step
 * isolated: the carried token gets its elevation back (unless the captive is
 * the one that left the fight), and Encumbered comes off the carrier when the
 * module applied it. A record without a carry block does nothing. `record` is
 * the one entry that ended. #1865: Encumbered stays while another entry the grabber still holds
 * needs it (`carry.encumbering`); when none does, it comes off and the remaining entries' marker is cleared.
 */
async function settleCarry(combat, grabberId, record, { restoreCaptive = true } = {}) {
  const carry = record?.carry;
  if (!carry) return;
  const find = (id) => Array.from(combat?.combatants ?? []).find((c) => c.id === id);
  if (restoreCaptive && Number.isFinite(carry.restoreElevation)) {
    const captive = find(record.targetId);
    // #1868: read where the token is BEFORE it is put back; the difference is the fall.
    const feet = carryFall(captive?.token?.elevation, carry.restoreElevation);
    try {
      await captive?.token?.update?.({ elevation: carry.restoreElevation });
    } catch (err) {
      console.error(`${MODULE_ID} | #1385: restoring the carried token's elevation failed:`, err?.message ?? err);
    }
    if (feet > 0) {
      // #2220: water at the landing square (read at the restore elevation) shortens the fall, then a creature
      // on the square is landed on with the faller's computed damage.
      const soft = softLandingReduction(landingKinds(combat?.scene, captive?.token, carry.restoreElevation));
      const fall = await applyCarryFall(combat, captive, feet, { soft });
      await applyCarryLanding(combat, captive, grabberId, carry.restoreElevation, fall);
    }
  }
  if (carry.encumberedApplied) {
    try {
      const remaining = grabEntriesOf(combat, grabberId);
      if (!remaining.some((e) => e.carry?.encumbering === true)) {
        const actor = find(grabberId)?.actor;
        if (actorHasAnyCondition(actor, ["encumbered"])) await actor.decreaseCondition?.("encumbered", { forceRemove: true });
        // The marker says the module applied it; it no longer does, so the others stop claiming it.
        const cleared = remaining.map((e) => (e.carry?.encumberedApplied ? { ...e, carry: { ...e.carry, encumberedApplied: false } } : e));
        if (cleared.some((e, i) => e !== remaining[i])) await writeGrabs(combat, withEntries(readGrabs(combat), grabberId, cleared));
      }
    } catch (err) {
      console.error(`${MODULE_ID} | #1385: removing Encumbered failed:`, err?.message ?? err);
    }
  }
  // #1862: the Clumsy a carry rider (Rough Rampage) put on the captive lasts "until it Escapes",
  // i.e. until this record ends. Only the amount the module added comes off, never more than is there.
  const clumsy = carry.clumsyApplied;
  if (clumsy?.slug) {
    try {
      const actor = find(record.targetId)?.actor;
      const current = conditionValueOf(actor, clumsy.slug);
      const remove = clumsyToRemove(current, clumsy.value);
      if (remove >= current && remove > 0) await actor.decreaseCondition?.(clumsy.slug, { forceRemove: true });
      else for (let i = 0; i < remove; i++) await actor.decreaseCondition?.(clumsy.slug);
    } catch (err) {
      console.error(`${MODULE_ID} | #1862: removing the carry rider's ${clumsy.slug} failed:`, err?.message ?? err);
    }
  }
}

/**
 * #1917: the one release helper. Ends `entry` (one of `grabberId`'s holds): removes it from the grabber's list, settles its
 * carry block (`settleCarry`), and removes the condition the grab applied (`entry.condition`; an entry written before the
 * field existed means both Grabbed and Restrained) from the captive, unless another grabber's record still holds that
 * captive. Off-Guard and Immobilized leave with the native condition. `removeCondition: false` drops the record only (the
 * condition is already gone or the captive is); `restoreCaptive: false` leaves the captive token where it is (it left the
 * fight). An entry already gone from the list is still settled and released. True when the hold was ended; never throws.
 */
export async function endHold(combat, grabberId, entry, { restoreCaptive = true, removeCondition = true } = {}) {
  try {
    if (!combat || !grabberId || !entry || entry.targetId == null) return false;
    const entries = grabEntriesOf(combat, grabberId);
    const live = entries.find((e) => e.targetId === entry.targetId);
    if (live) await writeGrabs(combat, withEntries(readGrabs(combat), grabberId, entries.filter((e) => e !== live)));
    await settleCarry(combat, grabberId, live ?? entry, { restoreCaptive });
    if (removeCondition) await removeHeldCondition(combat, entry);
    return true;
  } catch (err) {
    console.error(`${MODULE_ID} | #1917: ending a hold failed:`, err?.message ?? err);
    return false;
  }
}

/** #1917: removes the condition `entry`'s grab applied from its captive, unless another record still holds the captive. */
async function removeHeldCondition(combat, entry) {
  const heldElsewhere = Object.keys(readGrabs(combat)).some((gid) => grabEntriesOf(combat, gid).some((e) => e.targetId === entry.targetId));
  if (heldElsewhere) return;
  const target = Array.from(combat.combatants ?? []).find((c) => c.id === entry.targetId);
  const slugs = entry.condition && GRAB_CONDITION_SLUGS.includes(entry.condition) ? [entry.condition] : GRAB_CONDITION_SLUGS;
  for (const slug of slugs) {
    if (actorHasAnyCondition(target?.actor, [slug])) await target.actor.decreaseCondition?.(slug, { forceRemove: true });
  }
}

/** #933: forgets `grabberId`'s grab record (no condition change). #1865: with
 * `targetId`, only that entry; without, every entry (today's meaning). */
export async function clearGrab(combat, grabberId, { targetId = null } = {}) {
  const grabs = readGrabs(combat);
  if (!(grabberId in grabs)) return;
  const entries = grabEntriesOf(combat, grabberId);
  const removed = targetId == null ? entries : entries.filter((e) => e.targetId === targetId);
  const kept = entries.filter((e) => !removed.includes(e));
  if (!removed.length && entries.length) return;
  await writeGrabs(combat, withEntries(grabs, grabberId, kept));
  for (const entry of removed) await settleCarry(combat, grabberId, entry);
}

/** #933: forgets every grab record that involves `combatantId` as grabber
 * or target -- that creature was defeated or left the fight. #1865: a defeated
 * carrier loses its whole list; a defeated target only its own entry. #1917: returns `[{ grabberId, entry }]` for the holds a
 * defeated grabber released (none otherwise). */
export async function clearGrabsInvolving(combat, combatantId) {
  const grabs = readGrabs(combat);
  let next = grabs;
  const ended = [];
  for (const grabberId of Object.keys(grabs)) {
    const entries = grabEntriesOf(combat, grabberId);
    const removed = grabberId === combatantId ? entries : entries.filter((e) => e.targetId === combatantId);
    if (!removed.length && entries.length) continue;
    next = withEntries(next, grabberId, entries.filter((e) => !removed.includes(e)));
    for (const entry of removed) ended.push([grabberId, entry]);
  }
  if (next === grabs) return [];
  await writeGrabs(combat, next);
  // #1385: a carried grab ends with the fight's loss of either party.
  // #1917: a defeated GRABBER ends each hold through endHold, so the condition it applied goes unless another grabber holds the
  // captive (the seam #2805 reuses); a defeated TARGET only drops its own entry (it is gone: no condition to remove).
  const released = [];
  for (const [grabberId, entry] of ended) {
    if (grabberId === combatantId) {
      await endHold(combat, grabberId, entry);
      released.push({ grabberId, entry });
    } else {
      await endHold(combat, grabberId, entry, { restoreCaptive: entry?.targetId !== combatantId, removeCondition: false });
    }
  }
  return released;
}

/** #933: the raw grab record for `grabberId`, or null. #1865: the FIRST entry of
 * its list (flat-shaped, so every single-grab caller is unchanged);
 * the list readers are `grabEntriesOf` and `currentGrabTargets`. */
export function grabRecordOf(combat, grabberId) {
  return grabEntriesOf(combat, grabberId)[0] ?? null;
}

/**
 * #1865: every creature `grabber` really holds right now, `[{ record, target }]`
 * in list order: the entry's target is in the combat, alive, and still carries
 * Grabbed/Restrained (a stale entry a cleanup path missed never counts). Empty
 * when the grabber is defeated or holds nothing.
 */
export function currentGrabTargets(combat, grabber) {
  if (!combat || !grabber || grabber.isDefeated) return [];
  const combatants = Array.from(combat.combatants ?? []);
  const live = [];
  for (const entry of grabEntriesOf(combat, grabber.id)) {
    const target = combatants.find((c) => c.id === entry.targetId);
    if (!target || target.isDefeated || !target.actor) continue;
    if (!actorHasAnyCondition(target.actor, GRAB_CONDITION_SLUGS)) continue;
    live.push({ record: entry, target });
  }
  return live;
}

/**
 * #933: the creature `grabber` really has Grabbed/Restrained right now --
 * `{ record, target }` -- or null when the record is missing or stale: the
 * target left the combat or was defeated, the grabber was defeated, or the
 * target no longer carries Grabbed/Restrained. Every grab follow-up reads
 * through this, so a record a cleanup path missed can never unlock one.
 * #1865: the first live entry of the list.
 */
export function currentGrabTarget(combat, grabber) {
  return currentGrabTargets(combat, grabber)[0] ?? null;
}

/**
 * #933: RAW (Player Core, Grapple; the Grab glossary): the creature stays
 * grabbed "unless you move" -- when the grabber moves, the grab ends. Removes
 * the Grabbed/Restrained the module applied and forgets the record. Also the
 * "it releases the creature" of Death Roll's failure. #1385: a carried grab's block is settled by `clearGrab` (elevation restored, module-applied Encumbered removed).
 * #1865: `targetId` releases that creature only; without it every held creature goes (today's meaning). Never throws.
 */
export async function releaseGrab(combat, grabber, { targetId = null } = {}) {
  try {
    const entries = grabEntriesOf(combat, grabber?.id).filter((e) => targetId == null || e.targetId === targetId);
    if (!entries.length) return false;
    for (const entry of entries) await endHold(combat, grabber.id, entry); // #1917: record, carry block and the condition it applied
    return true;
  } catch (err) {
    console.error(`${MODULE_ID} | #933: releasing a grab failed:`, err?.message);
    return false;
  }
}

/**
 * #933: `deleteItem` hook body -- when a Grabbed/Restrained condition leaves
 * an actor (it Escaped, the GM removed it, a release), every grab record
 * that targets that actor in any combat is forgotten, unless the actor still
 * carries the other grab condition. Active GM only (`isGm`). #1865: only the entry
 * naming that actor goes; a grabber's other captives stay held. Never throws.
 */
export async function handleGrabConditionRemoved(item, { combats = [], isGm = true } = {}) {
  try {
    if (!isGm) return;
    if (item?.type !== "condition" || !GRAB_CONDITION_SLUGS.includes(item.slug)) return;
    const actor = item.actor ?? item.parent;
    if (!actor || actorHasAnyCondition(actor, GRAB_CONDITION_SLUGS)) return;
    for (const combat of combats) {
      for (const grabberId of Object.keys(readGrabs(combat))) {
        for (const record of grabEntriesOf(combat, grabberId)) {
          const target = Array.from(combat.combatants ?? []).find((c) => c.id === record?.targetId);
          const sameActor =
            (record?.targetActorUuid && record.targetActorUuid === actor.uuid) || target?.actor === actor;
          if (sameActor) await endHold(combat, grabberId, record, { removeCondition: false }); // #1917: the condition is already gone
        }
      }
    }
  } catch (err) {
    console.error(`${MODULE_ID} | #933: grab-condition cleanup failed:`, err?.message);
  }
}

/** #2805: the release line, one per released captive. Names are HTML-escaped. */
export function releaseLine(victimName, grabberName) {
  return `<p>${escapeHtml(victimName)} is released: ${escapeHtml(grabberName)} can no longer hold it.</p>`;
}

const publicChat = (content) => globalThis.ChatMessage?.create?.({ content });

/** #2805: posts `releaseLine` for each `{ grabberId, entry }` (the shape `clearGrabsInvolving` returns) through `announce(html)`; `names` maps an id already gone from the combat to its name. Never throws. */
export async function announceReleased(combat, released, { announce = publicChat, names = {} } = {}) {
  for (const { grabberId, entry } of Array.isArray(released) ? released : []) {
    try {
      const nameOf = (id) => names[id] ?? Array.from(combat?.combatants ?? []).find((c) => c.id === id)?.name ?? "A creature";
      await announce(releaseLine(nameOf(entry?.targetId), nameOf(grabberId)));
    } catch (err) {
      console.error(`${MODULE_ID} | #2805: announcing a release failed:`, err?.message ?? err);
    }
  }
}

const releasing = new Map();

/**
 * #2805: ends every hold `combatant` (a grabber) has, posting one line per captive, and returns how many were released. A defeat
 * fires several triggers at once (the defeat path, `updateCombatant`, the Unconscious condition): a release already running for the
 * same grabber is joined, not repeated, so no line posts twice. A deleted captive only drops its own entry (no condition, no line).
 * `kind` "left" also settles the combatant as a captive (`clearGrabsInvolving`); "held" only releases what it holds.
 */
export async function releaseGrabsOf(combat, combatant, { announce, kind = "left" } = {}) {
  const key = `${combat?.id}:${combatant?.id}`;
  if (releasing.has(key)) {
    await releasing.get(key);
    return 0;
  }
  const run = (async () => {
    const names = { [combatant.id]: combatant.name };
    const sink = { ...(announce ? { announce } : {}), names };
    if (kind === "left") {
      const released = await clearGrabsInvolving(combat, combatant.id);
      await announceReleased(combat, released, sink);
      return released.length;
    }
    const released = [];
    for (const entry of grabEntriesOf(combat, combatant.id)) {
      if (await endHold(combat, combatant.id, entry)) released.push({ grabberId: combatant.id, entry });
    }
    await announceReleased(combat, released, sink);
    return released.length;
  })();
  releasing.set(key, run);
  try {
    return await run;
  } finally {
    releasing.delete(key);
  }
}

/**
 * #2805 (owner ruling 2026-12-19): a grabber that gains Unconscious can no longer hold, so every creature it holds is released
 * (`endHold`: the record, the carry block and the condition the grab applied unless another grabber still holds the captive). Only
 * Unconscious triggers it: Paralyzed, Stunned and every other condition do not, and a grabber that wakes does not get its hold back.
 * `createItem` hook body; active GM only; never throws; returns the number of captives released.
 */
export async function handleGrabberUnconscious(item, { combats = globalThis.game?.combats?.contents ?? globalThis.game?.combats, isGm = globalThis.game?.user?.isGM, announce } = {}) {
  try {
    if (!isGm || item?.type !== "condition" || item.slug !== "unconscious") return 0;
    const actor = item.actor ?? item.parent;
    if (!actor) return 0;
    let released = 0;
    for (const combat of Array.from(combats ?? [])) {
      for (const combatant of Array.from(combat?.combatants ?? [])) {
        if (combatant.actor !== actor && !(actor.uuid && combatant.actor?.uuid === actor.uuid)) continue;
        released += await releaseGrabsOf(combat, combatant, { announce, kind: "held" });
      }
    }
    return released;
  } catch (err) {
    console.error(`${MODULE_ID} | #2805: releasing on Unconscious failed:`, err?.message ?? err);
    return 0;
  }
}

/**
 * #2805: `deleteCombatant` hook body. A grabber deleted from the combat releases every captive (through `clearGrabsInvolving`, so a
 * deleted captive only drops its own entry); one release line per captive. Active GM only; never throws.
 */
export async function handleGrabberLeftCombat(combatant, { isGm = globalThis.game?.user?.isGM, announce } = {}) {
  try {
    if (!isGm || !combatant?.id) return;
    const combat = combatant.parent ?? combatant.combat;
    if (!combat || typeof combat.setFlag !== "function") return;
    await releaseGrabsOf(combat, combatant, { announce });
  } catch (err) {
    console.error(`${MODULE_ID} | #2805: releasing on leaving the combat failed:`, err?.message ?? err);
  }
}

/** #2805: `updateCombatant` hook body. A combatant marked defeated (by hand or by the system) releases what it holds, like leaving. */
export async function handleGrabberDefeated(combatant, changes, deps = {}) {
  if (changes?.defeated !== true) return;
  await handleGrabberLeftCombat(combatant, deps);
}

/**
 * #51's second mechanized rider: `knockdown`/`improved-knockdown` ->
 * Athletics vs. Reflex DC -> Prone (PF2e's real Trip-equivalent
 * resolution), via `resolveAthleticsRider`. Deliberately a baseline
 * resolution only: any wording specific to `improved-knockdown` beyond the
 * base Knockdown glossary text is NOT modeled -- both slugs get the same
 * treatment. `push`, `drain-life` and the rest of #51's slug list remain
 * untouched here; each is its own follow-up mechanic per that issue's own
 * scope.
 */
export async function resolveKnockdownRider(combatant, target, strike, outcome) {
  return resolveAthleticsRider(combatant, target, strike, outcome, {
    slugs: KNOCKDOWN_RIDER_SLUGS,
    saveKey: "reflex",
    onSuccess: applyConditionOnSuccess(target, "prone", "Prone"),
    label: "Knockdown",
  });
}

/**
 * On a critical hit only, re-posts PF2e's own already-computed critical-
 * specialization note (see this file's header for where it actually lives)
 * as its own clearly GM-flagged reminder, rather than leaving it buried in
 * the standard damage card. Does NOT recompute eligibility itself -- only
 * ever re-surfaces a note PF2e's own system already attached.
 *
 * `messageData` defaults to the most recently created message
 * (`game.messages.contents.at(-1)`) -- the damage message, at the point
 * this is meant to be called from (see the 2 call sites in
 * dungeon-combat.mjs) -- but takes an explicit message for testing.
 */
export async function postCriticalSpecializationReminder(
  combatant,
  outcome,
  messageData = game.messages?.contents?.at(-1),
) {
  if (outcome !== "criticalSuccess") return;
  const note = extractCriticalSpecializationNote(messageData);
  if (!note) return;

  const attacker = escapeHtml(combatant?.name ?? "Attacker");
  const title = escapeHtml(game.i18n.localize(note.title));
  const text = game.i18n.localize(note.text);
  await whisperGm(`<p><strong>${title} (${attacker}):</strong></p>${text}`);
}
