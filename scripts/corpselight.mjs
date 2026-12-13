/**
 * #2301: the pure state of the Corpselight (Abomination Vaults book 1): Wisp Form and Claim Corpse. A corpselight is in WISP FORM unless it
 * has merged with a corpse; the merge is the module's own state, `flags.pf2e-dungeon-crawl.corpselightMerge = { corpseTokenId,
 * corpseActorId?, effectKind: "fleshy" | "skeletal", effectItemId, claimedAt }` on the corpselight ACTOR. "Wisp form is the absence of a
 * merge": `isWispForm` is a corpselight (the pinned Wisp Form item) with no merge flag. The Foundry-touching claim, collapse and end-of-turn
 * loss are in corpselight-hooks.mjs, which hands them the readers here. Imports only the description hash.
 */
import { descriptionHash } from "./npc-prose-table.mjs";

const MODULE_ID = "pf2e-dungeon-crawl";
export const MERGE_FLAG = "corpselightMerge";
export const WISP_TURN_FLAG = "wispAtTurnStart";

/** The pinned Wisp Form passive (pf2e 8.7.2 `corpselight.json`); a changed text stops the actor reading as a corpselight. */
const WISP_FORM = Object.freeze({ name: "Wisp Form", descriptionHash: "0f8df79461b614" });

/** "A Medium or Small corpse that hasn't been claimed by a corpselight in the past 24 hours." */
export const CLAIM_WINDOW_SECONDS = 86400;
/** "A flat DC 16 check at the end of its turn" while in wisp form. */
export const WISP_FLAT_DC = 16;

const flagOf = (doc, key) => doc?.getFlag?.(MODULE_ID, key) ?? doc?.flags?.[MODULE_ID]?.[key];

/** Whether `actor` carries the pinned Wisp Form item (name and description hash). */
export function isCorpselight(actor) {
  return Array.from(actor?.items ?? []).some((i) => i?.name === WISP_FORM.name && descriptionHash(i?.system?.description?.value) === WISP_FORM.descriptionHash);
}

/** The merge record, or null. */
export function readMerge(actor) {
  const merge = flagOf(actor, MERGE_FLAG);
  return merge && typeof merge === "object" ? merge : null;
}

export const isMerged = (actor) => readMerge(actor) !== null;

/** A corpselight with no merge. */
export const isWispForm = (actor) => isCorpselight(actor) && !isMerged(actor);

/** Skeletal when the corpse's recorded traits include `skeleton` or its name says skeleton/skeletal; otherwise fleshy (the spec's reading). */
export function chooseClaimEffect(record) {
  const traits = Array.from(record?.traits ?? []).map(String);
  if (traits.includes("skeleton") || /skeleton|skeletal/i.test(String(record?.name ?? ""))) return "skeletal";
  return "fleshy";
}

/** Whether no corpselight claimed this corpse in the window before `now` (a missing clock never opens it). */
export function claimWindowOpen(record, now, windowSeconds = CLAIM_WINDOW_SECONDS) {
  if (!Number.isFinite(Number(now))) return false;
  const at = record?.claimedByCorpselightAt;
  if (at === undefined || at === null || !Number.isFinite(Number(at))) return true;
  return Number(now) - Number(at) >= windowSeconds;
}

/**
 * Whether the scene is sunlit (Sunlight Powerlessness): its environment is globally lit at its own darkness, the same test
 * `light-adapter.mjs` makes for the baseline. `null` = cannot tell (no environment or darkness level). A token light or a daylight
 * Region is not read.
 */
export function sceneIsSunlit(scene) {
  const env = scene?.environment;
  const level = Number(env?.darknessLevel);
  if (!env || !Number.isFinite(level) || !env.globalLight) return null;
  const g = env.globalLight;
  const min = Number(g.darkness?.min ?? 0);
  const max = Number(g.darkness?.max ?? 1);
  return g.enabled === true && level >= min && level <= max;
}

/** Whether a flat check total fails the wisp's DC 16 check (an unreadable total fails nothing). */
export const wispLossFails = (total) => Number.isFinite(Number(total)) && Number(total) < WISP_FLAT_DC;

/** `{ hp: 1, effectItemId, corpseTokenId }` for a merged actor reduced to 0 HP; null when it is not merged. */
export function collapseOutcome(actor) {
  const merge = readMerge(actor);
  return merge ? { hp: 1, effectItemId: merge.effectItemId ?? null, corpseTokenId: merge.corpseTokenId ?? null } : null;
}

/**
 * "A wisp can take no actions other than Claim Corpse or Fly." The module has one move candidate for a mover (`stride`, which a creature with a
 * fly Speed makes by its best Speed; the corpselight's land and fly Speeds are both 25 ft), so it stands for Fly; End Turn is never an action.
 */
export function wispFormAllows(candidate) {
  if (candidate?.type === "endTurn" || candidate?.type === "stride") return true;
  return candidate?.type === "npcSelf" && candidate?.family === "corpseClaim";
}

/** `candidates` without what a wisp-form corpselight cannot do; the same array for anything else. */
export function dropWispRestricted(candidates, actor) {
  if (!isWispForm(actor)) return candidates;
  const kept = candidates.filter(wispFormAllows);
  return kept.length === candidates.length ? candidates : kept;
}
