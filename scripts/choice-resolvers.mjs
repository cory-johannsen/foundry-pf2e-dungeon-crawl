/**
 * #3214: the closed table of ChoiceSet sources `legalChoices` can resolve beyond a static list and `ownedItems`: the system's own
 * config lists (`{config: "skills" | "ranks" | "energyDamageTypes"}`) and the actor's own Strikes (`{attacks: true}`). Pure: no Foundry
 * import, the system config is read from `globalThis.CONFIG.PF2E` at call time (or passed in). Any other shape is NOT resolvable, so the
 * table cannot silently widen. Mirrors the installed pf2e 8.7.2 ChoiceSetRuleElement:
 *  - `config`: `CONFIG.PF2E[config]`, an object whose KEY is the value (a string) and whose entry is a label string or `{label}`.
 *    `ranks` is the SPELL rank list ("1".."10"), `skills` the system's skill slugs, `energyDamageTypes` acid..void.
 *  - `attacks`: the actor's `system.actions` (a character or npc only) whose `item` is a melee or weapon item; the value is the item's
 *    slug (`item.slug ?? sluggify(item.name)`), the form the pack's `item:slug:{item|flags.system.rulesSelections.weapon}` reads.
 */
export const RESOLVABLE_CONFIGS = Object.freeze(["skills", "ranks", "energyDamageTypes"]);

/**
 * #3337: the CONFIG.PF2E lists a ChoiceSet may name as a bare STRING (`choices: "damageTypes"`, Effect: Bespell Strikes). pf2e reads a string
 * `choices` as `getProperty(CONFIG.PF2E, choices)` (ChoiceSetRuleElement `#n`), the same key-is-the-value list as `{config: "damageTypes"}`.
 */
export const RESOLVABLE_STRING_CONFIGS = Object.freeze(["damageTypes"]);

/** Whether `choices` is exactly one table entry (an optional `predicate` array is the only other key allowed). */
export function isResolvableChoices(choices) {
  if (typeof choices === "string") return RESOLVABLE_STRING_CONFIGS.includes(choices); // #3337
  if (!choices || typeof choices !== "object" || Array.isArray(choices)) return false;
  const keys = Object.keys(choices).filter((k) => k !== "predicate");
  if (choices.predicate !== undefined && !Array.isArray(choices.predicate)) return false;
  if (keys.length !== 1) return false;
  if (keys[0] === "config") return typeof choices.config === "string" && RESOLVABLE_CONFIGS.includes(choices.config);
  if (keys[0] === "attacks") return choices.attacks === true;
  return false;
}

/** pf2e's `sluggify(text)`: lower-case words joined by `-`. */
export const sluggify = (text) =>
  String(text ?? "")
    .toLowerCase()
    .replace(/['’]/g, "")
    .split(/[^a-z0-9]+/)
    .filter(Boolean)
    .join("-");

/**
 * The options of a resolvable `choices`: `[{value, label, itemOptions?}]` (`itemOptions` are an attack's `item:*` roll options for the
 * set's predicate), `[]` for `attacks` on an actor that is not a character or npc, or `null` for any shape outside the table or a config
 * list that is missing, empty or unreadable (never an empty offer). `localize` turns a label key into text.
 */
export function resolveChoiceSource(choices, actor, localize = (s) => s, pf2eConfig = globalThis.CONFIG?.PF2E) {
  if (!isResolvableChoices(choices)) return null;
  if (choices.attacks === true) {
    if (actor?.type !== "character" && actor?.type !== "npc") return [];
    const seen = new Set();
    const out = [];
    for (const action of Array.from(actor?.system?.actions ?? [])) {
      const item = action?.item;
      if (!item || typeof item !== "object" || !["melee", "weapon"].includes(item.type)) continue;
      const value = item.slug ?? sluggify(item.name);
      if (!value || seen.has(value)) continue;
      seen.add(value);
      out.push({ value, label: String(item.name ?? value), itemOptions: Array.from(item.getRollOptions?.("item") ?? []) });
    }
    return out;
  }
  const table = pf2eConfig?.[typeof choices === "string" ? choices : choices.config]; // #3337: a bare string names the CONFIG.PF2E list itself
  if (!table || typeof table !== "object" || Array.isArray(table)) return null;
  const entries = Object.entries(table);
  if (!entries.length) return null;
  const out = [];
  for (const [value, entry] of entries) {
    const label = typeof entry === "string" ? entry : entry && typeof entry === "object" ? entry.label : undefined;
    if (typeof label !== "string") return null;
    out.push({ value, label: localize(label) });
  }
  return out;
}
