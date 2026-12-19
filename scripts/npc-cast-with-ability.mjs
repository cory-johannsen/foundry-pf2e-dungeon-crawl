/**
 * #1748: the NPC abilities that cast a spell as part of themselves (Don Mask, Telepathic Ballad). The reviewed
 * table (data/npc-cast-with-ability.json) pins each item to its text by `descriptionHash`; a changed text
 * disables its entry. Don Mask expands to one named option per built mask (the spell it embeds on a temporary
 * primal innate entry, its module-authored boon); the Ballad to one option per anthem (the +2 ally effect and its
 * 1 round override). This file is the pure half: table validation and matching, option expansion, the boon
 * effects, the temporary entry and spell data. The Foundry half (the candidates, creating and removing the
 * temporary documents, the cast, the effects) is dungeon-combat.mjs's, ordered by npc-cast-with-ability-apply.mjs.
 *
 * Pure: no Foundry globals except `fetch` in the loader.
 */
import { descriptionHash } from "./npc-prose-table.mjs";
import { withModuleEndsWithCombat } from "./combat-scoped-effect.mjs"; // #2905

// The world-time lockout is #1743's: a stamp on the actor's `timedLockouts` flag, keyed by the entry key.
export { lockedOut, lockoutStamp } from "./npc-timed-self-state.mjs";

const MODULE_ID = "pf2e-dungeon-crawl";

/** Flag on the boon effect the family creates (under flags.pf2e-dungeon-crawl): `{ entryKey, optionKey }`. It is NOT
 * `agentSelfEffect`: the combat-end sweep must not remove a 1 minute boon early (#1249). */
export const CAST_BOON_FLAG = "castWithAbility";

/** Flag on the temporary spellcasting entry and spell the executor embeds (a crash leaves them findable). */
export const TEMP_CAST_FLAG = "castTemporary";

/** The entry kinds the executor can run: Don Mask and the Telepathic Ballad. An entry is offered only when its
 * kind is wired. */
export const WIRED_KINDS = Object.freeze(["donMask", "ballad"]);

/** The `kind` the Ballad's ally effects carry inside the castWithAbility flag: they are not a mask boon (no Fatigued
 * when they end, no second-mask refusal). */
export const BALLAD_EFFECT_KIND = "ballad";

/** True for an effect (or its source) that is a Don Mask boon: it carries the family flag and is not a Ballad effect. */
export function isMaskBoon(effect) {
  const flag = effect?.flags?.[MODULE_ID]?.[CAST_BOON_FLAG];
  return Boolean(flag) && flag.kind !== BALLAD_EFFECT_KIND;
}

/** The descriptor `resolveAllyBuffTargets` reads for a Ballad: an ally effect area of the entry's emanation, the
 * singer included, no subject filters (the real text names no ally restriction). */
export function balladDescriptor(entry) {
  return { family: "allyEffectArea", params: { distanceFeet: entry.emanationFeet, includeSelf: true, filters: [] } };
}

/**
 * The effect source the Ballad creates on one ally: `source` (the system-built effect source with its origin
 * context) with the family's own flag instead of the combat-end sweep's `agentSelfEffect` (the effect ends by its own
 * turn-start expiry), and the duration overridden to the option's `effectRounds` rounds (the compendium Inspire
 * Courage is unlimited). The rounds + turn-start boon is flagged `endsWithCombat` (#2905): out of combat it would never expire, and
 * the independent flag keeps the agent tag stripped (#1249 is about the 1 minute mask boons, which are minutes and stay). A fresh
 * object; `source` is not modified.
 */
export function balladEffectSource(source, option) {
  const copy = structuredClone(source);
  const { agentSelfEffect, ...rest } = copy.flags?.[MODULE_ID] ?? {};
  copy.flags = { ...(copy.flags ?? {}), [MODULE_ID]: { ...rest, [CAST_BOON_FLAG]: { entryKey: option.entryKey, optionKey: option.key, kind: BALLAD_EFFECT_KIND } } };
  copy.system = { ...(copy.system ?? {}), duration: { value: option.effectRounds, unit: "rounds", expiry: "turn-start", sustained: false } };
  return withModuleEndsWithCombat(copy); // #2905: a rounds + turn-start boon never expires without a combat; the agent tag stays stripped (#1249)
}

/** True when the executor can run `entry` (its kind is in WIRED_KINDS). */
export function entryWired(entry) {
  return WIRED_KINDS.includes(entry?.kind);
}

/** Options deliberately without an entry, with the reason. Counts are the real pf2e 8.7.2 texts (distinct
 * descriptions) and rows (npc actors carrying one) in tests/fixtures/npc-cast-with-ability-slice.json. */
export const LEFT_OUT = Object.freeze([
  {
    ability: "Don Mask", mask: "King of Storms", texts: 1, rows: 1,
    reason: "the boon is the Reactive Strike reaction usable only with the tail, and the compendium effect's GrantItem grants the plain glossary Reactive Strike (any Strike); the module's reaction model reads the tail restriction from a granted action item named \"Reactive Strike (Tail Only)\", which a rule element cannot create, so the option would need a temporary action item and its removal with the boon, which this ticket does not build; the spell, Howling Blizzard, is also a 60-foot cone (3 actions: a 30-foot burst) that the AI's spell scopes do not resolve",
  },
]);

const isObj = (v) => v !== null && typeof v === "object" && !Array.isArray(v);
const isStr = (v) => typeof v === "string" && v.length > 0;
const posInt = (v) => Number.isInteger(v) && v > 0;
const SLUG_RE = /^[a-z0-9][a-z0-9-]*$/;
const SPELL_UUID_RE = /^Compendium\.pf2e\.spells-srd\.Item\.[A-Za-z0-9]{16}$/;
const EFFECT_UUID_RE = /^Compendium\.pf2e\.bestiary-effects\.Item\.[A-Za-z0-9]{16}$/;
const ID_RE = /^[A-Za-z0-9]{16}$/;
const KINDS = ["donMask", "ballad"];
const TRADITIONS = ["arcane", "divine", "occult", "primal"];

/** The module-authored boon of each built mask: a fresh rules array per call. Selectors follow the compendium
 * `Effect: Don Mask` (whose own ChoiceSet nobody answers, so it cannot be used), with Nessek's bleed made persistent
 * as the text says (the compendium rule omits the category). */
const BOONS = Object.freeze({
  akkarok: {
    summary: "melee Strikes deal an additional 2d6 fire damage",
    rules: () => [{ key: "DamageDice", selector: "melee-strike-damage", diceNumber: 2, dieSize: "d6", damageType: "fire" }],
  },
  hazi: {
    summary: "gains a fly Speed of 20 feet",
    rules: () => [{ key: "BaseSpeed", selector: "fly", value: 20 }],
  },
  nessek: {
    summary: "claw Strikes deal an additional 2d4 persistent bleed damage",
    rules: () => [{ key: "DamageDice", selector: "claw-damage", diceNumber: 2, dieSize: "d4", damageType: "bleed", category: "persistent" }],
  },
  zalok: {
    summary: "gains a +10-foot status bonus to land Speed and swim Speed",
    rules: () => [{ key: "FlatModifier", selector: ["land-speed", "swim-speed"], type: "status", value: 10 }],
  },
});

/** The boon ids a table option may name. */
export const BOON_IDS = Object.freeze(Object.keys(BOONS));

/** The boon's one-line summary for the model's option text, or null. */
export function boonSummary(boonId) {
  return BOONS[boonId]?.summary ?? null;
}

const noExtra = (o, allowed, where, p) => {
  for (const k of Object.keys(o)) if (!allowed.includes(k)) p.push(`${where}: unknown field ${JSON.stringify(k)}`);
};

function maskOptionProblems(o, i, options) {
  const p = [];
  const where = `options[${i}]`;
  if (!isObj(o)) return [`${where} must be an object`];
  noExtra(o, ["key", "mask", "spellSlug", "spellUuid", "overlayIds", "boon"], where, p);
  if (!SLUG_RE.test(String(o.key))) p.push(`${where}: key must be a slug`);
  if (!isStr(o.mask)) p.push(`${where}: mask required`);
  if (!SLUG_RE.test(String(o.spellSlug))) p.push(`${where}: spellSlug must be a slug`);
  if (!SPELL_UUID_RE.test(String(o.spellUuid))) p.push(`${where}: spellUuid must be a Compendium.pf2e.spells-srd spell link by id`);
  if (o.overlayIds !== undefined && !(Array.isArray(o.overlayIds) && o.overlayIds.length && o.overlayIds.every((id) => ID_RE.test(String(id))))) p.push(`${where}: overlayIds must be a non-empty list of spell overlay ids`);
  if (!BOON_IDS.includes(o.boon)) p.push(`${where}: boon must be one of ${BOON_IDS.join("/")}`);
  if (typeof options.spellFacts === "function" && SPELL_UUID_RE.test(String(o.spellUuid))) {
    const facts = options.spellFacts(o.spellUuid);
    if (!facts) p.push(`${where}: spellUuid does not resolve to a spell`);
    else {
      if (facts.slug !== o.spellSlug) p.push(`${where}: spellSlug ${o.spellSlug} is not the linked spell's slug ${facts.slug}`);
      for (const id of o.overlayIds ?? []) if (!facts.overlays?.[id]) p.push(`${where}: overlay ${id} is not an overlay of ${o.spellSlug}`);
    }
  }
  return p;
}

function balladOptionProblems(o, i, options) {
  const p = [];
  const where = `options[${i}]`;
  if (!isObj(o)) return [`${where} must be an object`];
  noExtra(o, ["key", "anthem", "spellSlugs", "allyEffectUuid", "effectRounds"], where, p);
  if (!SLUG_RE.test(String(o.key))) p.push(`${where}: key must be a slug`);
  if (!isStr(o.anthem)) p.push(`${where}: anthem required`);
  if (!(Array.isArray(o.spellSlugs) && o.spellSlugs.length && o.spellSlugs.every((s) => SLUG_RE.test(String(s))))) p.push(`${where}: spellSlugs must be a non-empty list of slugs`);
  if (!EFFECT_UUID_RE.test(String(o.allyEffectUuid))) p.push(`${where}: allyEffectUuid must be a Compendium.pf2e.bestiary-effects item link by id`);
  else if (typeof options.effectRules === "function" && !Array.isArray(options.effectRules(o.allyEffectUuid))) p.push(`${where}: allyEffectUuid does not resolve to an effect with rules`);
  if (!posInt(o.effectRounds)) p.push(`${where}: effectRounds must be a positive integer`);
  return p;
}

function entryProblems(e, options) {
  const p = [];
  if (!isObj(e)) return ["entry must be an object"];
  const common = ["key", "name", "abilitySlug", "kind", "descriptionHash", "cost", "options", "reviewer", "fixture"];
  const byKind = { donMask: ["lockoutSeconds", "boonSeconds", "endCondition", "spell"], ballad: ["emanationFeet"] };
  noExtra(e, [...common, ...(byKind[e.kind] ?? [])], "entry", p);
  if (!/^cast-with-ability\|[a-z0-9-]+$/.test(String(e.key))) p.push("key must be cast-with-ability|<slug>");
  if (!isStr(e.name)) p.push("name required");
  if (!SLUG_RE.test(String(e.abilitySlug))) p.push("abilitySlug must be a slug");
  if (!KINDS.includes(e.kind)) p.push(`kind must be one of ${KINDS.join("/")}`);
  if (!/^[0-9a-f]{14}$/.test(String(e.descriptionHash))) p.push("descriptionHash must be 14 hex digits");
  if (!(Number.isInteger(e.cost) && e.cost >= 0 && e.cost <= 3)) p.push("cost must be an integer 0-3 (0 is a free action)");
  if (!Array.isArray(e.options) || !e.options.length) p.push("options must be a non-empty list");
  else {
    e.options.forEach((o, i) => p.push(...(e.kind === "ballad" ? balladOptionProblems(o, i, options) : maskOptionProblems(o, i, options))));
    const keys = e.options.map((o) => o?.key);
    if (new Set(keys).size !== keys.length) p.push("option keys must be unique");
  }
  if (e.kind === "donMask") {
    if (!posInt(e.lockoutSeconds)) p.push("lockoutSeconds must be a positive integer");
    if (!posInt(e.boonSeconds)) p.push("boonSeconds must be a positive integer");
    if (e.endCondition !== "fatigued") p.push("endCondition must be fatigued");
    const s = e.spell;
    if (!isObj(s) || !TRADITIONS.includes(s.tradition) || !(Number.isInteger(s.rank) && s.rank >= 1 && s.rank <= 10) || !(Number.isInteger(s.dc) && s.dc >= 10) || s.resolution !== "card") p.push("spell must be { tradition, rank 1-10, dc, resolution: card }");
    else noExtra(s, ["tradition", "rank", "dc", "resolution"], "spell", p);
  } else if (e.kind === "ballad") {
    if (!(Number.isInteger(e.emanationFeet) && e.emanationFeet >= 5)) p.push("emanationFeet must be an integer of at least 5");
  }
  if (!isStr(e.reviewer)) p.push("reviewer required");
  const f = e.fixture;
  if (!isObj(f) || f.name !== e.name || f.cost !== e.cost || f.descriptionHash !== e.descriptionHash) p.push("fixture must be { name, cost, descriptionHash } equal to the entry's own");
  return p;
}

/**
 * Validates the shipped table: `{ entries, problems }`. A bad or duplicate entry is dropped with a problem; the
 * rest still load. Mirrors data/schema/npc-cast-with-ability.schema.json. With `options.spellFacts(uuid) -> { slug,
 * overlays } | null` and `options.effectRules(uuid) -> rules | null` (tests and the audit, which can read the packs;
 * the runtime loader cannot) each linked spell, overlay and effect must resolve.
 */
export function validateCastTable(raw, options = {}) {
  const entries = [];
  const problems = [];
  if (!isObj(raw) || !Array.isArray(raw.entries)) return { entries, problems: ["table must be an object with an entries array"] };
  const keys = new Set();
  const pins = new Set();
  raw.entries.forEach((e, i) => {
    const where = `entries[${i}]${isObj(e) && e.key ? ` (${e.key})` : ""}`;
    const bad = entryProblems(e, options);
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

/** The validated shipped table. Never rejects: a failure logs and yields no entries (no table ability is
 * offered); failures are not cached. */
export async function loadCastTable() {
  if (TABLE_CACHE) return TABLE_CACHE;
  try {
    const res = await fetch(`modules/${MODULE_ID}/data/npc-cast-with-ability.json`);
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const { entries, problems } = validateCastTable(await res.json());
    for (const problem of problems) console.error(`${MODULE_ID} | #1748: skipping cast-with-ability table ${problem}`);
    TABLE_CACHE = entries;
    return entries;
  } catch (err) {
    console.error(`${MODULE_ID} | #1748: cast-with-ability table unavailable:`, err?.message ?? err);
    return [];
  }
}

/** The loaded table, or [] before `loadCastTable` has resolved. */
export function getCastTable() {
  return TABLE_CACHE ?? [];
}

/** Test seam: replaces (or clears, with null) the cached table. */
export function setCastTable(entries) {
  TABLE_CACHE = entries;
}

/** The entry whose name and description hash both match `item` on an NPC (or an unknown) actor, or null. */
export function castEntryFor(actor, item, table = getCastTable()) {
  if (!item?.name || !Array.isArray(table) || !table.length) return null;
  if (actor && actor.type !== "npc") return null;
  const hash = descriptionHash(item.system?.description?.value);
  return table.find((e) => e.name === item.name && e.descriptionHash === hash) ?? null;
}

/**
 * The options `entry` offers, in table order. Don Mask: `{ key, label, entryKey, kind, mask, spellSlug, spellUuid,
 * overlayIds?, boon, tradition, rank, dc, cost, resolution }`, labelled "Don Mask: <mask>". Ballad: `{ key, label,
 * entryKey, kind, anthem, spellSlugs, allyEffectUuid, emanationFeet, effectRounds, cost }`. Availability on the
 * live actor (the compendium spell, the creature's own anthem) is the caller's.
 */
export function expandOptions(entry) {
  if (!entry || !Array.isArray(entry.options)) return [];
  const base = { entryKey: entry.key, kind: entry.kind, cost: entry.cost };
  if (entry.kind === "donMask") {
    return entry.options.map((o) => ({
      ...base, key: o.key, label: `${entry.name}: ${o.mask}`, mask: o.mask, spellSlug: o.spellSlug, spellUuid: o.spellUuid,
      ...(o.overlayIds ? { overlayIds: [...o.overlayIds] } : {}), boon: o.boon,
      tradition: entry.spell.tradition, rank: entry.spell.rank, dc: entry.spell.dc, resolution: entry.spell.resolution,
    }));
  }
  if (entry.kind === "ballad") {
    return entry.options.map((o) => ({
      ...base, key: o.key, label: `${entry.name}: ${o.anthem}`, anthem: o.anthem, spellSlugs: [...o.spellSlugs],
      allyEffectUuid: o.allyEffectUuid, emanationFeet: entry.emanationFeet, effectRounds: o.effectRounds,
    }));
  }
  return [];
}

/**
 * The boon effect source of a Don Mask option: module-authored (the compendium effect asks which mask through a
 * ChoiceSet nobody answers), 1 minute by default, with the family's own flag. A fresh object each call; null for an
 * option without a built boon. `seconds` overrides the duration (the entry's `boonSeconds`).
 */
export function boonEffectSource(option, seconds = 60) {
  const boon = BOONS[option?.boon];
  if (!boon) return null;
  const minutes = Math.max(1, Math.round(seconds / 60));
  return {
    name: `Effect: Don Mask (${option.mask})`,
    type: "effect",
    img: "icons/svg/aura.svg",
    system: {
      description: { value: `<p>The mummer wears the ${option.mask} mask: ${boon.summary}, for ${minutes} minute${minutes === 1 ? "" : "s"}. When the minute is over the mummer is Fatigued.</p>` },
      duration: { value: minutes, unit: "minutes", expiry: null, sustained: false },
      level: { value: 9 },
      rules: boon.rules(),
      tokenIcon: { show: true },
      traits: { value: ["primal"] },
    },
    flags: { [MODULE_ID]: { [CAST_BOON_FLAG]: { entryKey: option.entryKey ?? "cast-with-ability|don-mask", optionKey: option.key } } },
  };
}

/**
 * The spellcasting entry the executor embeds for a cast: a primal (by default) innate NPC entry whose derived spell
 * DC is `dc`. The system builds an NPC entry's DC as `system.spelldc.dc` plus the actor's elite (+2) or weak (-2)
 * adjustment, and its attack modifier as `spelldc.value` plus the same, so the stored numbers are offset by
 * `adjustment` to land exactly on `dc`.
 */
export function temporaryEntrySource({ dc, adjustment = 0, tradition = "primal", name = "Temporary Innate Spells" }) {
  const stored = dc - adjustment;
  return {
    name,
    type: "spellcastingEntry",
    system: {
      prepared: { value: "innate" },
      tradition: { value: tradition },
      ability: { value: "cha" },
      spelldc: { dc: stored, value: stored - 10 },
      showSlotlessLevels: { value: false },
    },
    flags: { [MODULE_ID]: { [TEMP_CAST_FLAG]: true } },
  };
}

/** A compendium spell source embedded on the temporary entry `entryId` at `rank`, with the one innate use the
 * system's `consume` needs (an innate spell with no `uses` cannot be cast). The source is not modified. */
export function temporarySpellSource(source, entryId, rank) {
  const copy = structuredClone(source);
  copy.system = { ...(copy.system ?? {}), location: { value: entryId, heightenedLevel: rank, uses: { value: 1, max: 1 } } };
  copy.flags = { ...(copy.flags ?? {}), [MODULE_ID]: { ...(copy.flags?.[MODULE_ID] ?? {}), [TEMP_CAST_FLAG]: true } };
  return copy;
}

const titleCase = (slug) => String(slug).split("-").map((w) => w.charAt(0).toUpperCase() + w.slice(1)).join(" ");

/** One line telling the model what `option` does and costs (the vocabulary summary). A Don Mask option names its spell
 * (cast as a spell card), the boon, the Fatigued cost and the frequency; the Ballad (Task 3) names the anthem and the
 * ally effect. */
export function describeOption(entry, option) {
  if (!entry || !option) return "";
  if (option.kind === "donMask") {
    const minutes = Math.round(entry.boonSeconds / 60);
    const wait = Math.round(entry.lockoutSeconds / 60);
    return `${option.label}: casts ${titleCase(option.spellSlug)} as a ${option.tradition} innate spell (rank ${option.rank}, DC ${option.dc}; a spell card, its damage is not applied automatically), then for ${minutes} minute${minutes === 1 ? "" : "s"} ${boonSummary(option.boon)}, then it is Fatigued; once per ${wait} minutes`;
  }
  if (option.kind === "ballad") return `${option.label}: casts ${option.anthem}, then every ally in a ${option.emanationFeet}-foot emanation gains its +2 effect until the start of its next turn`;
  return "";
}
