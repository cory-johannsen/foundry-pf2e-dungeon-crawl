/**
 * #1674: the vermleks' inhabited-body state. The reviewed table
 * data/npc-inhabit-body.json pins each Inhabit Body / Inhabit Centaur Body /
 * Abandon Body text to its numbers by `descriptionHash` (a changed text
 * disables only that entry). The state is the actor flag `inhabiting` plus
 * the item's toggleable roll option, set and cleared together; this module is
 * pure apart from the loader's fetch and never touches Foundry documents
 * beyond reading the flag.
 */
import { descriptionHash } from "./npc-prose-table.mjs";
import { withRemovalMarkers } from "./flag-write.mjs"; // #2137
import { corpsesNear, readCorpseRecord, corpseDisplayName, describeCorpseAge } from "./corpses.mjs";
import { clearFlag } from "./clear-flag.mjs"; // #3517

const MODULE_ID = "pf2e-dungeon-crawl";
export const INHABIT_FLAG = "inhabiting";
export const INHABIT_KINDS = Object.freeze(["body", "centaur"]);
const ABILITIES = Object.freeze(["inhabit", "abandon"]);
const OPTIONS = Object.freeze(["inhabit-body", "inhabit-centaur"]);

const isObj = (v) => v !== null && typeof v === "object" && !Array.isArray(v);
const posInt = (v) => Number.isInteger(v) && v > 0;

function entryProblems(e) {
  if (!isObj(e)) return ["entry must be an object"];
  const p = [];
  if (!/^[a-z0-9][a-z0-9-]*$/.test(String(e.key))) p.push("key must be a slug");
  if (!ABILITIES.includes(e.ability)) p.push(`ability must be one of ${ABILITIES.join("/")}`);
  if (typeof e.name !== "string" || !e.name) p.push("name required");
  if (!/^[0-9a-f]{14}$/.test(String(e.descriptionHash))) p.push("descriptionHash must be 14 hex digits");
  if (!INHABIT_KINDS.includes(e.kind)) p.push(`kind must be one of ${INHABIT_KINDS.join("/")}`);
  if (typeof e.reviewer !== "string" || e.reviewer.length < 10) p.push("reviewer note required");
  if (e.ability === "inhabit") {
    if (!OPTIONS.includes(e.option)) p.push(`option must be one of ${OPTIONS.join("/")}`);
    if (e.maxAgeSeconds !== null && !posInt(e.maxAgeSeconds)) p.push("maxAgeSeconds must be a positive integer or null");
    if (typeof e.dropStrike !== "string" || !e.dropStrike) p.push("dropStrike required");
    if ("heal" in e) p.push("heal is only for abandon entries");
  } else if (e.ability === "abandon") {
    if (!posInt(e.heal)) p.push("heal must be a positive integer");
    for (const k of ["option", "maxAgeSeconds", "dropStrike"]) if (k in e) p.push(`${k} is only for inhabit entries`);
  }
  return p;
}

/** Validates the shipped table: `{ entries, problems }`. A bad or duplicate entry is dropped
 * with a problem; the rest still load. Mirrors the JSON schema. */
export function validateInhabitTable(raw) {
  const entries = [];
  const problems = [];
  if (!isObj(raw) || !Array.isArray(raw.entries)) return { entries, problems: ["table must be an object with an entries array"] };
  const seenKeys = new Set();
  const seenHashes = new Set();
  raw.entries.forEach((e, i) => {
    const where = `entries[${i}]${isObj(e) && e.key ? ` (${e.key})` : ""}`;
    const bad = entryProblems(e);
    if (bad.length) return problems.push(...bad.map((m) => `${where}: ${m}`));
    const hashKey = `${e.name}|${e.descriptionHash}`;
    if (seenKeys.has(e.key) || seenHashes.has(hashKey)) return problems.push(`${where}: duplicate key or name and descriptionHash`);
    seenKeys.add(e.key);
    seenHashes.add(hashKey);
    entries.push(e);
  });
  return { entries, problems };
}

let TABLE_CACHE = null;

/** The validated shipped table. Never rejects: a failure logs and yields no entries
 * (the abilities are not offered); failures are not cached. */
export async function loadInhabitTable() {
  if (TABLE_CACHE) return TABLE_CACHE;
  try {
    const res = await fetch(`modules/${MODULE_ID}/data/npc-inhabit-body.json`);
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const { entries, problems } = validateInhabitTable(await res.json());
    for (const problem of problems) console.error(`${MODULE_ID} | #1674: skipping inhabit-table ${problem}`);
    TABLE_CACHE = entries;
    return entries;
  } catch (err) {
    console.error(`${MODULE_ID} | #1674: inhabit table unavailable:`, err?.message ?? err);
    return [];
  }
}

/** The loaded table, or [] before `loadInhabitTable` has resolved. */
export function getInhabitTable() {
  return TABLE_CACHE ?? [];
}

/** Test seam: replaces (or clears, with null) the cached table. */
export function setInhabitTable(entries) {
  TABLE_CACHE = entries;
}

/** The table entry for an action item (name and description hash both match), or null. */
export function inhabitEntryFor(item, table = getInhabitTable()) {
  if (!item?.name) return null;
  const hash = descriptionHash(item.system?.description?.value);
  return (table ?? []).find((e) => e.name === item.name && e.descriptionHash === hash) ?? null;
}

/**
 * Whether a corpse record can be inhabited under `entry`: not a husk, not already inhabited,
 * dead no longer than the entry's limit (`null` = any age), and a Medium humanoid (body) or
 * carrying the `centaur` trait (centaur, any size). An unreadable clock never fits.
 */
export function corpseFitsInhabit(record, entry, { now } = {}) {
  if (!record || !entry || !Number.isFinite(now) || !Number.isFinite(record.diedAtWorldTime)) return false;
  if (record.husk || record.inhabitedBy) return false;
  const age = now - record.diedAtWorldTime;
  if (age < 0 || (entry.maxAgeSeconds != null && age > entry.maxAgeSeconds)) return false;
  const traits = record.traits ?? [];
  if (entry.kind === "centaur") return traits.includes("centaur");
  return record.size === "med" && traits.includes("humanoid");
}

/** The actor's inhabited-body record `{ tokenId, name, kind, option }`, or null when absent or malformed. */
export function readInhabiting(actor) {
  const r = actor?.getFlag?.(MODULE_ID, INHABIT_FLAG);
  if (!isObj(r) || typeof r.tokenId !== "string" || !r.tokenId || !INHABIT_KINDS.includes(r.kind) || !OPTIONS.includes(r.option)) return null;
  return { tokenId: r.tokenId, name: typeof r.name === "string" ? r.name : "", kind: r.kind, option: r.option };
}

/** Whether the actor is inhabiting a body (of `kind`, or of any kind when none is given). */
export function isInhabiting(actor, kind = null) {
  const r = readInhabiting(actor);
  return !!r && (kind == null || r.kind === kind);
}

/** A copy of a corpse record turned into a husk (never usable again); the inhabited mark is dropped. */
export function huskRecord(record) {
  const { inhabitedBy: _gone, ...rest } = record ?? {};
  return { ...rest, husk: true };
}

const tokensOf = (combat) => Array.from(combat?.scene?.tokens ?? []);

/** The adjacent corpses `combatant` could inhabit under `entry` right now (a freshly read world
 * clock, never its own token), youngest first. */
export function inhabitableCorpses(combat, combatant, entry) {
  const now = globalThis.game?.time?.worldTime;
  return corpsesNear(tokensOf(combat), combatant.token, {
    adjacent: true,
    maxAgeSeconds: entry.maxAgeSeconds ?? Infinity,
    now,
    gridSize: combat.scene?.grid?.size ?? 100,
    gridDistanceFt: combat.scene?.grid?.distance ?? 5,
  }).filter((c) => c.tokenId !== combatant.token?.id && corpseFitsInhabit(c.record, entry, { now }));
}

/**
 * The npcSelf entries for one Inhabit / Abandon item. `base` carries the item's shared entry fields.
 * Inhabit: one per fitting corpse while not inhabiting. Abandon: one while inhabiting the entry's
 * kind and below full HP (the heal is the only gain). Never throws past the caller's try.
 */
export function inhabitEntries(combat, combatant, item, entry, base, actionsRemaining) {
  const actor = combatant.actor;
  if (base.cost > actionsRemaining) return [];
  if (entry.ability === "inhabit") {
    if (isInhabiting(actor)) return [];
    return inhabitableCorpses(combat, combatant, entry).map((c) => ({
      ...base, family: "inhabit", targetId: c.tokenId,
      summary: `${item.name}: crawl into the body of ${corpseDisplayName(c)} (died ${describeCorpseAge(c.age)})`,
    }));
  }
  if (!isInhabiting(actor, entry.kind)) return [];
  const hp = actor.system?.attributes?.hp;
  if (typeof hp?.value !== "number" || !(hp.max > 0) || hp.value >= hp.max) return [];
  return [{
    ...base, family: "abandon", hpFraction: hp.value / hp.max, targetId: null,
    summary: `${item.name}: crawl out of ${readInhabiting(actor).name || "the body"}, regain ${entry.heal} HP, leave a husk`,
  }];
}

async function setRollOption(actor, option, itemId, on) {
  if (typeof actor.toggleRollOption !== "function") throw new Error("actor.toggleRollOption is unavailable");
  await actor.toggleRollOption("all", option, itemId, on);
}

/**
 * Inhabit: re-resolves the corpse live and re-checks the fit, toggles the item's roll option on
 * and writes the record. Nothing changes if either step fails (a failed record write rolls the
 * toggle back). The corpse token is marked inhabited so a second vermlek cannot take it.
 */
export async function performInhabit(combat, combatant, item, entry, targetId) {
  const actor = combatant.actor;
  if (isInhabiting(actor)) return { performed: false };
  const corpse = inhabitableCorpses(combat, combatant, entry).find((c) => c.tokenId === targetId);
  if (!corpse) return { performed: false };
  try {
    await setRollOption(actor, entry.option, item.id, true);
  } catch (err) {
    console.warn(`${MODULE_ID} | #1674: ${item.name} could not set its roll option:`, err?.message ?? err);
    return { performed: false };
  }
  try {
    await actor.setFlag(MODULE_ID, INHABIT_FLAG, { tokenId: corpse.tokenId, name: corpse.record.name ?? "creature", kind: entry.kind, option: entry.option });
  } catch (err) {
    console.warn(`${MODULE_ID} | #1674: ${item.name} could not record the body:`, err?.message ?? err);
    try {
      await setRollOption(actor, entry.option, item.id, false);
    } catch (undoErr) {
      console.warn(`${MODULE_ID} | #1674: rolling back ${item.name}'s roll option failed:`, undoErr?.message ?? undoErr);
    }
    return { performed: false };
  }
  try {
    await corpse.token.setFlag(MODULE_ID, "corpse", { ...corpse.record, inhabitedBy: actor.uuid ?? combatant.token?.uuid ?? "inhabited" });
  } catch (err) {
    console.warn(`${MODULE_ID} | #1674: marking the corpse inhabited failed:`, err?.message ?? err);
  }
  return { performed: true, text: `crawls into the body of ${corpse.record.name ?? "a corpse"}`, tone: "success" };
}

/**
 * Abandon: heals first (`heal()` is the self-heal path; a failure changes nothing), then turns the
 * roll option off, clears the record and husks the corpse (a missing token is tolerated).
 */
export async function performAbandon(combat, combatant, item, entry, { heal }) {
  const actor = combatant.actor;
  const state = readInhabiting(actor);
  if (!state || state.kind !== entry.kind) return { performed: false };
  const healed = await heal();
  if (!healed?.performed) return healed ?? { performed: false };
  try {
    await setRollOption(actor, state.option, item.id, false);
  } catch (err) {
    console.warn(`${MODULE_ID} | #1674: ${item.name} could not clear its roll option (the record wins; it is corrected on the next read):`, err?.message ?? err);
  }
  try {
    await clearFlag(actor, MODULE_ID, INHABIT_FLAG);
  } catch (err) {
    console.warn(`${MODULE_ID} | #1674: ${item.name} could not clear the record:`, err?.message ?? err);
  }
  const token = tokensOf(combat).find((t) => t.id === state.tokenId);
  const record = token ? readCorpseRecord(token) : null;
  if (token && record) {
    try {
      await token.setFlag(MODULE_ID, "corpse", withRemovalMarkers(record, huskRecord(record))); // #2137: a merge keeps dropped keys
    } catch (err) {
      console.warn(`${MODULE_ID} | #1674: husking the corpse failed:`, err?.message ?? err);
    }
  }
  return { ...healed, text: `${healed.text}; crawls out of ${state.name || "the body"}, leaving a husk` };
}

const slugOf = (name) => String(name ?? "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
const actionItems = (actor) => actor?.itemTypes?.action ?? Array.from(actor?.items ?? []).filter((i) => i?.type === "action");

/** The actor's matched Inhabit table entries, with their items. */
function inhabitItemsOf(actor) {
  const table = getInhabitTable();
  return actionItems(actor).map((item) => ({ item, entry: inhabitEntryFor(item, table) })).filter((x) => x.entry?.ability === "inhabit");
}

/** The Strike slug the actor loses right now (its current record's entry `dropStrike`), or null. */
function droppedStrikeSlug(actor) {
  const state = readInhabiting(actor);
  if (!state) return null;
  const found = inhabitItemsOf(actor).find((x) => x.entry.option === state.option);
  return found ? slugOf(found.entry.dropStrike) : null;
}

function candidateUsesStrike(candidate, slug) {
  if (candidate?.type === "multiStrike") return (candidate.strikes ?? []).some((s) => slugOf(s?.slug ?? s) === slug);
  if (candidate?.type !== "strike" && candidate?.type !== "npcStrike") return false;
  return [candidate.actionSlug, candidate.slug, candidate.name].some((v) => v != null && slugOf(v) === slug);
}

/** `candidates` without the Strike the inhabited body costs the actor (the bite, or the centaur's jaws); the
 * same array when nothing is dropped. */
export function dropInhabitRestricted(candidates, actor) {
  const slug = droppedStrikeSlug(actor);
  if (!slug) return candidates;
  const kept = candidates.filter((c) => !candidateUsesStrike(c, slug));
  return kept.length === candidates.length ? candidates : kept;
}

/** Why a Strike chosen before the vermlek inhabited a body can no longer run, or null. The execution-time twin. */
export function inhabitExecutionRefusal(actor, candidate) {
  const slug = droppedStrikeSlug(actor);
  return slug && candidateUsesStrike(candidate, slug) ? `inhabiting a body (no ${slug} attack)` : null;
}

/**
 * Keeps the record and the roll option agreeing, the record winning: an option left on with no record is
 * switched off; a record whose option is off or whose corpse token is gone is cleared (and the option
 * switched off). Best-effort: never throws.
 */
export async function reconcileInhabit(actor, combat) {
  try {
    const state = readInhabiting(actor);
    const on = (option) => actor?.rollOptions?.all?.[option] === true;
    const tokenGone = state && !tokensOf(combat).some((t) => t.id === state.tokenId);
    const clearRecord = state && (tokenGone || !on(state.option));
    if (clearRecord) await clearFlag(actor, MODULE_ID, INHABIT_FLAG);
    const keep = state && !clearRecord ? state.option : null;
    for (const { item, entry } of inhabitItemsOf(actor)) {
      if (entry.option !== keep && on(entry.option)) await setRollOption(actor, entry.option, item.id, false);
    }
  } catch (err) {
    console.warn(`${MODULE_ID} | #1674: reconciling the inhabited-body state failed:`, err?.message ?? err);
  }
}
