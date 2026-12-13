/**
 * #2130: the pure rules of Taljjae's Change Characters and Second Act (pf2e 8.7.2, Lost Omens: Monsters of Myth, level 18; the seven
 * personas and the plain Taljjae). No Foundry imports and no import of the combat code; the swap is change-characters.mjs.
 *
 * Change Characters (1 action, stance, frequency once per round): "Taljjae removes its current mask and dons a new one. The change
 * refreshes Taljjae, restoring 25 Hit Points. Once Taljjae has removed a mask, it can't Change Characters back to that mask until it has
 * worn all of its unbroken masks at least once, after which the cycle starts again. Taljjae can't don a broken mask." Second Act (free,
 * Trigger Taljjae's turn begins, Requirements Taljjae has 200 or fewer Hit Points): "Taljjae Changes Characters."
 *
 * Both abilities are pinned to the 8.7.2 text by `descriptionHash` (identical in all eight stat blocks); a changed text is never offered.
 *
 * The record (actor flag `changeCharacters`): `{ worn, wornThisCycle, broken, uses, slots }`. `worn` is the mask now worn (null for the
 * plain Taljjae before its first change); `wornThisCycle` the masks removed since the cycle began (the worn mask counts once a change
 * leaves it); `broken` the masks Exit Stage (#2458) broke; `uses` and `slots` the limited-use state of the persona items, kept by name
 * because "removing a mask and later reapplying it doesn't restore any limited-use abilities".
 */
import { descriptionHash } from "./npc-prose-table.mjs";

/** The Change Characters item: name and the 8.7.2 text hash. */
export const CHANGE_CHARACTERS_PIN = Object.freeze({ name: "Change Characters", descriptionHash: "0550bf1aecd60c" });
/** The Second Act item: name and the 8.7.2 text hash. */
export const SECOND_ACT_PIN = Object.freeze({ name: "Second Act", descriptionHash: "04b21eab630284" });
/** "restoring 25 Hit Points" (Change Characters). */
export const HEAL_AMOUNT = 25;
/** "Taljjae has 200 or fewer Hit Points" (Second Act's requirement). */
export const SECOND_ACT_MAX_HP = 200;

const PERSONAS = Object.freeze(["Beast", "General", "Grandmother", "Hermit", "Hero", "Nobleman", "Wanderer"]);
/** The seven mask items, `Taljjae's Mask (The X)`, in the pack's order. */
export const MASK_NAMES = Object.freeze(PERSONAS.map((p) => `Taljjae's Mask (The ${p})`));
const MASK_RE = /^Taljjae's Mask \(The (\w+)\)$/;

const isStr = (v) => typeof v === "string";
/** An actor's or a pack's items as an array: a plain Array, an EmbeddedCollection (`.contents`) or any iterable. */
export function itemList(items) {
  if (!items) return [];
  if (Array.isArray(items)) return items;
  if (Array.isArray(items.contents)) return items.contents;
  return typeof items[Symbol.iterator] === "function" ? [...items] : [];
}

function pinned(item, pin, actionType, actions) {
  if (!item || item.type !== "action" || item.name !== pin.name) return false;
  if (item.system?.actionType?.value !== actionType) return false;
  if (actions !== undefined && item.system?.actions?.value !== actions) return false;
  return descriptionHash(item.system?.description?.value) === pin.descriptionHash;
}
/** Whether `item` is the pinned Change Characters action (1 action, the 8.7.2 text). */
export const isChangeCharactersItem = (item) => pinned(item, CHANGE_CHARACTERS_PIN, "action", 1);
/** Whether `item` is the pinned Second Act (a free action, the 8.7.2 text). */
export const isSecondActItem = (item) => pinned(item, SECOND_ACT_PIN, "free");

/** The pack stat block that holds the items of `mask` (`Taljjae (The X)`), or null for a name that is not a mask. */
export function personaOfMask(mask) {
  const m = isStr(mask) ? MASK_RE.exec(mask) : null;
  return m && PERSONAS.includes(m[1]) ? `Taljjae (The ${m[1]})` : null;
}

/** The masks among `items` (equipment named like a Taljjae mask), in item order. */
export function masksOf(items) {
  return itemList(items).filter((i) => i?.type === "equipment" && MASK_NAMES.includes(i.name)).map((i) => i.name);
}

/**
 * The mask a token starts in: the persona in the actor's name (`Taljjae (The Hero)`), else (with `personaNamesByMask`, mask to the
 * names of that persona's own items) the persona whose own items the actor holds, else null (the plain Taljjae).
 */
export function startingMask(actor, personaNamesByMask = null) {
  const m = /\(The (\w+)\)/.exec(String(actor?.name ?? ""));
  const named = m ? `Taljjae's Mask (The ${m[1]})` : null;
  if (named && MASK_NAMES.includes(named)) return named;
  if (!personaNamesByMask) return null;
  const held = new Set(itemList(actor?.items).map((i) => i?.name));
  return MASK_NAMES.find((mask) => (personaNamesByMask[mask] ?? []).length > 0 && personaNamesByMask[mask].every((n) => held.has(n))) ?? null;
}

/** A fresh record whose worn mask is `worn`. */
export function emptyRecord(worn = null) {
  return { worn: MASK_NAMES.includes(worn) ? worn : null, wornThisCycle: [], broken: [], uses: {}, slots: {} };
}

const maskList = (v) => (Array.isArray(v) ? [...new Set(v.filter((m) => MASK_NAMES.includes(m)))] : []);
const plainObject = (v) => (v && typeof v === "object" && !Array.isArray(v) ? structuredClone(v) : {});

/** The record from a stored flag value (anything unreadable becomes the empty field), or a fresh one (`fallbackWorn`) when none is stored. */
export function normalizeRecord(raw, fallbackWorn = null) {
  if (!raw || typeof raw !== "object") return emptyRecord(fallbackWorn);
  return {
    worn: MASK_NAMES.includes(raw.worn) ? raw.worn : null,
    wornThisCycle: maskList(raw.wornThisCycle),
    broken: maskList(raw.broken),
    uses: plainObject(raw.uses),
    slots: plainObject(raw.slots),
  };
}

/**
 * The masks `record`'s creature may don next, and the record's `wornThisCycle` after the removal: the worn mask joins the list when it is
 * removed; when every unbroken mask is then on the list the cycle has completed and the list restarts empty. Candidates are the unbroken
 * masks the creature holds that are not the one worn and not on the list. `{ candidates, wornThisCycle }`.
 */
export function cyclePlan(record, masks) {
  const held = maskList(masks);
  const unbroken = held.filter((m) => !record.broken.includes(m));
  let list = record.worn && !record.wornThisCycle.includes(record.worn) ? [...record.wornThisCycle, record.worn] : [...record.wornThisCycle];
  if (unbroken.length > 0 && unbroken.every((m) => list.includes(m))) list = [];
  return { candidates: unbroken.filter((m) => m !== record.worn && !list.includes(m)), wornThisCycle: list };
}

/**
 * The next mask for `record` among the creature's `masks`: `{ mask, record }` (the record as it stands once the change is made) or null
 * when no mask can be donned. `choose(candidates)` picks among the candidates (the first by default); the text only constrains the
 * candidates, so the choice itself is the AI's discretion.
 */
export function nextMask(record, masks, choose = (candidates) => candidates[0]) {
  const { candidates, wornThisCycle } = cyclePlan(record, masks);
  if (!candidates.length) return null;
  const mask = choose(candidates);
  if (!candidates.includes(mask)) return null;
  return { mask, record: { ...structuredClone(record), worn: mask, wornThisCycle } };
}

/** The candidate with the most usable options (`usableOptions(mask)` a number), the first in the list on a tie; null for none. */
export function chooseMask(candidates, usableOptions) {
  let best = null;
  let bestCount = -Infinity;
  for (const mask of candidates ?? []) {
    const count = Number(usableOptions(mask)) || 0;
    if (count > bestCount) {
      best = mask;
      bestCount = count;
    }
  }
  return best;
}

/** How many options a persona's items give: its Strikes, its spells and its actions that are not passive (not the spellcasting entry). */
// OWNER APPROVAL NEEDED: what counts as a "usable option" (Strikes, spells and non-passive actions, one each) is this module's reading of the spec's
// "most usable options" rule; the ability text does not choose among the masks that remain.
export function countUsableOptions(items) {
  return itemList(items).filter((i) => i?.type === "melee" || i?.type === "spell" || (i?.type === "action" && i.system?.actionType?.value !== "passive")).length;
}

/** The names in a persona's stat block that the plain Taljjae's does not have (its own items), in the persona block's item order. */
export function personaItemNames(personaItems, plainItems) {
  const shared = new Set(itemList(plainItems).map((i) => i?.name));
  return itemList(personaItems).map((i) => i?.name).filter((n) => isStr(n) && !shared.has(n));
}

/** `record` with `mask` added to its broken masks (once; a name that is not a mask is ignored). Exit Stage (#2458) calls this. */
export function markMaskBroken(record, mask) {
  const next = structuredClone(record);
  if (MASK_NAMES.includes(mask) && !next.broken.includes(mask)) next.broken.push(mask);
  return next;
}

/** The HP after restoring 25, never above the maximum. */
export function healedHp(hp) {
  const value = Number(hp?.value);
  const max = Number(hp?.max);
  return Math.min(value + HEAL_AMOUNT, max);
}

/**
 * Whether Second Act's trigger and requirement hold: HP at or below 200 and nothing done yet this turn (`turnState`:
 * `{ lastAction, actionsRemaining, maxActions }`; a turn's start has no last action and every action left).
 */
export function secondActAvailable(actor, turnState) {
  const hp = actor?.system?.attributes?.hp?.value;
  if (typeof hp !== "number" || !Number.isFinite(hp) || hp > SECOND_ACT_MAX_HP) return false;
  if (!turnState) return false;
  return (turnState.lastAction ?? null) === null && turnState.actionsRemaining === turnState.maxActions;
}
