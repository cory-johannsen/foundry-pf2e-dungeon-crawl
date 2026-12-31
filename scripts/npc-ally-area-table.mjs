/**
 * #1758: the reviewed ally-area effect table (data/npc-ally-area-effects.json): buffs, and one heal, for the
 * allies in an emanation (Dire Warning, Battle Cry, Call to Blood, Lantern of Hope, Enraging Whistle, Inspired
 * Recitation, Healing Pulse). Each entry is pinned per item by `descriptionHash` and by action count, and
 * produces the existing `allyEffectArea` descriptor (#981) so resolveAllyBuffTargets, the vocabulary builder
 * and applyNpcAllyEffect carry it unchanged; the regex parser (npc-self-parse.mjs) is untouched and the table
 * wins by name and hash.
 *
 * Pure: no Foundry globals except `fetch` in the loader. Filter semantics live in dungeon-combat.mjs
 * (allyMatchesBuffFilter); this file only validates their shape.
 */
import { descriptionHash } from "./npc-prose-table.mjs";

const MODULE_ID = "pf2e-dungeon-crawl";

/** Items deliberately without an entry, with the part of their text the linked effect or the entry's own
 * fields cannot express (the completeness rule). The regex parser may still model one of these texts. */
export const LEFT_OUT = Object.freeze([
  { name: "Call to Action", reason: "affects 'guild-member allies', a group no actor trait names (no guild trait exists in the 8.7.2 packs), so the subject filter is unreadable" },
  { name: "Recount Epic", reason: "the text gives no radius, only allies 'who heard the epic', so a hear range would be invented; and Effect: Recount Epic's +1 is untyped where the text says a circumstance bonus" },
  // #3044: reviewed against the real 8.7.2 text; each linked effect carries less than the text grants.
  { name: "Living Shields", reason: "the text grants each ally in a 5-foot emanation a +2 circumstance bonus to AC and ends it when the ally leaves; Effect: Living Shields has no rules at all, so the +2 AC and the end-on-leaving could be authored the way Song of the Skies' moduleEffect is (#1945), but 'if the archon bastion uses Archon's Aegis against an attack against one of the shielded allies, the archon bastion gains the resistance and takes the damage rather than the ally' is a redirect of an attack's damage onto another creature that has no model, so the text would be half covered" },
  // #1946: abilities whose target model the table cannot express; each has its own reason.
  { name: "Cleansing Earth", reason: "the terrain half of the text (the ground it cleanses) is not modelled, so only the creature half could be built and the text would be half covered; tracked as #3094, blocked on #2740" },
  { name: "Body Shield", reason: "the text is a Stride that must end adjacent to one of two named creatures (Ilnaphrae or Xarbaene) and then a +1 circumstance AC and cover adjustment for the vampires adjacent at that moment, ending when they are not, which no module family does (a Stride to a named creature followed by a neighbours buff), and it serves one creature in one adventure" },
]);

const isObj = (v) => v !== null && typeof v === "object" && !Array.isArray(v);
const isStr = (v) => typeof v === "string" && v.length > 0;
const posInt = (v) => Number.isInteger(v) && v > 0;
const HEAL_RE = /^(?:\d+|\d+d\d+(?:\+\d+)?)$/;
/** #3044: the single legal value of an entry's `expiry`. */
export const EXPIRY_TURN_END = "turn-end";
const DURATION_DICE_RE = /^[1-9]\d?d[1-9]\d?$/; // #2835
const EFFECT_UUID_RE = /^Compendium\.pf2e\.(?:bestiary|equipment|other|spell)-effects\.Item\.[A-Za-z0-9]{16}$/;
/** #2270: the scene-wide range of an area entry (Commanding Shout's "within earshot", which the text gives no distance for). */
export const SCENE_RANGE = "scene";
const ALIGNMENTS = ["good", "evil", "lawful", "chaotic"];
const WINDOW_TARGETS = ["benefited", "self"];
/** #1762: the one reviewed audience beyond allies: every creature in the area, foes included (Scraping Clamor). */
const AUDIENCES = ["all"];

const DURATION_UNITS = ["rounds", "minutes", "hours"];
const OFF_GUARD_UUID_RE = /^Compendium\.pf2e\.conditionitems\.Item\.[A-Za-z0-9-]+$/;

/** #1945: the authored effect an entry builds at apply time (Song of the Skies' Off-Guard benefit, where no pack effect carries it): a name and rules limited
 * to the two kinds Stance: Divine Presence uses for its Off-Guard benefit: a toggleable RollOption and an EphemeralEffect on a selector with a predicate. */
function moduleEffectProblems(m) {
  const p = [];
  if (!isObj(m)) return ["moduleEffect must be an object"];
  noExtra(m, ["name", "img", "rules"], "moduleEffect", p);
  if (!isStr(m.name)) p.push("moduleEffect: name required");
  if (m.img !== undefined && !isStr(m.img)) p.push("moduleEffect: img must be a non-empty string when present");
  if (!Array.isArray(m.rules)) return [...p, "moduleEffect: rules must be a list"];
  m.rules.forEach((r, i) => {
    const where = `moduleEffect: rules[${i}]`;
    if (!isObj(r)) return p.push(`${where} must be an object`);
    if (r.key === "RollOption") {
      noExtra(r, ["key", "option", "toggleable", "label"], where, p);
      if (!isStr(r.option)) p.push(`${where}: option required`);
      if (r.toggleable !== true) p.push(`${where}: toggleable must be true`);
      if (r.label !== undefined && !isStr(r.label)) p.push(`${where}: label must be a non-empty string when present`);
    } else if (r.key === "EphemeralEffect") {
      noExtra(r, ["key", "selectors", "predicate", "uuid"], where, p);
      if (!Array.isArray(r.selectors) || !r.selectors.length || !r.selectors.every(isStr)) p.push(`${where}: selectors must be a non-empty list`);
      if (!Array.isArray(r.predicate) || !r.predicate.length || !r.predicate.every(isStr)) p.push(`${where}: predicate must be a non-empty list`);
      if (!OFF_GUARD_UUID_RE.test(String(r.uuid))) p.push(`${where}: uuid must be a conditionitems link`);
    } else p.push(`${where}: key must be RollOption or EphemeralEffect`);
  });
  return p;
}

const noExtra = (o, allowed, where, p) => {
  for (const k of Object.keys(o)) if (!allowed.includes(k)) p.push(`${where}: unknown field ${JSON.stringify(k)}`);
};

function filterProblems(f) {
  const p = [];
  if (!isObj(f)) return ["filter must be an object"];
  switch (f.type) {
    case "ancestryOrTrait":
      noExtra(f, ["type", "value"], "filter ancestryOrTrait", p);
      if (!isStr(f.value)) p.push("filter ancestryOrTrait: value required");
      return p;
    case "levelAtMost":
      noExtra(f, ["type", "value"], "filter levelAtMost", p);
      if (f.value !== "self" && !posInt(f.value)) p.push('filter levelAtMost: value must be "self" or a positive integer');
      return p;
    case "hears":
      noExtra(f, ["type", "understand"], "filter hears", p);
      if (typeof f.understand !== "boolean") p.push("filter hears: understand must be a boolean (true when a shared language is also needed)");
      return p;
    case "alignmentTrait":
      noExtra(f, ["type", "value"], "filter alignmentTrait", p);
      if (!ALIGNMENTS.includes(f.value)) p.push(`filter alignmentTrait: value must be one of ${ALIGNMENTS.join("/")}`);
      return p;
    case "traitGroup":
      noExtra(f, ["type", "value"], "filter traitGroup", p);
      if (!Array.isArray(f.value) || !f.value.length || !f.value.every(isStr)) p.push("filter traitGroup: value must be a non-empty list of trait slugs");
      return p;
    case "living":
      noExtra(f, ["type"], "filter living", p);
      return p;
    case "nameMatches":
      noExtra(f, ["type", "value"], "filter nameMatches", p);
      if (!Array.isArray(f.value) || !f.value.length || !f.value.every(isStr)) p.push("filter nameMatches: value must be a non-empty list of creature names");
      return p;
    case "notDeafened":
      // #2270: the creature can hear (the PF2e auditory trait rule; see allyMatchesBuffFilter). Unreadable conditions exclude it.
      noExtra(f, ["type"], "filter notDeafened", p);
      return p;
    case "hasAuraEffect":
      // #1946: the ally carries an effect of the user's own aura with this slug (see allyMatchesBuffFilter).
      noExtra(f, ["type", "slug"], "filter hasAuraEffect", p);
      if (!isStr(f.slug)) p.push("filter hasAuraEffect: slug required");
      return p;
    case "hasFlySpeed":
      // #4549: the creature has a fly Speed (moverSpeedsOf(actor).fly > 0; see allyMatchesBuffFilter). Unreadable speeds exclude it.
      noExtra(f, ["type"], "filter hasFlySpeed", p);
      return p;
    default:
      return [`filter type ${JSON.stringify(f.type)} is not one of ancestryOrTrait/levelAtMost/hears/alignmentTrait/traitGroup/living/nameMatches/notDeafened/hasAuraEffect/hasFlySpeed`];
  }
}

function entryProblems(e) {
  const p = [];
  if (!isObj(e)) return ["entry must be an object"];
  noExtra(e, ["key", "name", "descriptionHash", "cost", "distanceFeet", "includeSelf", "audience", "filters", "effectUuid", "effectUuids", "moduleEffect", "durationOverride", "immunityWindow", "heal", "restrictedExtra", "endsWhenDeafened", "note", "durationRounds", "expiry", "forcedStrike", "badge", "reviewer", "fixture"], "entry", p);
  if (!/^ally-area\|[a-z0-9-]+$/.test(String(e.key))) p.push("key must be ally-area|<slug>");
  if (!isStr(e.name)) p.push("name required");
  if (!/^[0-9a-f]{14}$/.test(String(e.descriptionHash))) p.push("descriptionHash must be 14 hex digits");
  if (!(Number.isInteger(e.cost) && e.cost >= 0 && e.cost <= 3)) p.push("cost must be an integer 0-3 (0 is a free action)");
  // #2270: "scene" is the one reviewed non-numeric range: every creature on the scene, no distance or line of sight measured.
  if (!(posInt(e.distanceFeet) || e.distanceFeet === SCENE_RANGE)) p.push('distanceFeet must be a positive integer or "scene"');
  if (e.endsWhenDeafened !== undefined && e.endsWhenDeafened !== true) p.push("endsWhenDeafened must be true when present (omit it otherwise)");
  if (e.note !== undefined && !isStr(e.note)) p.push("note must be a non-empty string when present (appended to the usage card text)");
  // #2835: a text that rolls its own duration (Stoke the Fervent's 2d4 rounds) where the pack effect carries a fixed one, and the forced-Strike marker.
  if (e.durationRounds !== undefined && !DURATION_DICE_RE.test(String(e.durationRounds))) p.push("durationRounds must be a dice string like 2d4 when present");
  // #3044: the one reviewed expiry override: the effect ends at the END of the user's next turn (No Quarter!, Reminder of Doom), where its pack effect expires at the START (turn-start).
  if (e.expiry !== undefined && e.expiry !== EXPIRY_TURN_END) p.push(`expiry must be ${JSON.stringify(EXPIRY_TURN_END)} when present (omit it to keep the effect's own expiry)`);
  // #1946: the counter badge the applied effect is created with (Prepare Fangs' poison bonus), where the pack effect carries a default of 1.
  if (e.badge !== undefined && !posInt(e.badge)) p.push("badge must be a positive integer when present");
  if (e.forcedStrike !== undefined && e.forcedStrike !== true) p.push("forcedStrike must be true when present (omit it otherwise)");
  if (typeof e.includeSelf !== "boolean") p.push("includeSelf must be a boolean");
  if (e.audience !== undefined && !AUDIENCES.includes(e.audience)) p.push(`audience must be ${AUDIENCES.map((a) => JSON.stringify(a)).join("/")} when present (omit it for allies only)`);
  if (!Array.isArray(e.filters)) p.push("filters must be a list");
  else e.filters.forEach((f, i) => p.push(...filterProblems(f).map((m) => `filters[${i}]: ${m}`)));
  if (e.effectUuid !== undefined && !EFFECT_UUID_RE.test(String(e.effectUuid))) p.push("effectUuid must be a Compendium.pf2e.bestiary-effects (or equipment/other-effects) item link by id");
  // #1945: an ordered list of linked effects (the first is the descriptor's effectUuid), one authored effect, and a duration every one of them is given.
  if (e.effectUuids !== undefined) {
    if (e.effectUuid !== undefined) p.push("an entry has effectUuid or effectUuids, not both (the first of effectUuids is the single one)");
    if (!Array.isArray(e.effectUuids) || !e.effectUuids.length || !e.effectUuids.every((u) => EFFECT_UUID_RE.test(String(u)))) p.push("effectUuids must be a non-empty list of Compendium.pf2e.{bestiary,equipment,other,spell}-effects item links by id");
  }
  if (e.durationOverride !== undefined) {
    const d = e.durationOverride;
    if (!isObj(d)) p.push("durationOverride must be an object");
    else {
      noExtra(d, ["value", "unit"], "durationOverride", p);
      if (!posInt(d.value)) p.push("durationOverride: value must be a positive integer");
      if (!DURATION_UNITS.includes(d.unit)) p.push(`durationOverride: unit must be one of ${DURATION_UNITS.join("/")}`);
    }
  }
  if (e.moduleEffect !== undefined) {
    p.push(...moduleEffectProblems(e.moduleEffect));
    if (e.effectUuid === undefined && e.effectUuids === undefined) p.push("moduleEffect rides on a linked effect: the entry needs an effectUuid or effectUuids too");
    if (e.durationOverride === undefined) p.push("moduleEffect has no duration of its own: the entry needs a durationOverride");
  }
  if (e.effectUuid === undefined && e.effectUuids === undefined && e.heal === undefined) p.push("an entry needs an effectUuid, effectUuids or a heal");
  if (e.immunityWindow !== undefined) {
    const w = e.immunityWindow;
    if (!isObj(w)) p.push("immunityWindow must be an object");
    else {
      noExtra(w, ["seconds", "appliesTo"], "immunityWindow", p);
      if (!posInt(w.seconds)) p.push("immunityWindow: seconds must be a positive integer");
      if (!WINDOW_TARGETS.includes(w.appliesTo)) p.push(`immunityWindow: appliesTo must be one of ${WINDOW_TARGETS.join("/")}`);
    }
  }
  if (e.heal !== undefined) {
    const h = e.heal;
    if (!isObj(h)) p.push("heal must be an object");
    else {
      noExtra(h, ["formula", "includeSelf", "ignoreImmunity"], "heal", p);
      if (!HEAL_RE.test(String(h.formula))) p.push("heal: formula must be a number or dice formula");
      if (typeof h.includeSelf !== "boolean") p.push("heal: includeSelf must be a boolean");
      if (h.ignoreImmunity !== true) p.push("heal: ignoreImmunity must be true (the only reviewed shape)");
    }
  }
  if (e.restrictedExtra !== undefined) {
    const r = e.restrictedExtra;
    if (!isObj(r)) p.push("restrictedExtra must be an object");
    else {
      noExtra(r, ["restrictToActions"], "restrictedExtra", p);
      if (!Array.isArray(r.restrictToActions) || !r.restrictToActions.length || !r.restrictToActions.every(isStr)) p.push("restrictedExtra: restrictToActions must be a non-empty list of ability names");
    }
  }
  if (!isStr(e.reviewer)) p.push("reviewer required");
  const f = e.fixture;
  if (!isObj(f) || f.name !== e.name || f.cost !== e.cost || f.descriptionHash !== e.descriptionHash) p.push("fixture must be { name, cost, descriptionHash } equal to the entry's own");
  return p;
}

/** Validates the shipped table: `{ entries, problems }`. A bad or duplicate entry is dropped with a problem;
 * the rest still load. Mirrors data/schema/npc-ally-area-effects.schema.json. */
export function validateAllyAreaTable(raw) {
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

/** #2468: one line per `nameMatches` filter whose values hold no compendium pack id (16 alphanumeric characters). A
 * renamed creature is matched through its compendium source, so a list of names only misses it. */
export function nameOnlyMatchLists(entries) {
  const out = [];
  for (const e of entries ?? []) {
    for (const f of e?.filters ?? []) {
      if (f?.type !== "nameMatches" || !Array.isArray(f.value)) continue;
      if (!f.value.some((v) => /^[A-Za-z0-9]{16}$/.test(String(v)))) out.push(`${e.key ?? e.name}: nameMatches lists names only (${f.value.join(", ")}); add the pack ids so a renamed creature still matches`);
    }
  }
  return out;
}

let TABLE_CACHE = null;

/** The validated shipped table. Never rejects: a failure logs and yields no entries (no table ability is
 * offered); failures are not cached. */
export async function loadAllyAreaTable() {
  if (TABLE_CACHE) return TABLE_CACHE;
  try {
    const res = await fetch(`modules/${MODULE_ID}/data/npc-ally-area-effects.json`);
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const { entries, problems } = validateAllyAreaTable(await res.json());
    for (const problem of problems) console.error(`${MODULE_ID} | #1758: skipping ally-area table ${problem}`);
    for (const line of nameOnlyMatchLists(entries)) console.warn(`${MODULE_ID} | #2468: ally-area table ${line}`);
    TABLE_CACHE = entries;
    return entries;
  } catch (err) {
    console.error(`${MODULE_ID} | #1758: ally-area table unavailable:`, err?.message ?? err);
    return [];
  }
}

/** The loaded table, or [] before `loadAllyAreaTable` has resolved. */
export function getAllyAreaTable() {
  return TABLE_CACHE ?? [];
}

/** Test seam: replaces (or clears, with null) the cached table. */
export function setAllyAreaTable(entries) {
  TABLE_CACHE = entries;
}

const slugOf = (text) => String(text ?? "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "");

/** #1967: whether an actor is one of the reviewed creature `names` (the `nameMatches` filter). Reads, as a world
 * actor carries them, the actor's `name`, its prepared `slug` (or `system.slug`) and the last path segment of its
 * `_stats.compendiumSource`: the last path segment of a source uuid is the compendium actor's `_id` (a 16-char
 * id), so a pack id in `names` matches a renamed creature (#2468). Fallbacks, read the same way: the token's
 * actor's source and `flags.core.sourceId` (a world imported another way). A read matches when it equals a
 * reviewed name or id, or that name's slug, or its own slug does. A creature with no source still matches by
 * name. Unreadable -> false. */
export function actorMatchesNames(actor, names) {
  if (!actor || !Array.isArray(names) || !names.length) return false;
  const wanted = new Set(names.flatMap((n) => [String(n), slugOf(n)]));
  const last = (uuid) => String(uuid ?? "").split(".").at(-1);
  const sources = [actor._stats?.compendiumSource, actor.token?.actor?._stats?.compendiumSource, actor.flags?.core?.sourceId].map(last);
  const reads = [actor.name, actor.slug, actor.system?.slug, ...sources].filter((v) => typeof v === "string" && v.length);
  return reads.some((r) => wanted.has(r) || wanted.has(slugOf(r)));
}

/** The entry whose name and description hash both match `item`, or null. */
export function allyAreaEntryFor(item, table = getAllyAreaTable()) {
  if (!item || !Array.isArray(table) || !table.length) return null;
  const hash = descriptionHash(item?.system?.description?.value);
  return table.find((e) => e.name === item.name && e.descriptionHash === hash) ?? null;
}

/** The `parseSelfAbility` descriptor for a table entry: the same shape the regex parser builds for an
 * `allyEffectArea` ability (npc-self-parse.mjs recognizeAllyEffect), plus the optional `immunityWindow` and
 * `heal` under `params`. `effectUuid` is absent for a heal-only entry. `allyAreaEntryKey` marks a reviewed
 * entry: its linked effect was checked against the text, so the vocabulary builder's generic self-effect safety
 * screen (an unlimited duration, a `target:` predicate) does not apply to it. */
export function descriptorFromEntry(entry, item = null) {
  const params = { shape: "emanation", distanceFeet: entry.distanceFeet, includeSelf: entry.includeSelf, filters: entry.filters.map((f) => ({ ...f })) };
  if (entry.audience) params.audience = entry.audience;
  if (entry.endsWhenDeafened) params.endsWhenDeafened = true; // #2270
  if (entry.note) params.note = entry.note; // #2270
  if (entry.durationRounds) params.durationRounds = entry.durationRounds; // #2835
  if (entry.expiry) params.expiry = entry.expiry; // #3044
  if (entry.forcedStrike) params.forcedStrike = true; // #2835
  if (entry.badge) params.badge = entry.badge; // #1946
  if (entry.effectUuid) params.effectUuid = entry.effectUuid;
  // #1945: a list's first effect is the descriptor's effectUuid (the offer screen, the targets' already-has check and the card read it), the rest ride as extras.
  if (entry.effectUuids) {
    params.effectUuid = entry.effectUuids[0];
    if (entry.effectUuids.length > 1) params.extraEffectUuids = entry.effectUuids.slice(1);
  }
  if (entry.moduleEffect) params.moduleEffect = structuredClone(entry.moduleEffect);
  if (entry.durationOverride) params.durationOverride = { ...entry.durationOverride };
  if (entry.immunityWindow) params.immunityWindow = { ...entry.immunityWindow };
  if (entry.heal) params.heal = { ...entry.heal };
  // #1967: Chaotic Spawning's extra action can only be spent on the named abilities.
  if (entry.restrictedExtra) params.restrictedExtra = { restrictToActions: [...entry.restrictedExtra.restrictToActions] };
  return {
    family: "allyEffectArea",
    cost: entry.cost,
    frequency: item?.system?.frequency ?? null,
    requirements: [],
    rechargeFormula: null,
    crossRecharge: null,
    glowRider: false,
    corpse: null,
    conditions: [],
    params,
    allyAreaEntryKey: entry.key,
  };
}
