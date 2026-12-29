/**
 * #1103: module-owned afflictions (poison/disease exposure). The pf2e
 * system's native affliction item is unusable here, so the module keeps one
 * marker effect per active affliction on the target
 * (`flags.pf2e-dungeon-crawl.affliction`), and runs the stage logic and every
 * save itself. Definitions come ONLY from the reviewed table
 * data/npc-afflictions.json (hash-checked like #984's prose table).
 *
 * This first half is pure (table loading, resolution, immunity, stage and
 * timing decisions); the Foundry I/O half follows below it.
 */

import { withRemovalMarkers } from "./flag-write.mjs"; // #2137
import { isCounteractMessage, classifyCounteractMessage, counteractBeatsCurse } from "./curse.mjs";
import { progressionHalted, lightFactsForActor, validateHaltedBy } from "./affliction-halt.mjs"; // #3562

export const MODULE_ID = "pf2e-dungeon-crawl";

const SAVES = new Set(["fortitude", "reflex", "will"]);
const isObj = (v) => v !== null && typeof v === "object" && !Array.isArray(v);
const UNIT_LABEL = { 6: "rounds", 60: "minutes", 3600: "hours", 86400: "days" };
const isPosNum = (v) => typeof v === "number" && Number.isFinite(v) && v > 0;

function validateDefinition(def) {
  if (!isObj(def)) return "entry is not an object";
  if (typeof def.name !== "string" || !def.name) return "name required";
  if (typeof def.slug !== "string" || !/^[a-z0-9][a-z0-9-]*$/.test(def.slug)) return "slug required";
  if (!Array.isArray(def.traits)) return "traits required";
  if (!isObj(def.save) || !SAVES.has(def.save.type) || !Number.isInteger(def.save.dc) || def.save.dc < 1) return "save {type, dc} required";
  if (!Array.isArray(def.stages) || def.stages.length < 1) return "at least one stage required";
  for (const [i, stage] of def.stages.entries()) {
    if (!isObj(stage) || !Array.isArray(stage.conditions) || typeof stage.text !== "string" || !stage.text) return `stage ${i + 1} needs conditions and text`;
    if (stage.duration != null && !isPosNum(stage.duration)) return `stage ${i + 1} duration must be positive seconds`;
    // #2799: a dice duration ("1d4 hours", Flea Fever stage 1) is rolled once when the stage is entered; it replaces the fixed one.
    if (stage.durationDice != null) {
      const dd = stage.durationDice;
      if (stage.duration != null) return `stage ${i + 1} has both duration and durationDice`;
      if (!isObj(dd) || !/^\d+d\d+$/.test(dd.formula ?? "") || !isPosNum(dd.unitSeconds)) return `stage ${i + 1} durationDice needs { formula: NdM, unitSeconds }`;
    }
    for (const d of stage.damage ?? []) if (!isObj(d) || !/^(?:\d+d\d+(?:[+-]\d+)?|\d+)$/.test(d.formula ?? "") || !d.type) return `stage ${i + 1} damage malformed`;
    // #1666: a lock names one of the stage's own conditions; a death stage applies nothing else.
    if (stage.lockedCondition != null && !stage.conditions.some((c) => c?.slug === stage.lockedCondition)) return `stage ${i + 1} lockedCondition must be one of its conditions`;
    // #3562: a list of locks (Vargouille's Kiss stage 4: stupefied and unconscious), each one of the stage's own conditions; exclusive with the single form.
    if (stage.lockedConditions != null) {
      if (stage.lockedCondition != null) return `stage ${i + 1} has both lockedCondition and lockedConditions`;
      const list = stage.lockedConditions;
      if (!Array.isArray(list) || !list.length || list.some((s) => !stage.conditions.some((c) => c?.slug === s))) return `stage ${i + 1} lockedConditions must list its own conditions`;
    }
    if (stage.outcome != null && stage.outcome !== "death") return `stage ${i + 1} outcome must be "death"`;
    if (stage.outcome === "death" && (stage.conditions.length || (stage.damage ?? []).length)) return `stage ${i + 1} death outcome cannot list conditions or damage`;
  }
  for (const key of ["onset", "maxDuration"]) if (def[key] != null && !isPosNum(def[key])) return `${key} must be positive seconds`;
  // #3562: a dice onset ("1d4 days", Sarcovalt's Befouled Body) is rolled once at exposure; it replaces the fixed one.
  if (def.onsetDice != null) {
    if (def.onset != null) return "has both onset and onsetDice";
    const od = def.onsetDice;
    if (!isObj(od) || !/^\d+d\d+$/.test(od.formula ?? "") || !isPosNum(od.unitSeconds)) return "onsetDice needs { formula: NdM, unitSeconds }";
  }
  if (def.haltedBy != null) {
    const problem = validateHaltedBy(def.haltedBy);
    if (problem) return problem;
  }
  if (!isObj(def.reviewed) || !def.reviewed.book || !def.reviewed.textHash || !def.reviewed.sourceText) return "reviewed {book, textHash, sourceText} required";
  // #3562: other creatures carry the same disease under slightly different wording; each wording is pinned on its own.
  if (def.reviewed.alternates != null) {
    const alts = def.reviewed.alternates;
    if (!Array.isArray(alts) || alts.some((a) => !isObj(a) || !a.book || !a.textHash || !a.sourceText)) return "reviewed.alternates must be [{ book, textHash, sourceText }]";
  }
  return null;
}

/**
 * Validates `raw` (the parsed table) and drops entries that are malformed or
 * whose reviewed text hash no longer matches the quoted source text (the
 * #984 rule). `hashOf(html)` is the hash used when the entry was reviewed.
 * Returns `{ entries: Map<slug, def>, disabled: [{ slug, reason }] }`.
 */
export function loadAfflictionTable(raw, { hashOf }) {
  const entries = new Map();
  const disabled = [];
  for (const def of Array.isArray(raw) ? raw : []) {
    const slug = def?.slug ?? def?.name ?? "?";
    const problem = validateDefinition(def);
    if (problem) {
      disabled.push({ slug, reason: problem });
    } else if (hashOf(def.reviewed.sourceText) !== def.reviewed.textHash || (def.reviewed.alternates ?? []).some((a) => hashOf(a.sourceText) !== a.textHash)) {
      disabled.push({ slug, reason: "reviewed text hash is stale; re-review the entry" });
    } else {
      entries.set(def.slug, def);
    }
  }
  return { entries, disabled };
}

/** Whether a live affliction item's description still hashes to the reviewed
 * hash (an entry whose creature text changed must be re-reviewed). */
export function matchesSourceItem(def, itemHtml, { hashOf }) {
  const hash = hashOf(String(itemHtml ?? ""));
  return hash === def?.reviewed?.textHash || (def?.reviewed?.alternates ?? []).some((a) => a?.textHash === hash); // #3562: any pinned wording
}

const nameKey = (name) =>
  String(name ?? "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim()
    .replace(/ (?:venom|toxin|poison|disease)$/, "");

/** The table definition for an affliction `name` (or slug), tolerating case
 * and a trailing venom/toxin difference; `null` when unknown. */
export function resolveAffliction(name, table) {
  const key = nameKey(name);
  if (!key) return null;
  const matches = [];
  for (const def of table?.entries?.values?.() ?? []) {
    if (nameKey(def.slug) === key) return def; // a slug is exact
    if (nameKey(def.name) === key) matches.push(def);
  }
  // #3562: several variants share a name (filth fever has four DCs); a bare name cannot say which, and a wrong DC is worse than none.
  return matches.length === 1 ? matches[0] : null;
}

/**
 * #3562: the definition for a live source item. The entry whose reviewed text (or one of its pinned alternates) hashes the item's own
 * description wins, so a creature's DC 14 filth fever never resolves to the DC 20 row; when no hash matches, the name lookup answers only
 * if exactly one entry has that name. `null` otherwise (the caller reports "apply by hand").
 */
export function resolveAfflictionForItem(name, itemHtml, table, hashOf) {
  if (itemHtml != null && typeof hashOf === "function") {
    for (const def of table?.entries?.values?.() ?? []) if (matchesSourceItem(def, itemHtml, { hashOf })) return def;
  }
  return resolveAffliction(name, table);
}

/** Whether `actor` is immune to any of the affliction's `traits` (poison/disease). */
export function isImmuneToAffliction(actor, traits) {
  const immunities = actor?.system?.attributes?.immunities;
  if (!Array.isArray(immunities)) return false;
  const types = new Set(immunities.map((i) => i?.type).filter(Boolean));
  return (traits ?? []).some((t) => types.has(t));
}

/** The stage an affliction starts at from its own initial save's `degree`,
 * or `null` when the target is not afflicted. */
export function startingStage({ degree, definition }) {
  if (degree === "failure") return 1;
  if (degree === "criticalFailure") return definition?.stages?.[1] ? 2 : 1;
  return null;
}

const STAGE_DELTA = { criticalSuccess: -2, success: -1, failure: 1, criticalFailure: 2 };

/** The stage after a recurring save: 0 ends the affliction; clamps at the last stage. */
export function decideNextStage({ stage, degree, stageCount }) {
  const next = stage + (STAGE_DELTA[degree] ?? 0);
  return next < 1 ? 0 : Math.min(next, stageCount);
}

/** Whether `record`'s maxDuration has elapsed (the affliction ends). */
export function hasExpired(record, def, worldTime) {
  if (!def?.maxDuration || record?.afflictedAt == null) return false;
  return worldTime >= record.afflictedAt + def.maxDuration;
}

/** Whether a recurring save is due: never while pending, in onset, or in a
 * stage with no duration. */
export function nextSaveDue(record, def, worldTime) {
  if (!record || record.pending || !(record.stage >= 1)) return false;
  const duration = record.stageDuration ?? def?.stages?.[record.stage - 1]?.duration; // #2799: a rolled dice duration is on the record
  if (!isPosNum(duration)) return false;
  return worldTime >= (record.lastSaveAt ?? 0) + duration;
}

/** The module record of a freshly exposed (pending) target. */
export function buildMarkerRecord({ def, sourceTokenId, round, worldTime }) {
  return {
    slug: def.slug,
    name: def.name,
    sourceTokenId: sourceTokenId ?? null,
    exposedAtRound: round ?? 0,
    pending: true,
    stage: 0,
    stageStartedAt: worldTime,
    lastSaveAt: worldTime,
    afflictedAt: null,
    appliedConditions: [],
    nextSaveBonus: 0,
  };
}

// ---------------------------------------------------------------------------
// Foundry I/O half. Every collaborator that touches the game (conditions,
// damage, the save roll, chat) comes in through `deps` so this file stays
// testable and imports no other module code; dungeon-combat.mjs builds `deps`
// from its own helpers (applyConditionWithReactions, DamageRoll +
// applyDamage, rollNpcAbilitySave, ChatMessage).
//
// deps: {
//   table                      loadAfflictionTable() result
//   hashOf(html)               the table's hash function
//   worldTime() / round()
//   rollSave(target, def, { bonus }) -> degree string | null (null: unanswered)
//   applyCondition(target, { slug, value }) -> truthy when applied
//   removeCondition(target, slug)
//   applyDamage(target, { formula, type })
//   post(html) / whisper(html)
// }
// `target` is a combatant-like { actor, token, name }.
// ---------------------------------------------------------------------------

const esc = (v) => globalThis.foundry?.utils?.escapeHTML?.(String(v)) ?? String(v);

const recordOf = (effect) => {
  const record = effect?.flags?.[MODULE_ID]?.affliction;
  return isObj(record) && typeof record.slug === "string" ? record : null;
};

/** The marker effects of module afflictions on `actor` (mirrors curse.mjs findCurses). */
export function findAfflictions(actor) {
  return (actor?.itemTypes?.effect ?? []).filter((e) => recordOf(e));
}

async function writeMarker(marker, record, { name, description } = {}) {
  // #2137: a flag update merges, so a key the record dropped (onsetUntil, onsetStage, lockedCondition) needs a -= marker
  const update = { [`flags.${MODULE_ID}.affliction`]: withRemovalMarkers(recordOf(marker), record) };
  if (name) update.name = name;
  if (description) update["system.description.value"] = description;
  await marker.update(update);
}

/** Creates the pending marker effect on the target. Not agent-tagged: a
 * started affliction must outlive the fight (pending ones are cleaned up). */
export async function createMarker(target, def, source, deps) {
  const record = buildMarkerRecord({ def, sourceTokenId: source?.tokenId, round: deps.round?.() ?? 0, worldTime: deps.worldTime() });
  const [created] =
    (await target.actor.createEmbeddedDocuments("Item", [
      {
        name: `${def.name} (exposed)`,
        type: "effect",
        img: source?.img ?? "icons/svg/biohazard.svg",
        system: {
          description: { value: `<p>Exposed to ${esc(def.name)}. The initial save has not been resolved.</p>` },
          duration: { value: -1, unit: "unlimited", expiry: null, sustained: false },
          level: { value: def.level ?? 0 },
          rules: [],
          tokenIcon: { show: true },
          traits: { value: [...def.traits] },
        },
        flags: { [MODULE_ID]: { affliction: record } },
      },
    ])) ?? [];
  return created ?? null;
}

async function clearAppliedConditions(target, record, deps) {
  for (const c of record.appliedConditions ?? []) {
    try {
      await deps.removeCondition(target, c.slug);
    } catch (err) {
      console.error(`${MODULE_ID} | #1103: removing ${c.slug} failed:`, err?.message);
    }
  }
}

/**
 * Moves the affliction into `stage`: removes the previous stage's recorded
 * conditions first, applies the new stage's conditions and damage (a
 * `manualStages` entry only posts the stage text), and updates the marker.
 * Used both for a stage change and to re-apply the current stage's damage.
 */
export async function enterStage(target, marker, stage, deps) {
  const record = structuredClone(recordOf(marker));
  const def = deps.table.entries.get(record.slug);
  if (!def || !def.stages[stage - 1]) throw new Error(`no stage ${stage} for ${record.slug}`);
  const stageDef = def.stages[stage - 1];
  await clearAppliedConditions(target, record, deps);
  const applied = [];
  const damaged = [];
  if (!def.manualStages) {
    for (const c of stageDef.conditions) {
      try {
        if ((await deps.applyCondition(target, { slug: c.slug, value: c.value ?? null, durationSeconds: null })) === true) {
          applied.push({ slug: c.slug, value: c.value ?? null });
        }
      } catch (err) {
        console.error(`${MODULE_ID} | #1103: applying ${c.slug} failed:`, err?.message);
        await deps.whisper?.(`<p>${esc(def.name)}: could not apply ${esc(c.slug)} to ${esc(target.name)}; apply it by hand.</p>`);
      }
    }
    for (const d of stageDef.damage ?? []) {
      try {
        await deps.applyDamage(target, d); // dmg-reaction: dep affliction stage damage; supplied by afflictionDeps
        damaged.push(`${d.formula} ${d.type}`);
      } catch (err) {
        console.error(`${MODULE_ID} | #1103: damage failed:`, err?.message);
        await deps.whisper?.(`<p>${esc(def.name)}: could not roll ${esc(d.formula)} ${esc(d.type)} damage on ${esc(target.name)}; apply it by hand.</p>`);
      }
    }
  }
  const now = deps.worldTime();
  record.pending = false;
  record.stage = stage;
  record.stageStartedAt = now;
  record.lastSaveAt = now;
  record.afflictedAt ??= now;
  record.appliedConditions = applied;
  // #2799: a dice duration is rolled now, once, and kept on the record (hours as seconds); a fixed-duration stage carries none. A roll that cannot be
  // read leaves no duration, so no recurring save falls due: the GM is told to roll the save by hand when the time passes.
  delete record.stageDuration;
  if (stageDef.durationDice) {
    const { formula, unitSeconds } = stageDef.durationDice;
    let total = NaN;
    try {
      total = Number(await deps.rollDice?.(formula));
    } catch (err) {
      console.error(`${MODULE_ID} | #2799: rolling ${formula} for ${def.name} failed:`, err?.message);
    }
    if (isPosNum(total)) record.stageDuration = total * unitSeconds;
    else await deps.whisper?.(`<p>${esc(def.name)}: stage ${stage} lasts ${esc(formula)} ${UNIT_LABEL[unitSeconds] ?? `x ${unitSeconds} seconds`} for ${esc(target.name)}; the roll could not be made, so no save is scheduled. Roll the duration and the recurring save by hand.</p>`);
  }
  // #1666: a stage that locks one of its conditions ("can't recover from the fatigued condition
  // until the disease is cured") records it, so #1663's lock (unveil-secret.mjs) reads it from the
  // marker; any other stage, and a pending marker, carries none.
  if (stageDef.lockedCondition) record.lockedCondition = stageDef.lockedCondition;
  else delete record.lockedCondition;
  // #3562: a stage may lock several (Vargouille's Kiss: stupefied and unconscious); unveil-secret.mjs's lock reads the list too.
  if (stageDef.lockedConditions) record.lockedConditions = [...stageDef.lockedConditions];
  else delete record.lockedConditions;
  delete record.onsetUntil;
  delete record.onsetStage;
  await writeMarker(marker, record, { name: `${def.name} (Stage ${stage})`, description: `<p>${esc(stageDef.text)}</p>` });
  const suffix = def.manualStages ? " (apply by hand)" : "";
  await deps.post?.(`<p><strong>${esc(target.name)}</strong>: ${esc(def.name)}, stage ${stage}. ${esc(stageDef.text)}${suffix}</p>`);
  if (stageDef.outcome) await runStageOutcome(target, def, stageDef.outcome, deps);
  return { applied, damaged };
}

/**
 * #1666: a stage's `outcome`. Only "death" exists: `deps.killTarget(target)` defeats an NPC
 * (`"defeated"`) or raises a player character to Dying (`"dying"`, whispered to the GM, whose
 * call it stays), and returns `null` when the target is already dead. A throw or an unknown
 * outcome warns and never undoes the stage.
 */
async function runStageOutcome(target, def, outcome, deps) {
  try {
    if (outcome !== "death") {
      console.warn(`${MODULE_ID} | #1666: unknown stage outcome "${outcome}" on ${def.name} ignored`);
      return;
    }
    const result = await deps.killTarget?.(target);
    if (result === "dying") {
      await deps.whisper?.(`<p>${esc(target.name)} has died of ${esc(def.name)}: Dying applied; the GM decides whether it stands.</p>`);
    }
  } catch (err) {
    console.warn(`${MODULE_ID} | #1666: the death outcome of ${def.name} failed:`, err?.message);
  }
}

/** Ends the affliction: removes the conditions it applied and the marker. */
export async function endAffliction(target, marker, deps, { quiet = false } = {}) {
  const record = recordOf(marker);
  if (record) await clearAppliedConditions(target, record, deps);
  await target.actor.deleteEmbeddedDocuments("Item", [marker.id]);
  if (!quiet && record) await deps.post?.(`<p><strong>${esc(target.name)}</strong> is no longer affected by ${esc(record.name)}.</p>`);
}

/** Rolls the affliction's save (the record's `nextSaveBonus` lowers the DC
 * once). `{ degree }`, or `null` when the roll was unanswered or failed. */
export async function rollAfflictionSave(ctx, target, def, record) {
  const deps = ctx.afflictions ?? ctx;
  try {
    const degree = await deps.rollSave(target, def, { bonus: record?.nextSaveBonus ?? 0 });
    return degree ? { degree } : null;
  } catch (err) {
    console.error(`${MODULE_ID} | #1103: ${def.name} save failed:`, err?.message);
    return null;
  }
}

/** #3562: the onset in seconds: fixed, or its dice rolled once now ("1d4 days"). An unreadable roll is whispered and falls back to no onset (the stage starts now). */
async function onsetSeconds(def, deps, target) {
  if (def.onset) return def.onset;
  if (!def.onsetDice) return 0;
  const { formula, unitSeconds } = def.onsetDice;
  let total = NaN;
  try {
    total = Number(await deps.rollDice?.(formula));
  } catch (err) {
    console.error(`${MODULE_ID} | #3562: rolling ${formula} for ${def.name} failed:`, err?.message);
  }
  if (isPosNum(total)) return total * unitSeconds;
  await deps.whisper?.(`<p>${esc(def.name)}: onset is ${esc(formula)} ${UNIT_LABEL[unitSeconds] ?? `x ${unitSeconds} seconds`} for ${esc(target.name)}; the roll could not be made, so stage 1 starts now. Delay it by hand.</p>`);
  return 0;
}

async function resolveInitialSave(ctx, target, marker, def) {
  const deps = ctx.afflictions;
  const result = await rollAfflictionSave(ctx, target, def, recordOf(marker));
  if (!result) {
    await deps.post?.(`<p><strong>${esc(target.name)}</strong> is exposed to ${esc(def.name)}: the initial ${esc(def.save.type)} save (DC ${def.save.dc}) was not resolved. Roll again.</p>`);
    return `exposed to ${def.name} (save not resolved: roll again)`;
  }
  const start = startingStage({ degree: result.degree, definition: def });
  if (start == null) {
    await endAffliction(target, marker, deps, { quiet: true });
    await deps.post?.(`<p><strong>${esc(target.name)}</strong> resists ${esc(def.name)} (${esc(result.degree)}).</p>`);
    return `resisted ${def.name}`;
  }
  const onset = await onsetSeconds(def, deps, target);
  if (onset) {
    const record = structuredClone(recordOf(marker));
    record.pending = false;
    record.onsetUntil = deps.worldTime() + onset;
    record.onsetStage = start;
    await writeMarker(marker, record, { name: `${def.name} (exposed)`, description: `<p>Exposed to ${esc(def.name)}; stage ${start} begins after the onset.</p>` });
    await deps.post?.(`<p><strong>${esc(target.name)}</strong> failed the save against ${esc(def.name)}; it takes hold after its onset.</p>`);
    return `${def.name} (onset)`;
  }
  await enterStage(target, marker, start, deps);
  return `${def.name} stage ${start}`;
}

/**
 * The `expose` outcome: immunity and repeat-exposure rules, then the pending
 * marker and the initial save. ctx: { combatant, item, target, afflictions }.
 * Returns the short summary for the usage line; throws when the affliction
 * cannot be resolved (the caller reports "apply by hand").
 */
export async function applyExposure(ctx, effect) {
  const deps = ctx.afflictions;
  if (!deps?.table) throw new Error("affliction support is unavailable");
  // #3562: the source item decides the variant (filth fever has four DCs under one name); a bare name resolves only when it is unambiguous.
  const wanted = nameKey(effect.affliction);
  const sourceItem = Array.from(ctx.combatant?.actor?.items ?? []).find((i) => nameKey(i?.name) === wanted) ?? null;
  const def = resolveAfflictionForItem(effect.affliction, sourceItem?.system?.description?.value ?? null, deps.table, deps.hashOf);
  if (!def) {
    await deps.whisper?.(`<p>Could not resolve "${esc(effect.affliction)}" in the reviewed affliction table: apply the exposure by hand.</p>`);
    throw new Error(`unknown affliction "${effect.affliction}"`);
  }
  const live = ctx.combatant?.actor?.items?.find?.((i) => i.name === def.name);
  if (live && !matchesSourceItem(def, live.system?.description?.value, deps)) {
    await deps.whisper?.(`<p>${esc(def.name)}'s text changed since it was reviewed: apply the exposure by hand and re-review data/npc-afflictions.json.</p>`);
    throw new Error(`${def.name} text changed since review`);
  }
  const target = ctx.target;
  if (isImmuneToAffliction(target.actor, def.traits)) {
    await deps.post?.(`<p><strong>${esc(target.name)}</strong> is unaffected by ${esc(def.name)} (immune).</p>`);
    return `unaffected by ${def.name}`;
  }
  const existing = findAfflictions(target.actor).find((m) => recordOf(m).slug === def.slug);
  if (existing) {
    const record = recordOf(existing);
    if (def.worsensOnRepeat && record.stage >= 1) {
      const next = Math.min(record.stage + 1, def.stages.length);
      await enterStage(target, existing, next, deps);
      return `${def.name} worsens to stage ${next}`;
    }
    await deps.post?.(`<p><strong>${esc(target.name)}</strong> is already affected by ${esc(def.name)}; the exposure changes nothing.</p>`);
    return `already affected by ${def.name}`;
  }
  const marker = await createMarker(target, def, { tokenId: ctx.combatant?.token?.id ?? null, img: ctx.item?.img }, deps);
  if (!marker) throw new Error("could not create the affliction marker");
  return resolveInitialSave(ctx, target, marker, def);
}

/** #3562: whether `def`'s `haltedBy` holds at `target`'s position. Unreadable light data never halts (progression is the safe default). */
function haltedNow(def, target, deps) {
  if (!def.haltedBy) return false;
  try {
    const facts = (deps.lightFacts ?? lightFactsForActor)(target);
    return progressionHalted(def, facts);
  } catch (err) {
    console.warn(`${MODULE_ID} | #3562: reading the light for ${def.name} failed:`, err?.message ?? err);
    return false;
  }
}

/**
 * One combatant's turn seam: for each affliction marker on its actor, retry
 * an unresolved initial save, start the stage once the onset has passed, end
 * it when maxDuration has elapsed, and roll the recurring save when due
 * (stage +/- by degree, `nextSaveBonus` used once). Never throws; a marker it
 * cannot read is skipped, not deleted. Returns `{ rolled, ended }`.
 */
export async function onAfflictionTurn(combat, combatant, deps) {
  const out = { rolled: 0, ended: 0 };
  let markers = [];
  try {
    markers = findAfflictions(combatant?.actor);
  } catch (err) {
    console.error(`${MODULE_ID} | #1103: reading afflictions failed:`, err?.message);
    return out;
  }
  for (const marker of markers) {
    try {
      const record = recordOf(marker);
      const def = deps.table.entries.get(record.slug);
      if (!def) continue;
      const now = deps.worldTime();
      if (record.pending) {
        // #3562: the world-time clock never retries an unanswered initial save (a prompt per tick); the next combat turn does.
        if (deps.outOfCombat) continue;
        // The initial save never resolved (an unanswered prompt): ask again.
        await resolveInitialSave({ afflictions: deps }, combatant, marker, def);
        continue;
      }
      if (record.stage === 0) {
        if (record.onsetUntil != null && now >= record.onsetUntil) await enterStage(combatant, marker, record.onsetStage ?? 1, deps);
        continue;
      }
      if (hasExpired(record, def, now)) {
        await endAffliction(combatant, marker, deps);
        out.ended += 1;
        continue;
      }
      if (!nextSaveDue(record, def, now)) continue;
      const result = await rollAfflictionSave({ afflictions: deps }, combatant, def, record);
      if (!result) continue;
      out.rolled += 1;
      if (record.nextSaveBonus) await writeMarker(marker, { ...structuredClone(record), nextSaveBonus: 0 });
      const next = decideNextStage({ stage: record.stage, degree: result.degree, stageCount: def.stages.length });
      if (next === 0) {
        await endAffliction(combatant, marker, deps);
        out.ended += 1;
      } else if (next > record.stage && haltedNow(def, combatant, deps)) {
        // #3562: the disease cannot progress here (Vargouille's Kiss in sunlight or a 3rd-rank light): the failed save changes nothing and the stage timer restarts.
        await writeMarker(marker, { ...structuredClone(recordOf(marker) ?? record), lastSaveAt: now, nextSaveBonus: 0 });
        await deps.post?.(`<p><strong>${esc(combatant.name)}</strong>: ${esc(def.name)} cannot progress here; it stays at stage ${record.stage}.</p>`);
      } else {
        await enterStage(combatant, marker, next, deps);
      }
    } catch (err) {
      console.error(`${MODULE_ID} | #1103: affliction turn step failed:`, err?.message);
    }
  }
  return out;
}

// ---------------------------------------------------------------------------
// Counteract and Treat Poison / Treat Disease (GM client chat listener).
// Message shapes: tests/fixtures/affliction-message-shapes.json (derived from
// the pf2e system source, not yet captured live): a Treat check carries the
// roll option `action:treat-poison` / `action:treat-disease` and
// flags.pf2e.context.outcome / .target.actor; a counteract check is the one
// curse.mjs already reads.
// ---------------------------------------------------------------------------

/** The Treat Poison / Treat Disease bonus to the next save, by degree. */
export function treatBonus(degree) {
  return { criticalSuccess: 4, success: 2, failure: 0, criticalFailure: -2 }[degree] ?? 0;
}

/** `{ trait, degree, targetActorUuid }` for a Treat Poison / Disease check, else `null`. */
export function classifyTreatMessage(message) {
  try {
    const ctx = message?.flags?.pf2e?.context;
    const options = ctx?.options ?? [];
    const trait = options.includes("action:treat-poison") ? "poison" : options.includes("action:treat-disease") ? "disease" : null;
    if (!trait || !ctx.outcome) return null;
    return { trait, degree: ctx.outcome, targetActorUuid: ctx.target?.actor ?? null };
  } catch {
    return null;
  }
}

/** The counteract target numbers of an affliction (level and save DC). */
export function afflictionCounteractTarget(def) {
  return { counteractDC: def.save.dc, counteractLevel: def.level };
}

/**
 * The createChatMessage handling for afflictions (GM client only). A
 * counteract check that beats an affliction removes it (endAffliction); a
 * Treat Poison / Disease check writes its bonus onto the matching started
 * affliction's `nextSaveBonus` (the first one). Never throws.
 * deps: the afflictions deps plus { isActiveGm(), targetActors(message, result) }.
 * Returns "removed" | "treated" | "ignored".
 */
export async function handleAfflictionMessage(message, deps) {
  try {
    if (!deps.isActiveGm?.()) return "ignored";
    const treat = classifyTreatMessage(message);
    if (treat) {
      const bonus = treatBonus(treat.degree);
      if (!bonus) return "ignored";
      for (const actor of (await deps.targetActors(message, treat)) ?? []) {
        const match = findAfflictions(actor).find((m) => {
          const record = recordOf(m);
          return !record.pending && deps.table.entries.get(record.slug)?.traits.includes(treat.trait);
        });
        if (!match) continue;
        await writeMarker(match, { ...structuredClone(recordOf(match)), nextSaveBonus: bonus });
        await deps.post?.(`<p><strong>${esc(actor.name)}</strong>: ${esc(recordOf(match).name)} gets ${bonus > 0 ? "+" : ""}${bonus} on its next save (${esc(treat.trait)} treated).</p>`);
        return "treated";
      }
      return "ignored";
    }
    if (!isCounteractMessage(message)) return "ignored";
    const result = classifyCounteractMessage(message);
    if (!result) {
      console.error(`${MODULE_ID} | #1103: an unreadable counteract message was ignored.`);
      return "ignored";
    }
    for (const actor of (await deps.targetActors(message, result)) ?? []) {
      const beaten = findAfflictions(actor)
        .map((m) => ({ m, def: deps.table.entries.get(recordOf(m).slug) }))
        .filter(({ def }) => def && counteractBeatsCurse({ result, curse: afflictionCounteractTarget(def) }))
        .sort((a, b) => b.def.level - a.def.level);
      if (!beaten.length) continue;
      await endAffliction({ actor, name: actor.name }, beaten[0].m, deps);
      return "removed";
    }
    return "ignored";
  } catch (err) {
    console.error(`${MODULE_ID} | #1103: handling an affliction message failed:`, err?.message);
    return "ignored";
  }
}

/** Removes exposures whose initial save never resolved (combat end).
 * Returns how many were removed; a started affliction stays. */
export async function cleanupPendingExposures(actor) {
  const pending = findAfflictions(actor).filter((m) => recordOf(m).pending === true);
  if (!pending.length) return 0;
  await actor.deleteEmbeddedDocuments("Item", pending.map((m) => m.id));
  return pending.length;
}

let TABLE_CACHE = null;

/** The validated shipped table (fetched once; never rejects: a failure logs
 * and yields an empty table, so exposures report "apply by hand"). */
export async function loadAfflictionTableCached(hashOf) {
  if (TABLE_CACHE) return TABLE_CACHE;
  try {
    const res = await fetch(`modules/${MODULE_ID}/data/npc-afflictions.json`);
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const table = loadAfflictionTable(await res.json(), { hashOf });
    for (const d of table.disabled) console.error(`${MODULE_ID} | #1103: affliction ${d.slug} disabled: ${d.reason}`);
    TABLE_CACHE = table;
    return table;
  } catch (err) {
    console.error(`${MODULE_ID} | #1103: affliction table unavailable:`, err?.message ?? err);
    return { entries: new Map(), disabled: [] };
  }
}
