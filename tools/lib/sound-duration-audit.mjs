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
