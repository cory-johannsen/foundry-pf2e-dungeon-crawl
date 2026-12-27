/**
 * #1903: abilities that cast a reviewed spell when their creature rolls
 * initiative (Diplomatic Solution, the Whisper Dragon family: "The dragon rolls
 * initiative ... targets all enemies it can see within 60 feet with Calm
 * heightened to a rank equal to half the dragon's level rounded up"). The
 * reviewed table data/npc-initiative-spells.json pins each text by
 * `descriptionHash`, so a changed text disables only its entry; the spell's own
 * three degrees are the reviewed Calm equivalent in npc-spell-outcome.mjs.
 * The step runs from applyInitiativeReactions (npc-ambush.mjs, #1026), where no
 * round exists yet. Pure apart from the table load: dungeon-combat.mjs
 * injects the opposition, distance, sight, save and spell executors.
 */
import { descriptionHash } from "./npc-prose-table.mjs";

const MODULE_ID = "pf2e-dungeon-crawl";

const SPELLS = Object.freeze(["calm"]);
/** The compendium uuid each table spell is read from, BY ID (#2268; the item's own text links it by name, which only the slug-index fallback resolves). */
export const INITIATIVE_SPELL_UUIDS = Object.freeze({ calm: "Compendium.pf2e.spells-srd.Item.b515AZlB0sridKSq" });
/** Items worth a table lookup: only a creature carrying one pays for the table load. */
export const INITIATIVE_SPELL_NAME = /^Diplomatic Solution\b/i;
const RANK_RULES = Object.freeze(["halfLevelUp"]);
const isObj = (v) => v !== null && typeof v === "object" && !Array.isArray(v);
const isStr = (v) => typeof v === "string" && v.length > 0;
const posInt = (v) => Number.isInteger(v) && v > 0;
const ENTRY_KEYS = ["key", "name", "descriptionHash", "spell", "dc", "rangeFeet", "rankRule", "reviewer", "fixture"];

function entryProblems(e) {
  const p = [];
  if (!isObj(e)) return ["entry must be an object"];
  for (const k of Object.keys(e)) if (!ENTRY_KEYS.includes(k)) p.push(`unknown field ${JSON.stringify(k)}`);
  if (!/^initiative-spell\|[a-z0-9-]+$/.test(String(e.key))) p.push("key must be initiative-spell|<slug>");
  if (!isStr(e.name)) p.push("name required");
  if (!/^[0-9a-f]{14}$/.test(String(e.descriptionHash))) p.push("descriptionHash must be 14 hex digits");
  if (!SPELLS.includes(e.spell)) p.push(`spell must be one of ${SPELLS.join("/")}`);
  if (!posInt(e.dc)) p.push("dc must be a positive integer");
  if (!posInt(e.rangeFeet)) p.push("rangeFeet must be a positive integer");
  if (!RANK_RULES.includes(e.rankRule)) p.push(`rankRule must be one of ${RANK_RULES.join("/")}`);
  if (!isStr(e.reviewer)) p.push("reviewer required");
  const f = e.fixture;
  if (!isObj(f) || f.name !== e.name || f.descriptionHash !== e.descriptionHash || Object.keys(f).length !== 2) p.push("fixture must be { name, descriptionHash } equal to the entry's own");
  return p;
}

/** Validates the shipped table: `{ entries, problems }`. A bad or duplicate entry is dropped with a problem; the rest still load. Mirrors the JSON schema. */
export function validateInitiativeSpellTable(raw) {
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

/** The validated shipped table. Never rejects: a failure logs and yields no entries (no initiative spell is cast). */
export async function loadInitiativeSpellTable() {
  if (TABLE_CACHE) return TABLE_CACHE;
  try {
    const res = await fetch(`modules/${MODULE_ID}/data/npc-initiative-spells.json`);
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const { entries, problems } = validateInitiativeSpellTable(await res.json());
    for (const problem of problems) console.error(`${MODULE_ID} | #1903: skipping initiative-spell table ${problem}`);
    TABLE_CACHE = entries;
    return entries;
  } catch (err) {
    console.error(`${MODULE_ID} | #1903: initiative-spell table unavailable:`, err?.message ?? err);
    return [];
  }
}

/** The loaded table, or [] before `loadInitiativeSpellTable` has resolved. */
export function getInitiativeSpellTable() {
  return TABLE_CACHE ?? [];
}

/** Test seam: replaces (or clears, with null) the cached table. */
export function setInitiativeSpellTable(entries) {
  TABLE_CACHE = entries;
}

/** The row whose name and description hash both match `item`, or null (a changed text disables its row). */
export function initiativeSpellFor(item, table = getInitiativeSpellTable()) {
  if (!isObj(item) || !isStr(item.name) || !Array.isArray(table) || !table.length) return null;
  const hash = descriptionHash(item.system?.description?.value);
  return table.find((e) => e.name === item.name && e.descriptionHash === hash) ?? null;
}

/** `{ item, row }` for the first of `actor`'s items (a Collection or an array) the table matches, or null. */
export function initiativeSpellItemFor(actor, table = getInitiativeSpellTable()) {
  for (const item of Array.from(actor?.items ?? [])) {
    const row = initiativeSpellFor(item, table);
    if (row) return { item, row };
  }
  return null;
}

/** The spell rank the entry's rule gives a creature of `level` (halfLevelUp: ceil(level / 2)), or null for an unreadable level. */
export function initiativeSpellRank(row, level) {
  const n = Number(level);
  if (!row || !Number.isFinite(n) || n < 1) return null;
  return row.rankRule === "halfLevelUp" ? Math.ceil(n / 2) : null;
}

const defaultEsc = (v) => String(v);
const DEGREE_WORDS = { criticalSuccess: "unaffected", success: "calmed a little (-1 to attack rolls)", failure: "calmed", criticalFailure: "calmed (hostility from others does not end it)" };

/**
 * Diplomatic Solution: the dragon targets every enemy it can see within the
 * row's range with its spell at the row's rank; each target rolls the row's
 * DC save and `applyCalm` applies the degree (a critical success is
 * unaffected and applies nothing). One chat line lists the outcomes; a player
 * character who failed gets a GM note, as Charm's marker has. Never throws; a
 * target that fails to resolve is logged and skipped.
 *
 * `dragon` is the combatant. deps: { enemies(dragon), distanceFeet(dragon, enemy),
 * canSee(dragon, enemy), rollWill(enemy, dc, item) -> degree | null,
 * applyCalm(enemy, degree, rank), isPlayerCharacter(enemy), chat(html),
 * whisper(html), esc? }.
 * Resolves `{ cast, rank, targets: [{ id, name, degree, applied }] }`.
 */
export async function executeInitiativeSpell(dragon, row, item, deps) {
  const result = { cast: false, rank: null, targets: [] };
  try {
    const rank = initiativeSpellRank(row, dragon?.actor?.level);
    if (rank === null) {
      console.error(`${MODULE_ID} | #1903: ${dragon?.name}: unreadable level, ${row?.name} not cast`);
      return result;
    }
    const esc = deps.esc ?? defaultEsc;
    const seen = Array.from(deps.enemies(dragon) ?? []).filter(
      (e) => e && !e.isDefeated && deps.distanceFeet(dragon, e) <= row.rangeFeet && deps.canSee(dragon, e),
    );
    for (const enemy of seen) {
      try {
        const degree = await deps.rollWill(enemy, row.dc, item);
        if (!degree) continue;
        let applied = false;
        if (degree !== "criticalSuccess") applied = Boolean((await deps.applyCalm(enemy, degree, rank))?.applied);
        result.targets.push({ id: enemy.id, name: enemy.name, degree, applied });
        if ((degree === "failure" || degree === "criticalFailure") && deps.isPlayerCharacter?.(enemy)) {
          await deps.whisper?.(`<p>Calm is not enforced for player characters; remind ${esc(enemy.name)} not to use hostile actions (${esc(dragon.name)}'s ${esc(row.name)}).</p>`);
        }
      } catch (err) {
        console.error(`${MODULE_ID} | #1903: ${row.name} against ${enemy?.name} failed:`, err?.message ?? err);
      }
    }
    if (!result.targets.length) return result;
    result.cast = true;
    result.rank = rank;
    const list = result.targets.map((t) => `${esc(t.name)}: ${DEGREE_WORDS[t.degree] ?? esc(t.degree)}`).join("; ");
    await deps.chat?.(`<p><strong>${esc(dragon.name)}</strong> rolls initiative and casts Calm (rank ${rank}, Will DC ${row.dc}; ${esc(row.name)}): ${list}. Its own hostile action against any of them ends it for all.</p>`);
  } catch (err) {
    console.error(`${MODULE_ID} | #1903: ${row?.name} failed:`, err?.message ?? err);
  }
  return result;
}
