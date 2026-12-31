/**
 * #2765: the Leucrotta's Sound Mimicry feeding its Luring Cry (pf2e 8.7.2, Bestiary 2), and Graul's Sound Mimicry (a different text). Texts:
 * Sound Mimicry (1 action): "The leucrotta perfectly imitates voices and speech and attempts a Deception check against listeners' Will DC to fool
 * them. The leucrotta gains a +4 bonus to this Deception check if it has listened to the creature it's imitating for at least 10 minutes at any
 * point in the last 24 hours. ..." Luring Cry (2 actions, 60 feet): "Requirements The leucrotta's last action was Sound Mimicry. ... Each creature
 * within the emanation that was deceived by Sound Mimicry must succeed at a Will save (DC 19) or become Fascinated and compelled to move toward the
 * sound of the leucrotta's voice on their turn. Fascinated creatures are also Off-Guard. If the leucrotta attacks, the fascinated condition ends only
 * for the creature that is attacked. If the leucrotta speaks a creature's name while using its Luring Cry, that creature takes a -2 circumstance
 * penalty to their saving throw to resist the ability. On a successful save, a creature is temporarily immune to Luring Cry for 24 hours."
 *
 * The reviewed table (data/npc-sound-mimicry.json) pins each text by `descriptionHash`: a changed text or name disables only its own row. This file
 * holds the table's validator, loader and matcher, the two offers and the two executors. Never imports dungeon-combat.mjs (#2388).
 *
 *  - Sound Mimicry: ONE Deception check (`core.rollSkillTotal`) compared with each listener's Will DC (`core.degreeVsDc`, so a natural 20 or 1 moves
 *    the degree): a listener whose DC is met or beaten is deceived. A listener is a foe with a token, within the entry's 60 feet (the Luring Cry range:
 *    the text names no hearing range) and not deafened. The deceived ids are stored as the combat flag `soundMimicry` = { casterId, round,
 *    deceivedIds }, read only by Luring Cry. The Leucrotta's +4 is a GM toggle, the actor flag `soundMimicryListened` (the module does not track
 *    listening). Voice-based abilities and spells and the language limit are card notes. Graul's text feeds nothing, so it is recognized and never offered.
 *  - Luring Cry: offered only while the event log (creature-events.mjs) says the creature's last action was Sound Mimicry AND the flag is this
 *    creature's, this round, with at least one deceived id. The record is thus ended by the caster's next action (the log no longer answers) and at
 *    the turn's end (the round check); a Luring Cry spends it. Each deceived creature within 60 feet that is not defeated, not immune and not
 *    already carrying it rolls a Will save against DC 19 (21 when the actor flag `luringCrySpeaksNames` is on: a -2 circumstance penalty to the save
 *    is exactly a DC 2 higher). A failure or critical failure (the text lists no critical results) applies Fascinated and Off-Guard for the row's
 *    recordSeconds (the text states no duration: 1 round, an owner-review point) and one module effect holding an ongoing record (npc-ongoing-effects.mjs)
 *    that carries its own `compulsion` (moveToward: `ongoingCompulsionOf` reads it) and `attacked` rule (an attack by the Leucrotta frees exactly that
 *    creature: `onAttacked`). A success or critical success grants the 24-hour immunity.
 *
 * `core`: combatantOpponents(combat, combatant), pf2eDistanceFeet(a, b, gridSize, gridFeet), actionItemSlug(item), featGatingTraits(item),
 * actorHasCondition(actor, slug), rollSkillTotal(actor, skill) -> { total, natural } | null, degreeVsDc(total, dc, natural) -> 0..3,
 * getNpcAbilityImmunityUntil(combat, itemId, targetId), isImmuneToAbility(actor, item), rollSave(combatant, target, item, { save, dc, traits,
 * rollOptions }) -> degree name | null, applyDegree(combat, combatant, item, target, degree, { dc }), createEffect(combatant, item, target, rules,
 * seconds, { name, description, flags }), worldTime?().
 */
import { nearestSquares } from "./troop-reach.mjs"; // #4441
import { descriptionHash } from "./npc-prose-table.mjs";
import { segmentViews, segmentLabel } from "./troop-segments.mjs"; // #4431
import { inEmanationReach } from "./troop-far-edge.mjs"; // #4431
import { getCreatureLog, lastActionWas } from "./creature-events.mjs";
import { carriedRecord, durationWords } from "./npc-ongoing-execute.mjs";
import { fascinatedCardLine } from "./fascinated-ends.mjs"; // #3297

const MODULE_ID = "pf2e-dungeon-crawl";
export const SOUND_MIMICRY_FAMILY = "soundMimicry";
export const LURING_CRY_FAMILY = "luringCry";
export const SOUND_MIMICRY_FLAG = "soundMimicry";
const LISTENED_FLAG = "soundMimicryListened"; // the Leucrotta's +4: it has listened to the imitated creature for 10 minutes
const NAMES_FLAG = "luringCrySpeaksNames"; // the -2 circumstance penalty: the Leucrotta speaks the creature's name
const LISTENED_BONUS = 4;
const KINDS = ["soundMimicry", "luringCry"];
const FOLLOW_UP = "Luring Cry";
const SM_NAME = "Sound Mimicry";

const isObj = (v) => v !== null && typeof v === "object" && !Array.isArray(v);
const isStr = (v) => typeof v === "string" && v.length > 0;
const posInt = (v) => Number.isInteger(v) && v > 0;
const noExtra = (o, keys, where, problems) => {
  const extra = Object.keys(o).filter((k) => !keys.includes(k));
  if (extra.length) problems.push(`${where}: unknown field ${extra.join(", ")}`);
};
const list = (v) => (v == null ? [] : Array.isArray(v) ? v : typeof v[Symbol.iterator] === "function" ? [...v] : []);
const nameOf = (c) => `${c?.segmentTokenId != null ? segmentLabel(c) : ""}${c?.name ?? c?.actor?.name ?? c?.id ?? "a creature"}`; // #4431: a troop segment is named by its label
const worldNow = (core) => (typeof core.worldTime === "function" ? core.worldTime() : (globalThis.game?.time?.worldTime ?? 0));
const TAG = `${MODULE_ID} | #3295:`;

/**
 * #3294: the seam to sound-mimicry-controls.mjs, which imports THIS file (the record reader, the failure applier), so this file cannot import it back.
 * module.mjs registers `{ postCard(card), lastSaveRoll(target) -> { total, natural } | null }`; unregistered (a test, a load before module.mjs ran) both
 * are no-ops: the cards are an extra, never needed for the abilities to work.
 */
let HOST = {};
export function setSoundMimicryHost(host) {
  HOST = host && typeof host === "object" ? host : {};
}
const postCard = async (card) => {
  try {
    await HOST.postCard?.(card);
  } catch (err) {
    console.error(`${MODULE_ID} | #3294: posting the ${card?.kind} card failed:`, err?.message ?? err);
  }
};
const saveRollOf = (target) => {
  try {
    return HOST.lastSaveRoll?.(target) ?? null;
  } catch {
    return null;
  }
};
const flagOf = (actor, key) => actor?.getFlag?.(MODULE_ID, key) ?? actor?.flags?.[MODULE_ID]?.[key];

const ENTRY_KEYS = ["key", "name", "descriptionHash", "kind", "cost", "listenerBonusToggle", "followUp", "rangeFeet", "save", "immuneSeconds", "recordSeconds", "nameDcBonus", "gmNotes", "reviewer", "fixture"];

function entryProblems(e) {
  const p = [];
  if (!isObj(e)) return ["entry must be an object"];
  noExtra(e, ENTRY_KEYS, "entry", p);
  if (!/^mimicry\|[a-z0-9-]+\|[a-z0-9-]+-[0-9a-f]{4}$/.test(String(e.key))) p.push("key must be mimicry|<ability-slug>|<creature-slug>-<hash4>");
  if (!isStr(e.name)) p.push("name required");
  if (!/^[0-9a-f]{14}$/.test(String(e.descriptionHash))) p.push("descriptionHash must be 14 hex digits");
  if (!KINDS.includes(e.kind)) p.push("kind must be soundMimicry or luringCry");
  if (e.kind === "soundMimicry") {
    if (e.cost !== 1) p.push("cost must be 1 for Sound Mimicry (the text's one action)");
    if (typeof e.listenerBonusToggle !== "boolean") p.push("listenerBonusToggle must be a boolean");
    if (e.followUp !== null && e.followUp !== FOLLOW_UP) p.push(`followUp must be null or ${FOLLOW_UP}`);
    if (e.save !== null || e.immuneSeconds !== null || e.recordSeconds !== null || e.nameDcBonus !== null) p.push("a Sound Mimicry row carries no save, immunity, record or name bonus");
  } else if (e.kind === "luringCry") {
    if (e.cost !== 2) p.push("cost must be 2 for Luring Cry (the text's two actions)");
    if (e.listenerBonusToggle !== false || e.followUp !== null) p.push("a Luring Cry row has no listener toggle and no follow-up");
    if (!isObj(e.save) || e.save.stat !== "will" || !posInt(e.save.dc)) p.push("save must be { stat: will, dc }");
    if (!posInt(e.immuneSeconds) || !posInt(e.nameDcBonus)) p.push("immuneSeconds and nameDcBonus must be positive integers");
    if (e.recordSeconds !== null && !posInt(e.recordSeconds)) p.push("recordSeconds must be null (no duration in the text) or seconds");
  }
  if (!(Number.isInteger(e.rangeFeet) && e.rangeFeet >= 5)) p.push("rangeFeet must be a number of feet");
  if (!Array.isArray(e.gmNotes) || !e.gmNotes.every(isStr)) p.push("gmNotes must be a list of notes");
  if (!isStr(e.reviewer)) p.push("reviewer required");
  const f = e.fixture;
  if (!isObj(f) || f.name !== e.name || f.cost !== e.cost || f.descriptionHash !== e.descriptionHash) p.push("fixture must be { name, cost, descriptionHash } with the entry's own values");
  return p;
}

/** Validates the shipped table: `{ entries, problems }`. A bad or duplicate entry is dropped with a problem; the rest still load.
 * Mirrors data/schema/npc-sound-mimicry.schema.json. */
export function validateSoundMimicryTable(raw) {
  const entries = [];
  const problems = [];
  if (!isObj(raw) || !Array.isArray(raw.entries)) return { entries, problems: ["table must be an object with an entries array"] };
  const keys = new Set();
  const pins = new Set();
  raw.entries.forEach((e, i) => {
    const where = `entries[${i}]${isObj(e) && e.key ? ` (${e.key})` : ""}`;
    const bad = entryProblems(e);
    if (bad.length) return problems.push(...bad.map((m) => `${where}: ${m}`));
    const pin = `${e.name}|${e.descriptionHash}`;
    if (keys.has(e.key)) return problems.push(`${where}: duplicate key`);
    if (pins.has(pin)) return problems.push(`${where}: duplicate name and descriptionHash`);
    keys.add(e.key);
    pins.add(pin);
    entries.push(e);
  });
  return { entries, problems };
}

let TABLE_CACHE = null;

/** The validated shipped table. Never rejects: a failure logs and yields no entries; failures are not cached. */
export async function loadSoundMimicryTable() {
  if (TABLE_CACHE) return TABLE_CACHE;
  try {
    const res = await fetch(`modules/${MODULE_ID}/data/npc-sound-mimicry.json`);
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const { entries, problems } = validateSoundMimicryTable(await res.json());
    for (const problem of problems) console.error(`${MODULE_ID} | #2765: skipping Sound Mimicry table ${problem}`);
    TABLE_CACHE = entries;
    return entries;
  } catch (err) {
    console.error(`${MODULE_ID} | #2765: Sound Mimicry table unavailable:`, err?.message ?? err);
    return [];
  }
}

/** The loaded table, or [] before `loadSoundMimicryTable` has resolved. */
export function getSoundMimicryTable() {
  return TABLE_CACHE ?? [];
}

/** Test seam: replaces (or clears, with null) the cached table. */
export function setSoundMimicryTable(entries) {
  TABLE_CACHE = entries;
}

/** The entry whose name and description hash both match `item`, or null. A changed text matches no entry. */
export function soundMimicryEntryFor(item, table = getSoundMimicryTable()) {
  if (!item || !Array.isArray(table) || !table.length) return null;
  const hash = descriptionHash(item?.system?.description?.value);
  return table.find((e) => e.name === item.name && e.descriptionHash === hash) ?? null;
}

/** The creature's Will DC: the live Statistic (`actor.saves.will.dc.value`), else the prepared number (`system.saves.will.dc`, pf2e getTraceData). */
function willDcOf(actor) {
  const live = actor?.saves?.will?.dc?.value;
  if (Number.isFinite(live)) return live;
  const prepared = actor?.system?.saves?.will?.dc;
  const n = typeof prepared === "number" ? prepared : prepared?.value;
  return Number.isFinite(n) ? n : null;
}

/** The stored record when it is a well-formed object, else null. Read through `getFlag` only: an `unsetFlag` shows in an update diff as a truthy
 * ForcedDeletion operator object (v14), never as the record, and a read of the live document is `undefined` once unset. */
export function soundMimicryRecord(combat) {
  const record = combat?.getFlag?.(MODULE_ID, SOUND_MIMICRY_FLAG);
  return isObj(record) ? record : null;
}

/** #3295: the record is spent: deleted with `unsetFlag` (never a `null` written back). True when a record was removed, false when there was none or the
 * write failed (logged). Never throws. `reason` is for the log. */
export async function spendSoundMimicry(combat, reason) {
  try {
    if (!soundMimicryRecord(combat)) return false;
    await combat.unsetFlag(MODULE_ID, SOUND_MIMICRY_FLAG);
    return true;
  } catch (err) {
    console.error(`${TAG} spending the Sound Mimicry record (${reason}) failed:`, err?.message ?? err);
    return false;
  }
}

/** Trigger 2: `combatantId` just took an action (the creature-event funnel's append). Anything but Luring Cry (which spends the record itself on resolution) or the
 * Sound Mimicry that wrote it spends the caster's record. */
export async function onCasterAction(combat, combatantId, event) {
  if (!event || soundMimicryRecord(combat)?.casterId !== combatantId) return false;
  if (event.name === FOLLOW_UP || event.name === SM_NAME) return false;
  return spendSoundMimicry(combat, "the caster acted again");
}

/** Trigger 3: the end of `combatantId`'s turn. */
export async function onCasterTurnEnd(combat, combatantId) {
  if (soundMimicryRecord(combat)?.casterId !== combatantId) return false;
  return spendSoundMimicry(combat, "the caster's turn ended");
}

/** Trigger 4: `combatantId` was defeated or left the combat. */
export async function onCasterGone(combat, combatantId) {
  if (soundMimicryRecord(combat)?.casterId !== combatantId) return false;
  return spendSoundMimicry(combat, "the caster is gone");
}

/** The hooks for triggers 3 and 4 (module.mjs registers them; active GM only so two GM clients spend it once). `deps.isGm()`. */
export function registerSoundMimicryHooks(Hooks, { isGm }) {
  const combatOf = (c, enc) => enc ?? c?.parent ?? c?.combat ?? null;
  const run = (label, fn) => async (...args) => {
    try {
      if (isGm()) await fn(...args);
    } catch (err) {
      console.error(`${TAG} ${label} hook failed:`, err?.message ?? err);
    }
  };
  Hooks.on("pf2e.endTurn", run("endTurn", (c, enc) => onCasterTurnEnd(combatOf(c, enc), c?.id)));
  Hooks.on("updateCombatant", run("updateCombatant", async (c, changes) => {
    if (changes?.defeated === true) await onCasterGone(combatOf(c), c?.id);
  }));
  Hooks.on("deleteCombatant", run("deleteCombatant", (c) => onCasterGone(combatOf(c), c?.id)));
}

const gridOf = (combat) => [combat.scene?.grid?.size ?? 100, combat.scene?.grid?.distance ?? 5];

/** The creatures that hear `combatant`: foes with a token within `rangeFeet`, not defeated, not deafened, whose Will DC is readable. */
function listenersOf(combat, combatant, entry, core) {
  const [gridSize, gridFeet] = gridOf(combat);
  return list(core.combatantOpponents(combat, combatant))
    .filter((c) => c?.token && c.actor && !c.isDefeated && !core.actorHasCondition(c.actor, "deafened"))
    .filter((c) => nearestSquares(combatant, c, gridSize, (tA, tB, gz) => core.pf2eDistanceFeet(tA, tB, gz, gridFeet)) <= entry.rangeFeet) // #4441
    .filter((c) => willDcOf(c.actor) !== null)
    .sort((a, b) => String(a.id).localeCompare(String(b.id)));
}

function vocabularyEntry(item, entry, core, { targetId, affectedIds, summary, family }) {
  return {
    itemId: item.id, slug: core.actionItemSlug(item), name: item.name, family, cost: entry.cost, traits: core.featGatingTraits(item),
    hpFraction: null, tier: 2, effectSummary: null, durationLabel: null, frequencyLabel: null, targetId, affectedIds, summary,
  };
}

/** Whether `actor` carries a reviewed Luring Cry (Sound Mimicry is only worth its action when something can follow it). */
const hasLuringCry = (actor) => list(actor?.items).some((i) => soundMimicryEntryFor(i)?.kind === "luringCry");

/**
 * The vocabulary entries a Sound Mimicry `item` offers: null when `item` is not a reviewed Sound Mimicry, [] when it is but nothing is offered now
 * (Graul's text, no Luring Cry on the creature, no action left, no listener), else one entry. Never throws.
 */
export async function soundMimicryEntries(combat, combatant, item, actionsRemaining, core) {
  try {
    const entry = soundMimicryEntryFor(item);
    if (!entry || entry.kind !== "soundMimicry") return null;
    if (!entry.followUp || !hasLuringCry(combatant.actor) || entry.cost > actionsRemaining) return [];
    const heard = listenersOf(combat, combatant, entry, core);
    if (!heard.length) return [];
    return [vocabularyEntry(item, entry, core, {
      family: SOUND_MIMICRY_FAMILY, targetId: heard[0].id, affectedIds: heard.map((c) => c.id),
      summary: `${item.name} (1 action): Deception against the Will DC of ${heard.map(nameOf).join(", ")}, so that ${entry.followUp} can follow`,
    })];
  } catch (err) {
    console.warn(`${MODULE_ID} | #2765: offering ${item?.name} failed:`, err?.message ?? err);
    return [];
  }
}

/** Runs Sound Mimicry: one Deception check against each listener's Will DC; stores who was deceived. Returns `{ performed, text?, tone?, gmNote? }`. Never throws. */
export async function executeSoundMimicry(combat, combatant, item, candidate, core) {
  const noop = { performed: false };
  try {
    const entry = soundMimicryEntryFor(item);
    if (!entry || entry.kind !== "soundMimicry" || !entry.followUp || entry.cost > (candidate?.cost ?? entry.cost)) return noop;
    const heard = listenersOf(combat, combatant, entry, core);
    if (!heard.length) return noop;
    const rolled = await core.rollSkillTotal(combatant.actor, "deception");
    if (!rolled || !Number.isFinite(rolled.total)) return noop;
    const bonus = entry.listenerBonusToggle && flagOf(combatant.actor, LISTENED_FLAG) === true ? LISTENED_BONUS : 0;
    const total = rolled.total + bonus;
    const results = heard.map((c) => {
      const dc = willDcOf(c.actor);
      return { c, dc, deceived: core.degreeVsDc(total, dc, rolled.natural) >= 2 };
    });
    const deceivedIds = results.filter((r) => r.deceived).map((r) => r.c.id);
    // #3295: nobody deceived writes no record (and a new Sound Mimicry replaces any earlier one: spent, not left to a stale caster)
    if (deceivedIds.length) await combat.setFlag(MODULE_ID, SOUND_MIMICRY_FLAG, { casterId: combatant.id, round: combat.round ?? 0, deceivedIds });
    else await spendSoundMimicry(combat, "a new Sound Mimicry deceived nobody");
    try {
      await item.toMessage?.();
    } catch (err) {
      console.error(`${MODULE_ID} | #2765: posting ${item.name} failed:`, err?.message ?? err);
    }
    await postCard({
      kind: "soundMimicry", combatId: combat.id ?? null, casterId: combatant.id, itemId: item.id ?? null, round: combat.round ?? 0, total, natural: rolled.natural ?? null,
      listenedApplied: bonus > 0, nobodyDeceived: !deceivedIds.length, listeners: results.map((r) => ({ id: r.c.id, name: nameOf(r.c), dc: r.dc, deceived: r.deceived })), used: [],
    });
    const said = results.map((r) => `${nameOf(r.c)} (Will DC ${r.dc}) ${r.deceived ? "is deceived" : "is not"}`).join("; ");
    return {
      performed: true, tone: "success",
      text: `${item.name}: Deception ${total}${bonus ? ` (${rolled.total} + ${bonus}: it has listened to the creature for 10 minutes)` : ""} against the listeners' Will DC: ${said}`,
      gmNote: [...entry.gmNotes, ...(entry.listenerBonusToggle && !bonus ? [`The +${LISTENED_BONUS} for having listened to the imitated creature for 10 minutes is off; set the flag ${LISTENED_FLAG} on ${nameOf(combatant)} to add it.`] : [])].join("\n"),
    };
  } catch (err) {
    console.error(`${MODULE_ID} | #2765: ${item?.name} failed:`, err?.message ?? err);
    return noop;
  }
}

/**
 * The deceived creatures Luring Cry can hit now, or `[]`: the last action in the event log was Sound Mimicry, the stored record is this creature's from
 * this round, and each id is a living creature with a token within the row's range that is not immune and does not already carry this source's record.
 */
function luringTargets(combat, combatant, item, entry, core) {
  const record = combat.getFlag?.(MODULE_ID, SOUND_MIMICRY_FLAG);
  if (!isObj(record) || record.casterId !== combatant.id || record.round !== (combat.round ?? 0) || !Array.isArray(record.deceivedIds) || !record.deceivedIds.length) return [];
  if (!lastActionWas(getCreatureLog(combat, combatant.id), { kind: "ability", name: SM_NAME })) return [];
  const [gridSize, gridFeet] = gridOf(combat);
  const now = worldNow(core);
  const ids = new Set(record.deceivedIds);
  return list(combat.combatants)
    .filter((c) => ids.has(c?.id) && c.token && c.actor && !c.isDefeated && c.id !== combatant.id)
    .flatMap((c) => segmentViews(c)) // #4431: a deceived troop's segments each save, and only those fully within the emanation (NPC Core p. 231)
    .filter((c) => c.token && c.actor && inEmanationReach((a, b) => core.pf2eDistanceFeet(a, b, gridSize, gridFeet), combatant.token, c, entry.rangeFeet, gridSize))
    .filter((c) => !(core.getNpcAbilityImmunityUntil(combat, item.id, c.id) > now) && !core.isImmuneToAbility?.(c.actor, item) && !carriedRecord(c.actor, entry, combatant.id))
    .sort((a, b) => String(a.id).localeCompare(String(b.id)));
}

/** The vocabulary entries a Luring Cry `item` offers: null when it is not a reviewed Luring Cry, [] when nothing is offered now, else one 2-action entry. Never throws. */
export async function luringCryEntries(combat, combatant, item, actionsRemaining, core) {
  try {
    const entry = soundMimicryEntryFor(item);
    if (!entry || entry.kind !== "luringCry") return null;
    if (entry.cost > actionsRemaining) return [];
    const hit = luringTargets(combat, combatant, item, entry, core);
    if (!hit.length) return [];
    return [vocabularyEntry(item, entry, core, {
      family: LURING_CRY_FAMILY, targetId: hit[0].id, affectedIds: hit.map((c) => c.id),
      summary: `${item.name} (2 actions): ${entry.rangeFeet}-foot emanation, Will DC ${entry.save.dc} for the deceived ${hit.map(nameOf).join(", ")}: failure Fascinated and Off-Guard, compelled to move toward its voice`,
    })];
  } catch (err) {
    console.warn(`${MODULE_ID} | #2765: offering ${item?.name} failed:`, err?.message ?? err);
    return [];
  }
}

const conditionIds = (actor, slugs, before) => slugs.map((slug) => actor?.getCondition?.(slug)).filter((cond) => cond?.id && !before.has(cond.id)).map((cond) => cond.id);

const FAILURE_SLUGS = ["fascinated", "off-guard"];

/**
 * Luring Cry's failure on `target` at save DC `dc`: Fascinated and Off-Guard, and the module effect holding the compulsion record (a critical failure is
 * a failure: the text lists none). One place for the executor and the #3294 "name spoken" correction, so both apply exactly the same failure. Returns
 * `{ notes }` (strings for the GM when the record could not be made). A write that throws propagates to the caller.
 */
export async function applyLuringFailure(combat, combatant, item, entry, target, dc, core) {
  const notes = [];
  const now = worldNow(core);
  const traits = [...list(item.system?.traits?.value)];
  const slugs = FAILURE_SLUGS;
  const before = new Set(list(target.actor?.itemTypes?.condition).map((c) => c.id));
  await core.applyDegree(combat, combatant, item, target, { none: false, conditions: slugs.map((slug) => ({ slug, durationSeconds: entry.recordSeconds ?? null })), penalties: [], immuneSeconds: null }, { dc });
  const grantedIds = conditionIds(target.actor, slugs, before);
  const record = {
    key: entry.key, sourceAbility: entry.name, sourceCombatantId: combatant.id, sourceActorId: combatant.actor?.id ?? null,
    save: { stat: entry.save.stat, dc }, grants: slugs.map((slug) => ({ slug, value: null })), expiresAt: entry.recordSeconds == null ? null : now + entry.recordSeconds, nextSaveAt: null,
    decay: null, maxValue: null, extendRounds: 0, immuneUntil: null, traits, outcome: "failure", grantedItemIds: grantedIds,
    // the record carries its own rules (this row is not in the ongoing table): the compulsion toward the Leucrotta's voice, and "if the leucrotta
    // attacks, the fascinated condition ends only for the creature that is attacked" (a critical failure is a failure: the text lists none)
    compulsion: { kind: "moveToward" }, attacked: { failure: "free", criticalFailure: "free" }, round: combat.round ?? 0, itemId: item.id ?? null,
    // the text has no duration: it lasts until the Leucrotta attacks the creature or the encounter ends (cleanupAgentSelfEffectsPass takes the granted conditions too)
    endsWithCombat: true,
  };
  const effect = await core.createEffect(combatant, item, target, [], entry.recordSeconds ?? null, {
    name: entry.name,
    description: `<p>${entry.name}: Fascinated and Off-Guard (until it ends), compelled to move toward the sound of ${nameOf(combatant)}'s voice on its turn. It ends if ${nameOf(combatant)} attacks this creature.</p>`,
    flags: { [MODULE_ID]: { agentSelfEffect: true, ongoing: record } },
  });
  if (!effect) notes.push(`${nameOf(target)}: the ${entry.name} record could not be created; track it by hand`);
  return { notes };
}

/** Runs Luring Cry against the deceived creatures in reach. Returns `{ performed, text?, tone?, gmNote? }`. Never throws. */
export async function executeLuringCry(combat, combatant, item, candidate, core) {
  const noop = { performed: false };
  try {
    const entry = soundMimicryEntryFor(item);
    if (!entry || entry.kind !== "luringCry" || entry.cost > (candidate?.cost ?? entry.cost)) return noop;
    const targets = luringTargets(combat, combatant, item, entry, core);
    if (!targets.length) return noop;
    try {
      await item.toMessage?.();
    } catch (err) {
      console.error(`${MODULE_ID} | #2765: posting ${item.name} failed:`, err?.message ?? err);
    }
    await spendSoundMimicry(combat, "Luring Cry resolved"); // #3295: the record is spent (deleted, not nulled): a Luring Cry needs a new Sound Mimicry
    const named = flagOf(combatant.actor, NAMES_FLAG) === true;
    const dc = entry.save.dc + (named ? entry.nameDcBonus : 0);
    const traits = [...list(item.system?.traits?.value)];
    const lines = [];
    const cardTargets = [];
    const notes = [];
    for (const target of targets) {
      try {
        const outcome = await core.rollSave(combatant, target, item, { save: entry.save.stat, dc, traits, rollOptions: [] });
        if (!["criticalSuccess", "success", "failure", "criticalFailure"].includes(outcome)) {
          lines.push(`${nameOf(target)}: no save result`);
          notes.push(`${nameOf(target)}: no save result; resolve ${item.name} by hand`);
          continue;
        }
        const roll = saveRollOf(target); // #3294: the creature's save total and natural, so the "name spoken" correction can re-read it against DC +2
        cardTargets.push({ id: target.id, name: nameOf(target), dc, outcome, total: Number.isFinite(roll?.total) ? roll.total : null, natural: Number.isFinite(roll?.natural) ? roll.natural : null });
        if (outcome === "success" || outcome === "criticalSuccess") {
          await core.applyDegree(combat, combatant, item, target, { none: true, conditions: [], penalties: [], immuneSeconds: entry.immuneSeconds }, { dc });
          lines.push(`${nameOf(target)} succeeds the Will DC ${dc} save (immune for ${durationWords(entry.immuneSeconds)})`);
          continue;
        }
        const failed = await applyLuringFailure(combat, combatant, item, entry, target, dc, core);
        notes.push(...failed.notes);
        lines.push(`${nameOf(target)} fails the Will DC ${dc} save (Fascinated and Off-Guard until it ends, compelled to move toward ${nameOf(combatant)}'s voice)`);
      } catch (err) {
        console.error(`${MODULE_ID} | #2765: ${item.name} against ${nameOf(target)} failed:`, err?.message ?? err);
        notes.push(`${nameOf(target)}: ${item.name} failed (${err?.message ?? err}); resolve it by hand`);
      }
    }
    if (!named) notes.push(`Speaking a creature's name gives it a -2 circumstance penalty to the save; set the flag ${NAMES_FLAG} on ${nameOf(combatant)} to apply it (DC ${entry.save.dc + entry.nameDcBonus}).`);
    notes.push(...entry.gmNotes);
    if (lines.some((l) => / fails the Will DC /.test(l))) notes.push(fascinatedCardLine); // #3297: what ends the Fascinated this applied
    if (cardTargets.length) await postCard({ kind: "luringCry", combatId: combat.id ?? null, casterId: combatant.id, itemId: item.id ?? null, round: combat.round ?? 0, named, nameDcBonus: entry.nameDcBonus, targets: cardTargets, used: [] });
    return { performed: true, tone: "success", text: `${item.name}: ${lines.join("; ")}${named ? ` (speaking their names: a -2 circumstance penalty to the saves, DC ${dc})` : ""}`, gmNote: notes.join("\n") };
  } catch (err) {
    console.error(`${MODULE_ID} | #2765: ${item?.name} failed:`, err?.message ?? err);
    return noop;
  }
}
