/**
 * #2289: an hourly reaction frequency (`system.frequency { value, max, per: "PT1H" }`, Grit and Tenacity). PF2e refills a frequency only
 * at daily preparation or rest, never hourly, and the module had no hourly refill. So spending a `PT1H` use also stamps
 * `flags.pf2e-dungeon-crawl.frequencyRefillAt = worldTime + 3600` on the item, and the use counts as available again once the world clock
 * reaches the stamp. Spending from a due frequency starts from `max`, which is the refill. Per-day, per-round and unknown `per` values
 * carry no stamp and behave exactly as before. No imports: the collector and the spend (combat-leaves-2/-3) hand it the item and the clock.
 */
const MODULE = "pf2e-dungeon-crawl";
const REFILL_FLAG = "frequencyRefillAt";

/** Seconds in a frequency's `per`, for the hourly ones only; every other `per` (day, round, turn, PT24H, ...) is null. */
export function perSeconds(per) {
  return per === "PT1H" ? 3600 : null;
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
