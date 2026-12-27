/**
 * #2289: an hourly reaction frequency (#3653 adds PT10M and PT1M the same way; `system.frequency { value, max, per: "PT1H" }`, Grit and Tenacity). PF2e refills a frequency only
 * at daily preparation or rest, never hourly, and the module had no hourly refill. So spending a `PT1H` use also stamps
 * `flags.pf2e-dungeon-crawl.frequencyRefillAt = worldTime + 3600` on the item, and the use counts as available again once the world clock
 * reaches the stamp. Spending from a due frequency starts from `max`, which is the refill. Per-day, per-round and unknown `per` values
 * carry no stamp and behave exactly as before. No imports: the collector and the spend (combat-leaves-2/-3) hand it the item and the clock.
 */
const MODULE = "pf2e-dungeon-crawl";
const REFILL_FLAG = "frequencyRefillAt";

/** #3653: the per-values the module refills by the world clock, in seconds: a minute, ten minutes and an hour. */
const PER_SECONDS = Object.freeze({ PT1M: 60, PT10M: 600, PT1H: 3600 });

/** Seconds in a frequency's `per`, for the timed ones only (PT1M, PT10M, PT1H); every other `per` (day, round, turn, PT24H, ...) is null. */
export function perSeconds(per) {
  return Object.hasOwn(PER_SECONDS, per) ? PER_SECONDS[per] : null;
}

function refillAt(item) {
  const stamp = item?.getFlag?.(MODULE, REFILL_FLAG) ?? item?.flags?.[MODULE]?.[REFILL_FLAG];
  return Number.isFinite(Number(stamp)) && stamp !== null && stamp !== undefined ? Number(stamp) : null;
}

/** Whether an hourly frequency's stamped refill time has been reached (false without a stamp, a clock or an hourly `per`). */
function refillDue(item, now) {
  if (perSeconds(item?.system?.frequency?.per) === null || !Number.isFinite(Number(now))) return false;
  const at = refillAt(item);
  return at !== null && Number(now) >= at;
}

/** Whether the item's frequency leaves a use: a use left, or an hourly refill that has come due. No frequency is always available. */
export function isFrequencyAvailable(item, now) {
  const frequency = item?.system?.frequency;
  if (!frequency) return true;
  return frequency.value > 0 || refillDue(item, now);
}

/**
 * #3338: the `item.update` data that locks the feat for `seconds` of world time (Sacred Defense's critical failure: "You cannot attempt
 * to call to your deity again for 1 day"): no use left, and for a timed frequency the refill stamp pushed out to `now + seconds`, which
 * is when the use counts as available again. A frequency with no timed `per` just loses its use (it returns at the daily refill); null
 * with no frequency to lock.
 */
export function frequencyLockUpdate(item, now, seconds) {
  const frequency = item?.system?.frequency;
  if (!frequency) return null;
  const update = { "system.frequency.value": 0 };
  if (perSeconds(frequency.per) !== null && Number.isFinite(Number(now)) && Number.isFinite(Number(seconds))) update[`flags.${MODULE}.${REFILL_FLAG}`] = Number(now) + Number(seconds);
  return update;
}

/**
 * #4034: a once-per-day feat whose pack item has NO `system.frequency` (Ghost Strike: the prose says once per day, the field is null), so nothing counted its
 * uses. The record is the item's own day frequency, spent: `{ value: 0, max: 1, per: "day" }`, the shape pf2e's sheet writes with its "add frequency" button.
 * The offer gates (`isFrequencyAvailable`) then see no use left, and pf2e's rest (`recharge`: a day frequency below max returns to max) restores it, with no
 * store of the module's own. Null when the item already has a frequency (it spends through `frequencySpendUpdate`) or there is no item.
 */
export function dailyUseRecordUpdate(item) {
  if (!item || item.system?.frequency) return null;
  return { "system.frequency": { value: 0, max: 1, per: "day" } };
}

/** The `item.update` data that spends one use (from `max` when the refill is due) and, for an hourly frequency, stamps the next refill; null with no numeric use count. */
export function frequencySpendUpdate(item, now) {
  const frequency = item?.system?.frequency;
  if (!frequency || typeof frequency.value !== "number") return null;
  const from = refillDue(item, now) && typeof frequency.max === "number" ? frequency.max : frequency.value;
  const update = { "system.frequency.value": Math.max(0, from - 1) };
  const seconds = perSeconds(frequency.per);
  if (seconds !== null && Number.isFinite(Number(now))) update[`flags.${MODULE}.${REFILL_FLAG}`] = Number(now) + seconds;
  return update;
}
