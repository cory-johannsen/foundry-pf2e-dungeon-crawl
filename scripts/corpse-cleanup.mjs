/**
 * #902: remove an emptied loot corpse (token + loot actor) unless a living
 * creature on the scene could still use it through a corpse ability.
 * The first half is pure over token/actor snapshots, like `corpses.mjs`.
 * #1067 (loot-to-stash) can reuse `isLootEmpty` / `removeCorpse`.
 */
import { readCorpseRecord, isConsumedBy, isVanished } from "./corpses.mjs";
import { LOOTABLE_ITEM_TYPES } from "./treasure.mjs";
import { parseSelfAbility } from "./npc-self-parse.mjs";
import { readMerge as mergeOf } from "./corpselight.mjs"; // #2301
import { isDroppedWeaponToken } from "./dropped-weapon.mjs"; // #2277

/** Window for Necro Puppeteer, which records none: the corpse-targeting
 * abilities' 24 hours (spec). */
const TARGETING_DEFAULT_WINDOW_SECONDS = 86400;

/** True when `actor` holds no lootable item and no coins (the same reads the
 * loot conversion in dungeon-combat.mjs uses). */
export function isLootEmpty(actor) {
  const items = Array.from(actor?.items ?? []);
  if (items.some((i) => LOOTABLE_ITEM_TYPES.includes(i.type))) return false;
  const coins = actor?.inventory?.coins;
  const coinsObj = coins?.toObject?.() ?? { ...(coins ?? {}) };
  return !Object.values(coinsObj).some((v) => Number(v) > 0);
}

/** Mirrors `actionItemSlug` in dungeon-combat.mjs (the consumed-by key). */
function abilitySlug(item) {
  const fromName = String(item?.name ?? "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/(^-|-$)/g, "");
  return item?.slug || fromName || item?.id;
}

/** The corpse abilities `actor` carries, each with the age window the real
 * parsers read and whether using it records consumption on the corpse. */
export function corpseAbilitiesOf(actor) {
  const out = [];
  for (const item of Array.from(actor?.items ?? [])) {
    const d = parseSelfAbility(item);
    if (!d) continue;
    let window = null;
    let oncePerCorpse = true;
    if (d.corpse) {
      window = d.corpse.maxAgeSeconds;
      oncePerCorpse = !!d.corpse.oncePerCorpse;
    } else if (d.family === "corpseCollect") window = d.params.maxAgeSeconds;
    else if (d.family === "corpseInfuse" || d.family === "corpseStrikeTransform") window = d.params.windowSeconds;
    else if (d.family === "corpseMoveBlast") {
      window = TARGETING_DEFAULT_WINDOW_SECONDS;
      oncePerCorpse = false; // moving a corpse never consumes it
    }
    if (Number.isFinite(window) || window === Infinity) out.push({ slug: abilitySlug(item), maxAgeSeconds: window, oncePerCorpse });
  }
  return out;
}

/** Whether some living creature could still use this corpse at `now`. */
export function isCorpseUsable(token, livingTokens, now) {
  const record = readCorpseRecord(token);
  if (!record || !Number.isFinite(now)) return false;
  if (isVanished(token)) return false; // #1938: no ability can use a body that vanished; its gear is all that is left
  const age = now - record.diedAtWorldTime;
  for (const living of livingTokens ?? []) {
    if (living.id === token.id) continue;
    const eater = living.uuid ?? living.actor?.uuid;
    for (const ab of corpseAbilitiesOf(living.actor)) {
      if (age < 0 || age > ab.maxAgeSeconds) continue;
      if (ab.oncePerCorpse && isConsumedBy(record, eater, ab.slug)) continue;
      return true;
    }
  }
  return false;
}

/** Empty, recorded, non-party, unusable: safe to delete. */
export function isRemovableCorpse(token, livingTokens, now) {
  // #2277: a dropped firearm's loot token has no corpse record and no corpse ability can use it: it goes once its loot is gone.
  if (isDroppedWeaponToken(token)) return !!token.actor && isLootEmpty(token.actor);
  const record = readCorpseRecord(token);
  if (!record || record.pc) return false;
  // #2301: a corpse a corpselight is merged with is hidden, not spent; it returns when the merge collapses.
  if ((livingTokens ?? []).some((l) => token?.id && mergeOf(l.actor)?.corpseTokenId === token.id)) return false;
  if (!token.actor || !isLootEmpty(token.actor)) return false;
  return !isCorpseUsable(token, livingTokens, now);
}

// ---- runtime half ----

/** One constant: how long an emptied corpse lingers before the re-check. */
export const CORPSE_CLEANUP_DELAY_MS = 5000;

const pendingRechecks = new Map();

const isActiveGm = () => !!globalThis.game?.users?.activeGM?.isSelf;

/** Living creatures on `scene`: have an actor, not in the party, not
 * defeated, and not themselves a corpse. */
export function livingSceneTokens(scene) {
  const party = new Set((globalThis.game?.actors?.party?.members ?? []).map((m) => m.id));
  return Array.from(scene?.tokens ?? []).filter(
    (t) => t.actor && !party.has(t.actor.id) && !t.combatant?.isDefeated && !readCorpseRecord(t),
  );
}

/** Deletes the corpse token, then its loot actor. Logs and returns false on
 * failure (the run-end sweep is the safety net). */
export async function removeCorpse(token) {
  try {
    const actorId = token.actor?.id;
    await token.delete();
    if (actorId) await globalThis.Actor.deleteDocuments([actorId]);
    return true;
  } catch (err) {
    console.error("pf2e-dungeon-crawl | #902: removing a looted corpse failed:", err?.message ?? err);
    return false;
  }
}

/** Re-checks `token` after the delay and removes it if still removable. One
 * timer per token id; a new call replaces the old. Active GM only. */
export function scheduleCorpseRecheck(
  token,
  { delayMs = CORPSE_CLEANUP_DELAY_MS, now = () => globalThis.game?.time?.worldTime, living = () => livingSceneTokens(token.parent) } = {},
) {
  if (!isActiveGm() || !token?.id) return;
  clearTimeout(pendingRechecks.get(token.id));
  const timer = setTimeout(async () => {
    pendingRechecks.delete(token.id);
    try {
      if (!isActiveGm()) return;
      if (isRemovableCorpse(token, living(), now())) await removeCorpse(token);
    } catch (err) {
      console.error("pf2e-dungeon-crawl | #902: corpse re-check failed:", err?.message ?? err);
    }
  }, delayMs);
  pendingRechecks.set(token.id, timer);
}

/** Cancels every pending re-check (combat or scene change). */
export function cancelPendingCorpseRechecks() {
  for (const timer of pendingRechecks.values()) clearTimeout(timer);
  pendingRechecks.clear();
}

/** Removes every removable corpse on `scene` (active GM only); returns the count. */
export async function sweepEmptiedCorpses(scene) {
  if (!isActiveGm()) return 0;
  const tokens = Array.from(scene?.tokens ?? []);
  const livingTokens = livingSceneTokens(scene);
  const now = globalThis.game?.time?.worldTime;
  let removed = 0;
  for (const token of tokens) {
    try {
      if (isRemovableCorpse(token, livingTokens, now) && (await removeCorpse(token))) removed += 1;
    } catch (err) {
      console.error("pf2e-dungeon-crawl | #902: corpse sweep failed:", err?.message ?? err);
    }
  }
  return removed;
}

/** Hook handler: a loot actor's inventory changed; re-check its scene token(s). */
export function handleCorpseLootChange(parentActor) {
  if (!parentActor || parentActor.type !== "loot") return;
  const scene = globalThis.game?.scenes?.viewed ?? globalThis.game?.canvas?.scene;
  for (const token of Array.from(scene?.tokens ?? [])) {
    if (token.actor?.id === parentActor.id) scheduleCorpseRecheck(token);
  }
}
