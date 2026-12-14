/**
 * #2346: a model of the spells in play and who controls them.
 *
 * One record per spell in play, held on the scene flag `spellsInPlay` (a plain object keyed by source id: `region:<id>` for a
 * spell Region PF2e placed, `spell:<id>` for a hand-registered fire, `token:<id>` for a tagged fire, the ids
 * `fire-sources.mjs` already uses):
 *   { sourceId, regionId | null, name, rank | null, controllerTokenId, controllerActorUuid, sustained, maxRounds | null,
 *     beganRound, sustainedRound, until: { round, turn } | null, takenFromEnemy, since }
 * `sustained` and `maxRounds` come from the spell item's `system.duration` (resolved through the Region origin, as
 * `resolveSpellOrigin` does), never typed. Records are created lazily: on `transferControl` and `recordFromRegion`, never
 * for every Region up front. `transferControl` is the one entry point that moves control from one creature to another
 * (Manipulate Flames: "the original caster loses control of the spell ... control is transferred to the dragon, and the
 * dragon counts as having Sustained the Spell with this action (if applicable)").
 *
 * Pure over scene-like objects: a Foundry document is only touched through `getFlag`, `setFlag` and `update`. It imports no
 * fire code (`fire-sources.mjs` imports this store, never the reverse).
 */
import { resolveSpellOrigin } from "./magical-darkness.mjs";

const MODULE_ID = "pf2e-dungeon-crawl";
const FLAG = "spellsInPlay";

const isPlainObject = (v) => !!v && typeof v === "object" && !Array.isArray(v);
const listOf = (collection) => Array.from(collection?.contents ?? collection ?? []);

/** Rounds in one unit of a duration text (1 round = 6 s, 1 minute = 10 rounds, 1 hour = 600, 1 day = 14400). */
const ROUNDS_PER = { round: 1, minute: 10, hour: 600, day: 14400 };

/**
 * `system.duration` -> `{ sustained, maxRounds }`. `sustained` is `duration.sustained === true` or a `value` naming
 * "sustained" (the system's own migration builds the flag the same way); `maxRounds` reads "1 round", "1 minute", "sustained
 * up to 10 minutes", "1 hour" and is null for anything else ("until the next daily preparations", "1d4 rounds", empty).
 */
export function parseSpellDuration(duration) {
  if (!isPlainObject(duration)) return { sustained: false, maxRounds: null };
  const text = typeof duration.value === "string" ? duration.value : "";
  const sustained = duration.sustained === true || /\bsustained\b/i.test(text);
  const m = text.match(/(?:^|[^\w])(\d+)\s*(round|minute|hour|day)s?\b/i);
  const maxRounds = m ? Number(m[1]) * ROUNDS_PER[m[2].toLowerCase()] : null;
  return { sustained, maxRounds };
}

/** Every record on `scene` as a plain object keyed by source id; `{}` for a missing, null or malformed flag. */
export function readRecords(scene) {
  const all = scene?.getFlag?.(MODULE_ID, FLAG);
  return isPlainObject(all) ? all : {};
}

/** The record of `sourceId`, or null. */
export function recordOf(scene, sourceId) {
  const record = readRecords(scene)[sourceId];
  return isPlainObject(record) ? record : null;
}

/** Stores `record` under its `sourceId`. Foundry merges the object into the flag, so other sources keep theirs. */
export async function writeRecord(scene, record) {
  await scene.setFlag(MODULE_ID, FLAG, { [record.sourceId]: record });
  return record;
}

/** Removes the record of `sourceId` (a merge cannot delete a key: Foundry's `-=` path). Nothing is written when there is none. */
export async function dropRecord(scene, sourceId) {
  if (!recordOf(scene, sourceId)) return;
  await scene.update({ [`flags.${MODULE_ID}.${FLAG}.-=${sourceId}`]: null });
}

function resolveSync(uuid) {
  try {
    return typeof globalThis.fromUuidSync === "function" && uuid ? (globalThis.fromUuidSync(uuid) ?? null) : null;
  } catch {
    return null;
  }
}

/** The spell item that placed `region` (actor uuid -> item uuid, else the actor's own item by id), or null. */
function originItem(origin) {
  const actor = resolveSync(origin?.actor);
  return resolveSync(origin?.uuid) ?? actor?.items?.get?.(String(origin?.uuid ?? "").split(".").pop()) ?? null;
}

/** A fresh record with nothing known about the spell (a tagged fire has no spell item). */
function blankRecord(sourceId, round) {
  return {
    sourceId, regionId: sourceId.startsWith("region:") ? sourceId.slice("region:".length) : null, name: null, rank: null,
    controllerTokenId: null, controllerActorUuid: null, sustained: false, maxRounds: null,
    beganRound: round ?? null, sustainedRound: null, until: null, takenFromEnemy: false, since: round ?? null,
  };
}

/** The record a spell Region would carry, not yet written; null when `region` is not a spell's. */
function buildFromRegion(scene, region, round) {
  const origin = region?.flags?.pf2e?.origin;
  if (!region?.id || !isPlainObject(origin) || origin.type !== "spell") return null;
  const resolved = resolveSpellOrigin(region);
  const duration = parseSpellDuration(originItem(origin)?.system?.duration);
  const caster = typeof origin.actor === "string" && origin.actor ? origin.actor : null;
  const token = caster ? listOf(scene?.tokens).find((t) => t?.actor?.uuid === caster) : null;
  return {
    ...blankRecord(`region:${region.id}`, round),
    name: resolved?.name ?? origin.name ?? region.name ?? null, rank: Number.isFinite(resolved?.rank) ? resolved.rank : null,
    controllerTokenId: token?.id ?? null, controllerActorUuid: caster, ...duration, sustainedRound: round ?? null,
  };
}

/**
 * The record of a spell Region: the existing one untouched, else one built from the Region's origin and the resolved spell
 * item (the caster as first controller) and written. Null, with no write, for a Region no spell placed.
 */
export async function recordFromRegion(scene, region, { round = null } = {}) {
  if (!region?.id) return null;
  const existing = recordOf(scene, `region:${region.id}`);
  if (existing) return existing;
  const built = buildFromRegion(scene, region, round);
  return built ? writeRecord(scene, built) : null;
}

/**
 * Takes the spell `sourceId` from whoever controls it: the controller is replaced by `newController` `{ tokenId,
 * actorUuid }`, the record counts as sustained for `round` and lasts until `until` (`{ round, turn }`, the end of the new
 * controller's next turn). The record is created if the spell has none (from the Region when `sourceId` is one, else
 * blank). A failed write rejects: the caller reports it.
 */
export async function transferControl(scene, sourceId, newController, { round = null, until = null, takenFromEnemy = false, region = null } = {}) {
  const regionId = sourceId.startsWith("region:") ? sourceId.slice("region:".length) : null;
  const base = recordOf(scene, sourceId)
    ?? buildFromRegion(scene, region ?? (regionId ? scene?.regions?.get?.(regionId) : null), round)
    ?? blankRecord(sourceId, round);
  return writeRecord(scene, {
    ...base, controllerTokenId: newController?.tokenId ?? null, controllerActorUuid: newController?.actorUuid ?? null,
    beganRound: base.beganRound ?? round, sustainedRound: round, until: until ?? null, takenFromEnemy: takenFromEnemy === true, since: round,
  });
}
