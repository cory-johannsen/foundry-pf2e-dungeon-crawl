/**
 * #902: remove an emptied loot corpse (token + loot actor) unless a living
 * creature on the scene could still use it through a corpse ability.
 * The first half is pure over token/actor snapshots, like `corpses.mjs`.
 * #1067 (loot-to-stash) can reuse `isLootEmpty` / `removeCorpse`.
 */
import { readCorpseRecord, isConsumedBy } from "./corpses.mjs";
import { LOOTABLE_ITEM_TYPES } from "./treasure.mjs";
import { parseSelfAbility } from "./npc-self-parse.mjs";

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
    if (Number.isFinite(window)) out.push({ slug: abilitySlug(item), maxAgeSeconds: window, oncePerCorpse });
  }
  return out;
}

/** Whether some living creature could still use this corpse at `now`. */
export function isCorpseUsable(token, livingTokens, now) {
  const record = readCorpseRecord(token);
  if (!record || !Number.isFinite(now)) return false;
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
  const record = readCorpseRecord(token);
  if (!record || record.pc) return false;
  if (!token.actor || !isLootEmpty(token.actor)) return false;
  return !isCorpseUsable(token, livingTokens, now);
}
