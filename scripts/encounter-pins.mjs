/**
 * #1222: pure helpers for "required creatures" pinned to an encounter force.
 * A pin is `{ pack, id, name, level, count }` -- a compendium reference with
 * name/level snapshots. No Foundry globals here, so everything is unit-tested.
 */

/** Most distinct pinned creatures one force may hold (the spec leaves the cap to the plan). */
export const MAX_PINS_PER_FORCE = 10;
const MAX_COUNT = 20;

export const pinKey = (pin) => `${pin?.pack}|${pin?.id}`;

function clampCount(v) {
  const n = Math.floor(Number(v));
  if (!Number.isFinite(n) || n < 1) return 1;
  return Math.min(MAX_COUNT, n);
}

/** Coerce anything to a clean, de-duplicated, capped pin array. Never throws. */
export function normalizePins(raw) {
  if (!Array.isArray(raw)) return [];
  const byKey = new Map();
  for (const e of raw) {
    if (!e || typeof e !== "object") continue;
    const pack = String(e.pack ?? "").trim();
    const id = String(e.id ?? "").trim();
    const level = typeof e.level === "number" || (typeof e.level === "string" && e.level.trim() !== "") ? Number(e.level) : NaN;
    if (!pack || !id || !Number.isFinite(level)) continue;
    const count = clampCount(e.count);
    const key = `${pack}|${id}`;
    const have = byKey.get(key);
    if (have) have.count = Math.min(MAX_COUNT, have.count + count);
    else if (byKey.size < MAX_PINS_PER_FORCE) {
      byKey.set(key, { pack, id, name: String(e.name ?? "").trim() || id, level, count });
    }
  }
  return [...byKey.values()];
}

/** Add one of `entry` ({ pack, id, name, level }); increments when already pinned. */
export function addPin(pins, entry) {
  const list = normalizePins(pins);
  const key = pinKey(entry);
  if (list.some((p) => pinKey(p) === key)) {
    return list.map((p) => (pinKey(p) === key ? { ...p, count: Math.min(MAX_COUNT, p.count + 1) } : p));
  }
  return normalizePins([...list, { ...entry, count: 1 }]);
}

export const removePin = (pins, key) => normalizePins(pins).filter((p) => pinKey(p) !== key);

export const setPinCount = (pins, key, count) =>
  normalizePins(pins).map((p) => (pinKey(p) === key ? { ...p, count: clampCount(count) } : p));

/** Total XP of the pins against a party level, via the module's `xpFor` (clamps offsets to -4..+4). */
export function pinnedXp(pins, partyLevel, xpFor) {
  return normalizePins(pins).reduce((sum, p) => sum + p.count * xpFor(p.level - partyLevel), 0);
}

/** Budget left for the generated filler; never negative. */
export const fillerCap = (cap, pinnedXpTotal) => Math.max(0, cap - pinnedXpTotal);

/** Roster `foes` entries for the pins, tagged `pinned: true`. */
export function pinnedFoes(pins) {
  return normalizePins(pins).map((p) => ({
    pack: p.pack,
    id: p.id,
    name: p.name,
    level: p.level,
    count: p.count,
    pinned: true,
  }));
}

export function pinSummary(pins) {
  const list = normalizePins(pins);
  return { distinct: list.length, total: list.reduce((n, p) => n + p.count, 0) };
}
