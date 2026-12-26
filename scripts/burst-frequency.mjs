/**
 * #3653: the use frequency of a basic-save burst (Arrow Volley once per round, Apocalyptic Roar once per day, Pistol Salvo once per
 * 10 minutes). A leaf with no rules of its own: it wraps the module's two existing limits. A round (or turn) frequency is held by the
 * `abilityRecharge` store (the use counter is never touched, as for the gated-self abilities, #2266), reached through `core`
 * (`isAbilityRecharged`, `setAbilityRecharge`, `actionItemSlug`); every other `per` is held by the item's use counter through
 * frequency-refill.mjs (a day counter is restored by rest as in pf2e; PT1M, PT10M and PT1H are refilled by the world clock, #2289).
 * The reviewed row's own `frequency` (`{ max, per: "round" }`) wins over the item field, since the hash-pinned text is the reviewed
 * source; a row-only frequency has no counter, so only `round` can be enforced. Imports nothing from the combat core or Foundry.
 */
import { frequencySpendUpdate, isFrequencyAvailable } from "./frequency-refill.mjs";
import { usesFlagRecharge } from "./npc-gated-self.mjs";

const LABELS = Object.freeze({ round: "round", day: "day", PT1M: "minute", PT10M: "10 minutes", PT1H: "hour" });

/** The `{ max, per }` of `frequency` when it names a `per` string, else null. */
function readFrequency(frequency) {
  if (!frequency || typeof frequency !== "object" || typeof frequency.per !== "string" || frequency.per === "") return null;
  return { max: frequency.max, per: frequency.per };
}

/** The frequency that limits `item`: the row's own `frequency`, else the item's `system.frequency`, else null. */
export function burstFrequencyOf(item, entry) {
  return readFrequency(entry?.frequency) ?? readFrequency(item?.system?.frequency);
}

/** Why a row-only `frequency` is not valid (a string), or null: `{ max: positive integer, per: "round" }` only. */
export function rowFrequencyProblem(frequency) {
  if (!frequency || typeof frequency !== "object" || Array.isArray(frequency)) return "frequency must be an object { max, per }";
  if (!Number.isInteger(frequency.max) || frequency.max < 1) return "frequency.max must be a positive integer";
  if (frequency.per !== "round") return `frequency.per "${frequency.per}" cannot be enforced for a row-only frequency (only "round": there is no use counter)`;
  return null;
}

/** "once per round", "once per 10 minutes", ...; any other frequency is a plain "N per <per>" (never invented). */
export function frequencyLabelOf(frequency) {
  const f = readFrequency(frequency);
  if (!f) return "";
  if (f.max === 1 && Object.hasOwn(LABELS, f.per)) return `once per ${LABELS[f.per]}`;
  return `${f.max} per ${Object.hasOwn(LABELS, f.per) ? LABELS[f.per] : f.per}`;
}

const rowOnly = (entry) => entry?.frequency !== undefined && entry?.frequency !== null;
/** Whether the recharge store (not the counter) holds this frequency. */
const storeHeld = (entry, frequency) => (rowOnly(entry) ? frequency.per === "round" : usesFlagRecharge(frequency));

const warned = new WeakSet();
function warnUnreadable(item, frequency) {
  if (item && typeof item === "object") {
    if (warned.has(item)) return;
    warned.add(item);
  }
  console.warn(`pf2e-dungeon-crawl: ${item?.name ?? "an ability"} has an unreadable use counter (value ${JSON.stringify(frequency?.value)}); its frequency is not enforced`);
}
const counterReadable = (item) => Number.isFinite(item?.system?.frequency?.value) && typeof item.system.frequency.value === "number";

/** Whether the burst's frequency leaves a use (true with no frequency; fails closed for an unenforceable row-only frequency). */
export function burstAvailable(combat, combatant, item, entry, core, now) {
  const frequency = burstFrequencyOf(item, entry);
  if (!frequency) return true;
  if (rowOnly(entry) && rowFrequencyProblem(entry.frequency) !== null) return false;
  if (storeHeld(entry, frequency)) return core.isAbilityRecharged(combat, combatant.id, core.actionItemSlug(item)) !== false;
  if (!counterReadable(item)) {
    warnUnreadable(item, item?.system?.frequency);
    return true;
  }
  return isFrequencyAvailable(item, now);
}

/** Spends one use after the burst resolved: the one-round recharge (formula "1") or the counter update (plus the refill stamp). */
export async function spendBurstFrequency(combat, combatant, item, entry, core, now) {
  const frequency = burstFrequencyOf(item, entry);
  if (!frequency) return;
  if (rowOnly(entry) && rowFrequencyProblem(entry.frequency) !== null) return;
  if (storeHeld(entry, frequency)) {
    await core.setAbilityRecharge(combat, combatant.id, core.actionItemSlug(item), "1");
    return;
  }
  if (!counterReadable(item)) return;
  const update = frequencySpendUpdate(item, now);
  if (update) await item.update(update);
}
