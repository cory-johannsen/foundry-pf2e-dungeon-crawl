/**
 * #2730: Shadow's Displeasure (the Unshadowed Anchor Root, Haibram, Koride and Okoro, pf2e 8.7.2, passive): "When <name> has fewer than 150 Hit
 * Points ... <she> becomes Clumsy 1 and Stupefied 1 until healed to 150 Hit Points or more. These conditions increase to 2 when below 100 Hit
 * Points. When below 50 Hit Points, <she> falls Unconscious." A state tied to the creature's own HP, not an action.
 *
 * One module-flagged `effect` item per creature (`flags.pf2e-dungeon-crawl.hpTier = { entryKey, tier }`) that grants the conditions in memory (the
 * `GrantItem` + `badge-value` pattern of untilHealedEffect), reconciled on every change of the HP value: created when the HP falls below 150,
 * updated in place when the tier changes, deleted at 150 or more. Only flagged effects are ever written or deleted, so another source's Clumsy,
 * Stupefied or Unconscious is never touched. Temporary HP never count: the tier reads `system.attributes.hp.value`.
 *
 * The reviewed table (data/npc-hp-tier-effects.json) pins each creature's ability item by `descriptionHash` and the three reviewed tiers. The
 * effect carries no expiry, so the combat-end sweeps leave it. Imports no combat module (#2388).
 */
import { descriptionHash } from "./npc-prose-table.mjs";
import { conditionItemUuid } from "./condition-uuid.mjs";

const MODULE_ID = "pf2e-dungeon-crawl";
export const HP_TIER_FLAG = "hpTier";
const TAG = `${MODULE_ID} | #2730:`;

/** The three reviewed tiers: the validator accepts exactly these, in this order. */
const REVIEWED_TIERS = Object.freeze([
  Object.freeze({ below: 150, clumsy: 1, stupefied: 1 }),
  Object.freeze({ below: 100, clumsy: 2, stupefied: 2 }),
  Object.freeze({ below: 50, clumsy: 2, stupefied: 2, unconscious: true }),
]);

const isObj = (v) => v !== null && typeof v === "object" && !Array.isArray(v);
const isStr = (v) => typeof v === "string" && v.length > 0;
const isNum = (v) => typeof v === "number" && Number.isFinite(v);
const ENTRY_FIELDS = ["key", "name", "descriptionHash", "tiers", "reviewer", "fixture"];

function entryProblems(e) {
  const p = [];
  if (!isObj(e)) return ["entry must be an object"];
  for (const k of Object.keys(e)) if (!ENTRY_FIELDS.includes(k)) p.push(`unknown field ${JSON.stringify(k)}`);
  if (!/^hp-tier\|[a-z0-9-]+$/.test(String(e.key))) p.push("key must be hp-tier|<slug>");
  if (!isStr(e.name)) p.push("name required");
  if (!/^[0-9a-f]{14}$/.test(String(e.descriptionHash))) p.push("descriptionHash must be 14 hex digits");
  const same = Array.isArray(e.tiers) && e.tiers.length === REVIEWED_TIERS.length && e.tiers.every((t, i) => {
    const r = REVIEWED_TIERS[i];
    return isObj(t) && Object.keys(t).length === Object.keys(r).length && Object.keys(r).every((k) => t[k] === r[k]);
  });
  if (!same) p.push(`tiers must be exactly the reviewed ${JSON.stringify(REVIEWED_TIERS)}`);
  if (!isStr(e.reviewer)) p.push("reviewer required");
  const f = e.fixture;
  if (!isObj(f) || f.name !== e.name || f.descriptionHash !== e.descriptionHash) p.push("fixture must be { name, descriptionHash } equal to the entry's own");
  return p;
}

/** Validates the shipped table: `{ entries, problems }`. A bad or duplicate entry is dropped with a problem; the rest still load. */
export function validateHpTierTable(raw) {
  const entries = [];
  const problems = [];
  if (!isObj(raw) || !Array.isArray(raw.entries)) return { entries, problems: ["table must be an object with an entries array"] };
  const keys = new Set();
  const pins = new Set();
  raw.entries.forEach((e, i) => {
    const where = `entries[${i}]${isObj(e) && e.key ? ` (${e.key})` : ""}`;
    const bad = entryProblems(e);
    if (bad.length) return problems.push(...bad.map((m) => `${where}: ${m}`));
    const pin = `${e.name}|${e.descriptionHash}`;
    if (keys.has(e.key)) return problems.push(`${where}: duplicate key`);
    if (pins.has(pin)) return problems.push(`${where}: duplicate name and descriptionHash`);
    keys.add(e.key);
    pins.add(pin);
    entries.push(e);
  });
  return { entries, problems };
}

let TABLE_CACHE = null;

/** The validated shipped table. Never rejects: a failure logs and yields no entries; failures are not cached. */
export async function loadHpTierTable() {
  if (TABLE_CACHE) return TABLE_CACHE;
  try {
    const res = await fetch(`modules/${MODULE_ID}/data/npc-hp-tier-effects.json`);
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const { entries, problems } = validateHpTierTable(await res.json());
    for (const problem of problems) console.error(`${TAG} skipping HP-tier table ${problem}`);
    TABLE_CACHE = entries;
    return entries;
  } catch (err) {
    console.error(`${TAG} HP-tier table unavailable:`, err?.message ?? err);
    return [];
  }
}

/** The loaded table, or [] before `loadHpTierTable` has resolved. */
export function getHpTierTable() {
  return TABLE_CACHE ?? [];
}

/** Test seam: replaces (or clears, with null) the cached table. */
export function setHpTierTable(entries) {
  TABLE_CACHE = entries;
}

function itemsOf(actor) {
  const typed = actor?.itemTypes?.action;
  if (Array.isArray(typed) && typed.length) return typed;
  return Array.from(actor?.items ?? []).filter((i) => i?.type === "action");
}

/** The entry whose name and description hash both match one of `actor`'s action items; null otherwise (a changed text drops the entry). */
export function hpTierEntryFor(actor, table = getHpTierTable()) {
  if (!actor || !Array.isArray(table) || !table.length) return null;
  for (const item of itemsOf(actor)) {
    const hash = descriptionHash(item?.system?.description?.value);
    const entry = table.find((e) => e.name === item?.name && e.descriptionHash === hash);
    if (entry) return entry;
  }
  return null;
}

/**
 * The tier `hp` falls in: the first tier, scanning from the lowest `below`, whose `below` is greater than `hp` (so 150 is none, 149 is Clumsy 1 and
 * Stupefied 1, 99 is 2 and 2, 49 adds Unconscious); null at 150 or more and for an unreadable HP.
 */
export function tierFor(entry, hp) {
  if (!isNum(hp) || !Array.isArray(entry?.tiers)) return null;
  return [...entry.tiers].sort((a, b) => a.below - b.below).find((t) => t.below > hp) ?? null;
}

const grant = (slug, value) => ({ key: "GrantItem", uuid: conditionItemUuid(slug), inMemoryOnly: true, ...(value !== undefined ? { alterations: [{ mode: "override", property: "badge-value", value }] } : {}) });
const rulesFor = (tier) => [grant("clumsy", tier.clumsy), grant("stupefied", tier.stupefied), ...(tier.unconscious ? [grant("unconscious")] : [])];

/** The effect item source for `tier` of `entry`: no duration, flagged with the entry key and the tier's threshold. */
export function hpTierEffect(entry, tier) {
  return {
    name: `Effect: ${entry.name}`,
    type: "effect",
    img: "icons/svg/downgrade.svg",
    system: {
      slug: "effect-shadows-displeasure",
      description: { value: `<p>${entry.name}: Clumsy ${tier.clumsy} and Stupefied ${tier.stupefied}${tier.unconscious ? " and Unconscious" : ""} while the creature has fewer than ${tier.below} Hit Points (until healed to 150 Hit Points or more).</p>` },
      duration: { value: -1, unit: "unlimited", sustained: false, expiry: null },
      rules: rulesFor(tier),
    },
    flags: { [MODULE_ID]: { [HP_TIER_FLAG]: { entryKey: entry.key, tier: tier.below } } },
  };
}

function effectsOf(actor) {
  const typed = actor?.itemTypes?.effect;
  if (Array.isArray(typed)) return typed;
  return Array.from(actor?.items ?? []).filter((i) => i?.type === "effect");
}

/**
 * Brings `actor`'s HP-tier effect in line with its HP: "created", "updated" (in place, same item), "removed" (150 or more), "unchanged", or "none"
 * (no reviewed ability on the actor). Only the effects flagged `hpTier` are written or deleted. Never throws.
 */
export async function reconcileHpTier(actor, deps = {}) {
  try {
    const entry = hpTierEntryFor(actor, deps.table ?? getHpTierTable());
    if (!entry) return "none";
    const tier = tierFor(entry, actor?.system?.attributes?.hp?.value);
    const hpReadable = isNum(actor?.system?.attributes?.hp?.value);
    if (!hpReadable) return "unchanged";
    const own = effectsOf(actor).filter((e) => e?.flags?.[MODULE_ID]?.[HP_TIER_FLAG]);
    if (!tier) {
      if (!own.length) return "unchanged";
      await actor.deleteEmbeddedDocuments("Item", own.map((e) => e.id));
      return "removed";
    }
    if (!own.length) {
      await actor.createEmbeddedDocuments("Item", [hpTierEffect(entry, tier)]);
      return "created";
    }
    const [keep, ...extra] = own;
    if (extra.length) await actor.deleteEmbeddedDocuments("Item", extra.map((e) => e.id));
    if (keep.flags[MODULE_ID][HP_TIER_FLAG].tier === tier.below) return extra.length ? "updated" : "unchanged";
    await actor.updateEmbeddedDocuments("Item", [{ _id: keep.id, "system.rules": rulesFor(tier), [`flags.${MODULE_ID}.${HP_TIER_FLAG}`]: { entryKey: entry.key, tier: tier.below } }]);
    return "updated";
  } catch (err) {
    console.error(`${TAG} reconciling the HP tier failed:`, err?.message ?? err);
    return "unchanged";
  }
}

const isGm = (deps) => (deps?.isActiveGm ?? (() => !!globalThis.game?.users?.activeGM?.isSelf))() === true;
const withTable = async (deps) => (deps?.table ? deps : { ...deps, table: await loadHpTierTable() });

/** updateActor (active GM): a change to the HP value reconciles the actor's tier; "ignored" for anything else. Never throws. */
export async function handleHpTierUpdate({ actor, changes, deps = {} } = {}) {
  try {
    if (!actor || !isGm(deps)) return "ignored";
    if (!isNum(changes?.system?.attributes?.hp?.value)) return "ignored";
    return await reconcileHpTier(actor, await withTable(deps));
  } catch (err) {
    console.error(`${TAG} HP-tier update failed:`, err?.message ?? err);
    return "ignored";
  }
}

/** createCombatant (active GM): a creature that starts the fight below 150 Hit Points gets its tier at once. Never throws. */
export async function handleHpTierCombatant({ combatant, deps = {} } = {}) {
  try {
    if (!isGm(deps)) return "ignored";
    return await reconcileHpTier(combatant?.actor, await withTable(deps));
  } catch (err) {
    console.error(`${TAG} HP-tier combatant setup failed:`, err?.message ?? err);
    return "ignored";
  }
}

/** Registers the pair. module.mjs calls this through safeRegister; `deps` default to the live world. */
export function registerHpTierHooks(hooks = globalThis.Hooks, deps = {}) {
  hooks.on("updateActor", (actor, changes) => handleHpTierUpdate({ actor, changes, deps }));
  hooks.on("createCombatant", (combatant) => handleHpTierCombatant({ combatant, deps }));
}
