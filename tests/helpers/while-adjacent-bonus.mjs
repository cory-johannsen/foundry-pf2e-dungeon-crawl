// #3224: shared by the whileAdjacent tests: what pf2e 8.7.2 does with the effect's RollOption rule, and a mock item update.
import { vi } from "vitest";

/** pf2e's resolveInjectedProperties for `{item|path}` (String of the value) plus the digit-string JSON.parse and RollOption's `!!value`. */
export function resolveRollOptionValue(template, item) {
  const m = /^\{item\|(.+)\}$/.exec(template);
  const get = (obj, path) => path.split(".").reduce((o, k) => o?.[k], obj);
  const resolved = m ? String(get(item, m[1])) : template;
  const value = /^-?\d+$/.test(resolved) ? JSON.parse(resolved) : resolved;
  return !!value;
}
/** The circumstance bonus to AC the effect gives right now: the RollOption decides the option, the FlatModifier's predicate reads it. */
export function bonusOf(effect) {
  const rules = effect.system.rules;
  const options = new Set(rules.filter((r) => r.key === "RollOption" && resolveRollOptionValue(r.value, effect)).map((r) => r.option));
  return rules.filter((r) => r.key === "FlatModifier" && r.selector === "ac").filter((r) => (r.predicate ?? []).every((o) => options.has(o))).reduce((n, r) => n + r.value, 0);
}
/** A mock item update that applies dotted-key changes to the stored flags (as Foundry's update would). */
export function withUpdate(effect) {
  effect.update = vi.fn(async (changes) => {
    for (const [path, value] of Object.entries(changes)) {
      const keys = path.split(".");
      const last = keys.pop();
      let o = effect;
      for (const k of keys) o = o[k] ??= {};
      o[last] = value;
    }
  });
  return effect;
}
