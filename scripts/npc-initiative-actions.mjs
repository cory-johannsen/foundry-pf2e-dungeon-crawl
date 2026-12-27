/**
 * #2051: the initiative-timing free actions that never reach resolveReactions
 * (no round exists before initiative is rolled): Read the Cards (the harrowkin
 * family, "about to roll initiative") and Warning Hoot (Stone-Breasted Owl,
 * Aspect of Ruun, "about to roll a Perception ... check to determine
 * initiative"). The reviewed table data/npc-initiative-actions.json pins each
 * text by `descriptionHash`, so a changed text disables only its entry.
 * The Read the Cards step runs before the initiative roll
 * (applyPreInitiativeActions, npc-ambush.mjs) and Warning Hoot after the totals
 * are set (applyInitiativeReactions). #3319 adds Living Fortification (gunslinger, "You roll initiative"; trigger-timed-self-effects.mjs),
 * also run from applyInitiativeReactions. A leaf apart from the table load.
 */
import { descriptionHash } from "./npc-prose-table.mjs";

const MODULE_ID = "pf2e-dungeon-crawl";

const ABILITIES = Object.freeze(["readTheCards", "warningHoot", "livingFortification"]);
const isObj = (v) => v !== null && typeof v === "object" && !Array.isArray(v);
const isStr = (v) => typeof v === "string" && v.length > 0;
const ENTRY_KEYS = ["key", "ability", "name", "descriptionHash", "reviewer", "fixture"];

function entryProblems(e) {
  const p = [];
  if (!isObj(e)) return ["entry must be an object"];
  for (const k of Object.keys(e)) if (!ENTRY_KEYS.includes(k)) p.push(`unknown field ${JSON.stringify(k)}`);
  if (!/^initiative-action\|[a-z0-9-]+$/.test(String(e.key))) p.push("key must be initiative-action|<slug>");
  if (!ABILITIES.includes(e.ability)) p.push(`ability must be one of ${ABILITIES.join("/")}`);
  if (!isStr(e.name)) p.push("name required");
  if (!/^[0-9a-f]{14}$/.test(String(e.descriptionHash))) p.push("descriptionHash must be 14 hex digits");
  if (!isStr(e.reviewer)) p.push("reviewer required");
  const f = e.fixture;
  if (!isObj(f) || f.name !== e.name || f.descriptionHash !== e.descriptionHash || Object.keys(f).length !== 2) p.push("fixture must be { name, descriptionHash } equal to the entry's own");
  return p;
}

/** Validates the shipped table: `{ entries, problems }`. A bad or duplicate entry is dropped with a problem; the rest still load. Mirrors the JSON schema. */
export function validateInitiativeActionsTable(raw) {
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

/** The validated shipped table. Never rejects: a failure logs and yields no entries (no initiative action is used). */
export async function loadInitiativeActionsTable() {
  if (TABLE_CACHE) return TABLE_CACHE;
  try {
    const res = await fetch(`modules/${MODULE_ID}/data/npc-initiative-actions.json`);
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const { entries, problems } = validateInitiativeActionsTable(await res.json());
    for (const problem of problems) console.error(`${MODULE_ID} | #2051: skipping initiative-actions table ${problem}`);
    TABLE_CACHE = entries;
    return entries;
  } catch (err) {
    console.error(`${MODULE_ID} | #2051: initiative-actions table unavailable:`, err?.message ?? err);
    return [];
  }
}

/** The loaded table, or [] before `loadInitiativeActionsTable` has resolved. */
export function getInitiativeActionsTable() {
  return TABLE_CACHE ?? [];
}

/** Test seam: replaces (or clears, with null) the cached table. */
export function setInitiativeActionsTable(entries) {
  TABLE_CACHE = entries;
}

/** The row whose name and description hash both match `item`, or null (a changed text disables its row). */
export function initiativeActionFor(item, table = getInitiativeActionsTable()) {
  if (!isObj(item) || !isStr(item.name) || !Array.isArray(table) || !table.length) return null;
  const hash = descriptionHash(item.system?.description?.value);
  return table.find((e) => e.name === item.name && e.descriptionHash === hash) ?? null;
}

/** `{ item, row }` for the first of `actor`'s items (a Collection or an array) the table matches, or null; `ability` narrows to one. */
export function initiativeActionItemFor(actor, table = getInitiativeActionsTable(), ability = null) {
  for (const item of Array.from(actor?.items ?? [])) {
    const row = initiativeActionFor(item, table);
    if (row && (!ability || row.ability === ability)) return { item, row };
  }
  return null;
}

/**
 * Read the Cards' six-suit table, in d6 order, from the item's own text
 * ("Hammers +2 status bonus to damage rolls, Keys +1 ... AC, Shields fast
 * healing 5, Books +1 ... skill checks, Stars +1 ... saving throws, Crown can
 * reroll 1 check within the next minute and take the higher result"). `suit`
 * is the harrow-suit roll option value of the harrowkin's own Harrowkin Suit
 * item ("crowns" there, "Crown" in the text). `doubled` is the value when the
 * rolled suit is the harrowkin's own; Crown has no number, so it stays at one reroll.
 */
export const SUITS = Object.freeze(
  [
    { roll: 1, suit: "hammers", label: "Hammers", kind: "damage", value: 2, doubled: 4 },
    { roll: 2, suit: "keys", label: "Keys", kind: "ac", value: 1, doubled: 2 },
    { roll: 3, suit: "shields", label: "Shields", kind: "fastHealing", value: 5, doubled: 10 },
    { roll: 4, suit: "books", label: "Books", kind: "skillCheck", value: 1, doubled: 2 },
    { roll: 5, suit: "stars", label: "Stars", kind: "savingThrow", value: 1, doubled: 2 },
    { roll: 6, suit: "crowns", label: "Crown", kind: "reroll", value: null, doubled: null },
  ].map((s) => Object.freeze(s)),
);

const SUIT_OPTION = /^harrow-suit:([a-z]+)$/;

/**
 * The harrowkin's own suit from its roll options (`actor.getRollOptions()`,
 * an Array live; a Set also works): exactly one `harrow-suit:<suit>` option
 * naming one of the six suits, else null. `harrow-doll:harrow-suit:*` and
 * other prefixed options are not the creature's own suit.
 */
export function readHarrowSuit(rollOptions) {
  const suits = new Set();
  for (const o of Array.from(rollOptions ?? [])) {
    const m = typeof o === "string" ? SUIT_OPTION.exec(o) : null;
    if (!m) continue;
    if (!SUITS.some((s) => s.suit === m[1])) return null;
    suits.add(m[1]);
  }
  return suits.size === 1 ? [...suits][0] : null;
}

const FLAT_SELECTORS = Object.freeze({ damage: "damage", ac: "ac", skillCheck: "skill-check", savingThrow: "saving-throw" });

/**
 * The rule elements of one suit row (see SUITS), `doubled` when the rolled suit
 * is the harrowkin's own. Selectors, types and values are the pack's own
 * Effect: Read the Cards (FlatModifier status bonuses on damage / ac /
 * skill-check / saving-throw, FastHealing 5 or 10); the pack effect has no
 * Crown rule, so Crown is one RollTwice keep-higher on any check ("all"),
 * removed after the roll (#987's shape). Pure; [] for no row.
 */
export function suitEffectRules(row, doubled = false) {
  if (!row) return [];
  const value = doubled && row.doubled !== null ? row.doubled : row.value;
  if (row.kind === "reroll") return [{ key: "RollTwice", selector: ["all"], keep: "higher", removeAfterRoll: true }];
  if (row.kind === "fastHealing") return [{ key: "FastHealing", type: "fast-healing", value, details: "" }];
  const selector = FLAT_SELECTORS[row.kind];
  return selector ? [{ key: "FlatModifier", selector, type: "status", value }] : [];
}

const RULE_SUMMARY = Object.freeze({
  damage: (v) => `+${v} status bonus to damage rolls`,
  ac: (v) => `+${v} status bonus to AC`,
  fastHealing: (v) => `fast healing ${v}`,
  skillCheck: (v) => `+${v} status bonus to skill checks`,
  savingThrow: (v) => `+${v} status bonus to saving throws`,
  reroll: () => "can reroll 1 check within the next minute and take the higher result",
});

/** The effect `flags` entry marking a Read the Cards effect made at one combat's start. */
const readTheCardsMark = (item) => item?.flags?.[MODULE_ID]?.readTheCards ?? null;

/** Whether the actor already carries a Read the Cards effect made for this combat (a second pass adds nothing). */
function usedThisCombat(actor, combatId) {
  if (combatId === undefined || combatId === null) return false;
  return Array.from(actor?.items ?? []).some((i) => i?.type === "effect" && readTheCardsMark(i)?.combatId === combatId);
}

/**
 * Read the Cards (free action, "about to roll initiative"): rolls 1d6 for a
 * suit and gives the harrowkin the rolled suit's effect for 1 minute, doubled
 * when it is the harrowkin's own suit. A harrowkin whose own suit cannot be
 * read from its roll options is not offered (no roll). Never throws.
 *
 * deps: { rollD6(combatant) -> number (a public chat roll), createEffect(combatant,
 * item, rules, seconds, { name, slug, flags }), chat(html), esc?, combatId? }.
 * Resolves `{ performed: false }` or `{ performed: true, suit, roll, doubled }`.
 */
export async function useReadTheCards(combatant, item, deps) {
  try {
    const actor = combatant?.actor;
    let own = null;
    try {
      own = readHarrowSuit(actor?.getRollOptions?.());
    } catch {
      own = null;
    }
    if (!own || usedThisCombat(actor, deps.combatId)) return { performed: false };
    const roll = Number(await deps.rollD6(combatant));
    const row = Number.isInteger(roll) ? SUITS.find((s) => s.roll === roll) : null;
    if (!row) {
      console.error(`${MODULE_ID} | #2051: ${combatant?.name}: Read the Cards rolled ${roll}, not 1 to 6; nothing applied`);
      return { performed: false };
    }
    const doubled = row.suit === own && row.doubled !== null;
    const value = doubled ? row.doubled : row.value;
    await deps.createEffect(combatant, item, suitEffectRules(row, doubled), 60, {
      name: `Read the Cards (${row.label})`,
      slug: "read-the-cards",
      flags: { [MODULE_ID]: { readTheCards: { combatId: deps.combatId ?? null, suit: row.suit, roll, doubled } } },
    });
    const esc = deps.esc ?? ((v) => String(v));
    await deps.chat?.(
      `<p><strong>${esc(combatant.name)}</strong> reads the cards (rolled ${roll}: ${row.label}${doubled ? ", its own suit, so the value is doubled" : ""}): ${RULE_SUMMARY[row.kind](value)} for 1 minute.</p>`,
    );
    return { performed: true, suit: row.suit, roll, doubled };
  } catch (err) {
    console.error(`${MODULE_ID} | #2051: Read the Cards failed for ${combatant?.name}:`, err?.message ?? err);
    return { performed: false };
  }
}

/** Combat flag listing the combatants Warning Hoot's +1 went to this start (a second pass adds nothing). */
export const HOOT_FLAG = "hootBonus";
/** What the owl's initiative roll must have been for its trigger ("a Perception or Survival check to determine initiative"). */
const HOOT_STATISTICS = Object.freeze(["perception", "survival"]);

const idSet = (v) => new Set(Array.from(v ?? []));

/**
 * Warning Hoot's plan: each ally of `owl` (never the owl itself) gets +1
 * circumstance to its initiative when the owl's own initiative statistic was
 * Perception or Survival (a Stealth roller never triggers it). Circumstance
 * bonuses do not stack: an ally in `anchoriteIds` (the anchorite's +4) keeps
 * the larger bonus, and one already in `hootedIds` got its +1 from another
 * hoot. An ally without a rolled initiative or already defeated is skipped.
 * Pure. `{ bonuses: [{ id, bonus }], skipped: [{ id, reason }] }`.
 */
export function planHoot({ owl, allies, anchoriteIds, hootedIds, statistic }) {
  const plan = { bonuses: [], skipped: [] };
  if (!HOOT_STATISTICS.includes(statistic)) return plan;
  const larger = idSet(anchoriteIds);
  const hooted = idSet(hootedIds);
  for (const c of Array.from(allies ?? [])) {
    if (!c || c.id === owl?.id) continue;
    if (c.isDefeated) plan.skipped.push({ id: c.id, reason: "defeated" });
    else if (larger.has(c.id)) plan.skipped.push({ id: c.id, reason: "larger-circumstance" });
    else if (hooted.has(c.id)) plan.skipped.push({ id: c.id, reason: "already-hooted" });
    else if (!Number.isFinite(c.initiative)) plan.skipped.push({ id: c.id, reason: "not-rolled" });
    else plan.bonuses.push({ id: c.id, bonus: 1 });
  }
  return plan;
}

/**
 * Warning Hoot (free action, the owl "is about to roll a Perception or
 * Survival check to determine initiative"): the +1 is added to each eligible
 * ally's already-rolled total, as All This Has Happened Before's +4 is, so
 * order and ties match a bonus on the roll. Records who got it on the combat
 * and announces it publicly. Never throws; one ally's failure does not stop
 * the next.
 *
 * deps: { statistic(owl), allies(owl), anchoriteIds(), hootedIds(),
 * setInitiative(combatant, value), recordHooted(ids), chat(html), esc? }.
 * Resolves `{ hooted: false }` or `{ hooted: true, ids }`.
 */
export async function useWarningHoot(owl, item, deps) {
  try {
    const allies = Array.from(deps.allies(owl) ?? []);
    const prior = Array.from(deps.hootedIds() ?? []);
    const plan = planHoot({ owl, allies, anchoriteIds: deps.anchoriteIds(), hootedIds: prior, statistic: deps.statistic(owl) });
    const done = [];
    for (const { id, bonus } of plan.bonuses) {
      const c = allies.find((a) => a.id === id);
      try {
        await deps.setInitiative(c, Number(c.initiative) + bonus);
        done.push(id);
      } catch (err) {
        console.error(`${MODULE_ID} | #2051: Warning Hoot bonus failed for ${c?.name}:`, err?.message ?? err);
      }
    }
    if (!done.length) return { hooted: false };
    try {
      await deps.recordHooted([...new Set([...prior, ...done])]);
    } catch (err) {
      console.error(`${MODULE_ID} | #2051: Warning Hoot record failed:`, err?.message ?? err);
    }
    const esc = deps.esc ?? ((v) => String(v));
    const names = done.map((id) => esc(allies.find((a) => a.id === id)?.name ?? id)).join(", ");
    await deps.chat?.(`<p><strong>${esc(owl.name)}</strong> lets out a hoot to warn its allies: ${names} gain a +1 circumstance bonus to initiative.</p>`);
    return { hooted: true, ids: done };
  } catch (err) {
    console.error(`${MODULE_ID} | #2051: Warning Hoot failed for ${owl?.name}:`, err?.message ?? err);
    return { hooted: false };
  }
}
