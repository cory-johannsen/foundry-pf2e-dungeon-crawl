// #4195: the pure audit of expanded slot pools: sounds over the length limit, sounds whose length cannot be read, and sounds on both a hit and a miss list.
// `slots` is `{ slot: [game path] }` (already expanded), `durationOf(path)` the length in seconds or null. No file is read here.
import { MAX_POOL_SOUND_SECONDS } from "../../scripts/sound-duration.mjs";
import { isHitSlot, isMissSlot } from "../../scripts/sound-slots.mjs";

const decoded = (p) => {
  try {
    return decodeURIComponent(p);
  } catch {
    return p;
  }
};

export function auditPools({ slots, durationOf, limit = MAX_POOL_SOUND_SECONDS }) {
  const long = [];
  const unknown = [];
  const overlaps = [];
  const hitOf = new Map();
  for (const [slot, pool] of Object.entries(slots ?? {})) if (isHitSlot(slot)) for (const p of pool) if (!hitOf.has(decoded(p))) hitOf.set(decoded(p), slot);
  for (const [slot, pool] of Object.entries(slots ?? {})) {
    for (const p of pool) {
      const seconds = durationOf(p);
      if (typeof seconds !== "number" || !Number.isFinite(seconds)) unknown.push({ slot, path: p });
      else if (seconds > limit) long.push({ slot, path: p, seconds, onlyChoice: pool.length === 1 });
      if (isMissSlot(slot) && hitOf.has(decoded(p))) overlaps.push({ path: p, hit: hitOf.get(decoded(p)), miss: slot });
    }
  }
  return { long, unknown, overlaps };
}

/**
 * #4282: the coverage of one project override file (`data/sound-overrides/<id>.json`) over `slotKeys`: how many slots it maps (a non-empty list),
 * how many it leaves unmapped on purpose (a key of `unmapped` it does not also map), and the slot keys that are neither. Pure; a missing or
 * malformed `raw` maps nothing.
 */
export function overrideCoverage({ id, raw, slotKeys }) {
  const object = (v) => (v && typeof v === "object" && !Array.isArray(v) ? v : {});
  const slots = object(raw?.slots);
  const unmapped = object(raw?.unmapped);
  const mapped = slotKeys.filter((k) => Array.isArray(slots[k]) && slots[k].length > 0);
  const onPurpose = slotKeys.filter((k) => !mapped.includes(k) && Object.hasOwn(unmapped, k));
  const missing = slotKeys.filter((k) => !mapped.includes(k) && !onPurpose.includes(k));
  return { id, mapped: mapped.length, total: slotKeys.length, unmappedOnPurpose: onPurpose.length, missing };
}
