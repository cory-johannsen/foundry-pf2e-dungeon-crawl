/**
 * #1668: the Foundry-touching half of the NPC rage and frenzy family. The pure half (table, marker rules, temp
 * HP and end rules) is npc-rage.mjs. Everything here takes its Foundry and dungeon-combat helpers as `deps`
 * (dungeon-combat.mjs builds them), as npc-prose-execute.mjs does, so it is testable on plain objects.
 *
 * The rage is a module-made marker effect (slug `module-rage`) plus a record flag on the actor: `{ entryKey,
 * itemId, markerId, grantedTo, startedAt, startedRound }`. Every exit goes through `endRage`, which clears the
 * record first, so whoever gets there first does the work and a second path (the delete hook after our own
 * deletion, combat end after an early end) is a no-op.
 */
import {
  RAGE_FLAG, RAGE_MARKER_SLUG, rageEntryFor, getRageTable, rageMarkerRules, grantedTempHp, applyTempHp, tempHpAfterRage,
  rageEnds, rageDismissible, descriptorFromRageEntry, describeRage, concentrateBanDrops, describeBan, soberNote,
} from "./npc-rage.mjs";
import { CANDIDATE_TYPE_CLASS, FEAT_KIND_CLASS } from "./form-state.mjs";
import { isLivingActor } from "./npc-reactions-death.mjs";
import { rollOptionIsOn } from "./npc-prose-toggle.mjs";
import { clearFlag } from "./clear-flag.mjs"; // #3517

const MODULE_ID = "pf2e-dungeon-crawl";
import { troopHasCondition } from "./troop-segments.mjs"; // #3480

/** The actor's live rage record, or null. */
export const rageRecordOf = (actor) => actor?.getFlag?.(MODULE_ID, RAGE_FLAG) ?? null;

const tempOf = (actor) => Number(actor?.system?.attributes?.hp?.temp) || 0;
const markerOn = (actor, id) => (actor?.itemTypes?.effect ?? []).find((e) => e.id === id) ?? null;
const entryByKey = (key) => getRageTable().find((e) => e.key === key) ?? null;

/**
 * Whether `item` is a reviewed rage-family ability the creature can start right now: `{ descriptor, entry, bleeding }`
 * or null. Needs a table entry matching the item's hash, a recharged ability, each of the entry's requirements (the
 * Fatigued bar is one of them, listed on every entry whose text has it; Scent of Blood's has none), and (for a
 * rage) no live rage and an enemy to perceive when the rage would end without one. `bleeding` is the creature a
 * `creatureBleedingNearby` requirement matched (#2260), else null. A temp-HP-only entry (Renewed Vigor) needs only to
 * raise the temp HP.
 */
export function rageCandidate(combat, combatant, item, deps) {
  const entry = rageEntryFor(item);
  if (!entry || entry.triggered) return null; // #1669: a triggered frenzy is offered only by its reaction
  const actor = combatant?.actor;
  if (!deps.isAbilityRecharged(combat, combatant.id, deps.actionItemSlug(item))) return null;
  const ctx = { combat, combatantId: combatant.id };
  if (!entry.requirements.every((p) => deps.requirementHolds(p, actor, [], ctx))) return null;
  if (entry.startsRage) {
    if (rageRecordOf(actor) || (actor?.itemTypes?.effect ?? []).some((e) => e.flags?.[MODULE_ID]?.[RAGE_FLAG])) return null;
    if (entry.endsWhen.includes("noPerceivedEnemies") && !deps.enemiesPerceived(combat, combatant)) return null;
  } else if (applyTempHp(tempOf(actor), grantedTempHp(entry, actor)).grantedTo === 0) {
    return null;
  }
  return { descriptor: descriptorFromRageEntry(entry), entry, bleeding: ctx.bleeding ?? null };
}

const hasCondition = (actor, slug) => troopHasCondition(actor, slug);

/**
 * #1669: the triggered frenzy `item` offers for the creature's own `ownDamageDealt` event `ctx` (`{ target,
 * damageTypes, damaged }`), or null. Needs a reviewed `triggered` entry, damage actually dealt, the entry's
 * damage type (Blood Frenzy: bleed, to a living target) or roll option (Poison Frenzy: Consume Poison on), no
 * Fatigued and no live rage or frenzy. Persistent bleed is not attributed to its source, so a tick of it never
 * fires this; only damage the creature's own Strike or ability dealt does. Re-run at execution.
 */
export function frenzyEntryFor(actor, item, ctx) {
  const entry = rageEntryFor(item);
  const t = entry?.triggered ? entry.trigger : null;
  if (!t || !(ctx?.damaged > 0)) return null;
  if (t.damageType && !(ctx.damageTypes ?? []).includes(t.damageType)) return null;
  if (t.targetLiving && !isLivingActor(ctx.target?.actor)) return null;
  if (t.requiresRollOption && !rollOptionIsOn(actor, { kind: "rollOption", domain: "all", option: t.requiresRollOption })) return null;
  if (hasCondition(actor, "fatigued")) return null;
  if (rageRecordOf(actor) || (actor?.itemTypes?.effect ?? []).some((e) => e.flags?.[MODULE_ID]?.[RAGE_FLAG])) return null;
  return entry;
}

/** The self entries for a rage-family item: the start entry (when it fits the actions left) and, while this
 * item's rage lives and the creature may stop it, a free Dismiss entry. `base` carries the item fields. */
export function rageEntries(combat, combatant, item, descriptor, base, actionsRemaining, deps) {
  const out = [];
  const actor = combatant.actor;
  const record = rageRecordOf(actor);
  const live = rageCandidate(combat, combatant, item, deps);
  if (live && live.entry.key === descriptor.params.entryKey && live.descriptor.cost <= actionsRemaining) {
    out.push({ ...base, targetId: null, affectedIds: [combatant.id], entryKey: live.entry.key, summary: describeRage(live.entry, actor) });
  }
  const entry = record?.itemId === item.id ? entryByKey(record.entryKey) : null;
  if (entry && rageDismissible(entry)) {
    out.push({
      ...base, slug: `${base.slug}:dismiss`, name: `Dismiss ${item.name}`, cost: 0, traits: [], targetId: null, affectedIds: [combatant.id],
      entryKey: entry.key, mode: "dismiss", summary: `ends the rage: temporary HP the rage gave are lost${entry.fatiguedAfter ? ", then Fatigued" : ""}`,
    });
  }
  return out;
}

/**
 * Starts a rage (or, for a temp-HP-only entry, grants the temp HP): re-resolves the candidate live, creates the
 * marker first (a failure leaves everything unchanged), then writes the temp HP and the record, then posts the
 * usage card. The cooldown starts when the rage ends, not now.
 */
export async function applyRage(combat, combatant, item, descriptor, deps) {
  const live = rageCandidate(combat, combatant, item, deps);
  if (!live || live.entry.key !== descriptor.params.entryKey) return { performed: false };
  return startRage(combat, combatant, item, live.entry, deps, { bleeding: live.bleeding });
}

/**
 * The start itself, with the entry already resolved (applyRage re-resolves it live; #1669's frenzy reaction
 * resolves it from its own trigger): temp HP by the max rule, the marker, the record, the usage card. A failure
 * leaves everything unchanged. `bleeding` (#2260) is the creature a Scent of Blood requirement matched: the line names it.
 */
export async function startRage(combat, combatant, item, entry, deps, { bleeding = null } = {}) {
  const actor = combatant.actor;
  const current = tempOf(actor);
  const { next, grantedTo } = applyTempHp(current, grantedTempHp(entry, actor));
  if (!entry.startsRage) {
    try {
      await deps.setTempHp(actor, next);
    } catch (err) {
      console.error(`${MODULE_ID} | #1668: ${item.name} failed:`, err?.message ?? err);
      return { performed: false };
    }
    await deps.postUsage(item);
    return { performed: true, attacks: 0, text: `uses ${item.name} (${next} temporary HP)`, tone: "success" };
  }
  const record = { entryKey: entry.key, itemId: item.id, grantedTo, startedAt: deps.now(), startedRound: combat.round, slug: RAGE_MARKER_SLUG };
  let marker = null;
  try {
    marker = await deps.createMarker(combatant, item, combatant, rageMarkerRules(entry), entry.durationSeconds, {
      name: "Rage (module)", slug: RAGE_MARKER_SLUG, flags: { [MODULE_ID]: { [RAGE_FLAG]: record } },
    });
    if (!marker) throw new Error("no marker was created");
    if (next !== current) await deps.setTempHp(actor, next);
    await actor.setFlag(MODULE_ID, RAGE_FLAG, { ...record, markerId: marker.id });
  } catch (err) {
    console.error(`${MODULE_ID} | #1668: starting ${item.name} failed:`, err?.message ?? err);
    if (marker) await marker.delete?.().catch(() => {});
    if (next !== current && tempOf(actor) === next) await deps.setTempHp(actor, current).catch(() => {});
    return { performed: false };
  }
  await deps.postUsage(item);
  return { performed: true, attacks: 0, text: `uses ${item.name}${next > current ? ` (${next} temporary HP)` : ""}${bleeding ? ` (${bleeding.name} is bleeding)` : ""}${soberNote(entry) ? ` (${soberNote(entry)})` : ""}`, tone: "success" };
}

const warn = (what, err) => console.error(`${MODULE_ID} | #1668: ${what} failed:`, err?.message ?? err);

/**
 * The one exit of a rage (`reason`: duration, noPerceivedEnemies, unconscious, effect-deleted, dismiss or
 * combatEnd). Clears the record first (so a second path is a no-op), removes the marker if it is still there
 * and only the temp HP the rage granted, applies Fatigued when the entry says so and starts the cooldown (the
 * last two not at combat end: the fight is over), then posts one line. Returns the ended record or null.
 * Each step is isolated: one failure never leaves the rest undone.
 */
export async function endRage(actor, deps, { reason = "duration" } = {}) {
  const record = rageRecordOf(actor);
  if (!record) return null;
  try {
    await clearFlag(actor, MODULE_ID, RAGE_FLAG);
  } catch (err) {
    warn("clearing the rage record", err);
  }
  const entry = entryByKey(record.entryKey);
  const marker = markerOn(actor, record.markerId);
  if (marker) {
    try {
      await marker.delete();
    } catch (err) {
      warn("removing the rage marker", err);
    }
  }
  try {
    const current = tempOf(actor);
    const next = tempHpAfterRage(current, record);
    if (next !== current) await deps.setTempHp(actor, next);
  } catch (err) {
    warn("removing the rage's temporary HP", err);
  }
  if (entry?.tempHpLockoutSeconds) {
    try {
      await deps.applyTempHpLockout(actor, entry.tempHpLockoutSeconds); // #2834: no temp HP from this action for the stated seconds, combat end included
    } catch (err) {
      warn("starting the temporary HP lockout", err);
    }
  }
  if (reason !== "combatEnd") {
    if (entry?.fatiguedAfter) {
      try {
        await deps.applyFatigued(actor, { durationSeconds: entry.fatiguedSeconds ?? null }); // #2703: the text's own duration, null = none stated
      } catch (err) {
        warn("applying Fatigued", err);
      }
    }
    if (entry?.cooldown) {
      try {
        await deps.startCooldown(actor, record, entry);
      } catch (err) {
        warn("starting the cooldown", err);
      }
    }
  }
  try {
    await deps.announce(`${actor?.name ?? "A creature"} stops raging.`);
  } catch (err) {
    warn("posting the line", err);
  }
  return record;
}

/** Ends `combatant`'s rage when one of its entry's end conditions holds now (called at the start of its turn
 * and after each action it takes). Returns the ended record or null. */
export async function checkRageEnds(combat, combatant, deps) {
  const actor = combatant?.actor;
  const record = rageRecordOf(actor);
  if (!record) return null;
  const entry = entryByKey(record.entryKey);
  if (!entry) return endRage(actor, deps, { reason: "duration" });
  const down = combatant.isDefeated === true || deps.hasCondition(actor, "unconscious") || deps.hasCondition(actor, "dying");
  const reason = rageEnds({
    entry, record, now: deps.now(), enemiesPerceived: deps.enemiesPerceived(combat, combatant), unconscious: down, combatEnded: false,
  });
  return reason ? endRage(actor, deps, { reason }) : null;
}

/** The `deleteItem` handler: the marker of a live rage that is gone (expired, removed by hand) ends it. */
export async function onRageEffectDeleted(item, deps) {
  const actor = item?.parent;
  if (item?.type !== "effect" || !actor?.getFlag) return null;
  const record = rageRecordOf(actor);
  if (!record || record.markerId !== item.id) return null;
  return endRage(actor, deps, { reason: "effect-deleted" });
}

/** Combat end: every combatant's rage ends (marker and temp HP cleaned, no Fatigued, no cooldown). Never throws. */
export async function endRages(combat, deps) {
  for (const combatant of Array.from(combat?.combatants ?? [])) {
    const actor = combatant?.actor;
    if (!rageRecordOf(actor)) continue;
    try {
      await endRage(actor, deps, { reason: "combatEnd" });
    } catch (err) {
      warn(`ending ${actor?.name}'s rage`, err);
    }
  }
}

/** Ends the rage on the creature's own choice (the Dismiss entry): only one this item started and that the
 * creature may stop (`noVoluntaryStop` entries have no Dismiss). */
export async function dismissRage(combatant, item, deps) {
  const actor = combatant?.actor;
  const record = rageRecordOf(actor);
  const entry = record ? entryByKey(record.entryKey) : null;
  if (!record || record.itemId !== item?.id || !entry || !rageDismissible(entry)) return { performed: false };
  if (!(await endRage(actor, deps, { reason: "dismiss" }))) return { performed: false };
  return { performed: true, attacks: 0, text: `ends ${item.name}`, tone: "success" };
}

/** The live rage's entry for `actor`, or null. */
const liveEntryOf = (actor) => {
  const record = rageRecordOf(actor);
  return record ? entryByKey(record.entryKey) : null;
};

/**
 * Whether the actor's live rage forbids `candidate`: a concentrate-trait action (a spell cast counts as one;
 * Seek is a concentrate action too) the entry does not keep. The Dismiss of a rage is exempt, and a candidate
 * with no readable trait list is kept. `itemOf(id)` finds the source item.
 */
export function rageDropsCandidate(actor, candidate, itemOf = () => null) {
  const entry = liveEntryOf(actor);
  if (!entry || !candidate || (candidate.type === "npcSelf" && candidate.mode === "dismiss")) return false;
  const sourceId = candidate.itemId ?? candidate.spellId;
  const item = (sourceId ? itemOf(sourceId) : null) ?? null;
  const cls = candidate.type === "feat" ? FEAT_KIND_CLASS[candidate.kind] : CANDIDATE_TYPE_CLASS[candidate.type];
  const itemTraits = item?.system?.traits?.value;
  const traits = [...(Array.isArray(candidate.traits) ? candidate.traits : []), ...(Array.isArray(itemTraits) ? itemTraits : [])];
  const readable = candidate.type === "seek" || Array.isArray(candidate.traits) || Array.isArray(itemTraits);
  const seek = candidate.type === "seek";
  return concentrateBanDrops(entry, {
    name: seek ? "Seek" : item?.name ?? candidate.name,
    slug: seek ? "seek" : item?.slug,
    type: item?.type,
    system: { traits: readable ? { value: seek ? ["concentrate"] : traits } : {} },
  }, { cast: cls === "spell" });
}

/** `candidates` without what the live rage forbids; the same array when nothing is dropped or no rage lives. */
export function dropRageRestricted(candidates, actor, itemOf) {
  if (!liveEntryOf(actor)) return candidates;
  const kept = candidates.filter((c) => !rageDropsCandidate(actor, c, itemOf));
  return kept.length === candidates.length ? candidates : kept;
}

/** Why a candidate chosen before the rage began can no longer run, or null. The execution twin of `dropRageRestricted`. */
export function rageExecutionRefusal(actor, candidate, itemOf) {
  return rageDropsCandidate(actor, candidate, itemOf) ? "can't use concentrate actions while raging" : null;
}

/** The line the reasoning model sees while a rage restricts the creature ("raging: can't use ..."), or null. */
export function rageNote(actor) {
  const entry = liveEntryOf(actor);
  if (!entry) return null;
  const ban = describeBan(entry);
  return ban ? `raging: ${ban}` : "raging";
}
