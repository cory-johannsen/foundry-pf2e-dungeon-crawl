/**
 * #2130: Taljjae's Change Characters and Second Act on the Foundry side (the rules are change-characters-logic.mjs).
 *
 * The swap reads the persona items from the pf2e pack stat blocks (`pf2e.lost-omens-bestiary`, the actors `Taljjae (The X)`): a persona's own
 * items are those of its block whose names the plain `Taljjae` block does not have (the plain block is exactly the shared set), so nothing is
 * hand-written. The items the module adds carry the flag `flags.pf2e-dungeon-crawl.personaMask = <mask>`; only flagged items (and, for the
 * persona a token was built from, that persona's own unflagged items by name) are ever removed. Effects, the shared abilities and the masks
 * themselves are never touched.
 *
 * The change is all or nothing: the new items are created first (spellcasting entry, then the rest with the spells' `system.location.value`
 * remapped to the new entry's id, then a prepared entry's slots remapped to the new spell ids), then the HP and the record are written, and
 * the old items are deleted last. A failure undoes what was done, tells the GM and reports `{ changed: false, reason }`.
 *
 * Limited use: "removing a mask and later reapplying it doesn't restore any limited-use abilities". Before the old items are deleted, their
 * `frequency.value` is kept in the record's `uses` by name, and a spellcasting entry's spent slots (a spontaneous slot's `value`, a prepared
 * slot's `expended`) in `slots` by entry name; both are restored when the persona's items are added again.
 *
 * Lives outside dungeon-combat.mjs (#2388): the collaborators that still live there come in as `core`, so this module never imports the
 * core. `core`: isAbilityRecharged(combat, id, slug), setAbilityRecharge(combat, id, slug, formula), actionItemSlug(item),
 * featGatingTraits(item), getAgentTurnState(combat, id), maxActions (a full turn's actions), postPublicChat(html), whisperGmContent(html).
 */
import {
  isChangeCharactersItem, isSecondActItem, masksOf, itemList, normalizeRecord, startingMask, personaOfMask,
  personaItemNames, cyclePlan, nextMask, chooseMask, countUsableOptions, healedHp, secondActAvailable, markMaskBroken, MASK_NAMES,
} from "./change-characters-logic.mjs";
import { clearFlag } from "./clear-flag.mjs"; // #3517

const MODULE_ID = "pf2e-dungeon-crawl";
/** The actor flag holding the record. */
export const CHANGE_CHARACTERS_FLAG = "changeCharacters";
/** The item flag on every item the module adds for a mask: the mask's name. */
export const PERSONA_FLAG = "personaMask";
/** The npcSelf family of the one-action offer. */
export const CHANGE_CHARACTERS_FAMILY = "changeCharacters";
const PACK_ID = "pf2e.lost-omens-bestiary";
const PLAIN_NAME = "Taljjae";
/** The one-round recharge that is the module's once-per-round frequency (as for Flurry of Blows and the other once-per-round abilities). */
const ONCE_PER_ROUND = "1";

const esc = (s) => String(s ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
const flagOf = (item) => (typeof item?.getFlag === "function" ? item.getFlag(MODULE_ID, PERSONA_FLAG) : item?.flags?.[MODULE_ID]?.[PERSONA_FLAG]);
const sourceOf = (item) => (typeof item?.toObject === "function" ? item.toObject() : structuredClone(item));

/** The items of the stat block named `name` in the pf2e Lost Omens bestiary pack, as plain item sources. Throws when the pack or the block is missing. */
export async function loadStatBlockFromPack(name) {
  const pack = globalThis.game?.packs?.get?.(PACK_ID);
  if (!pack) throw new Error(`the compendium ${PACK_ID} is not available`);
  const entry = Array.from(pack.index?.values?.() ?? pack.index ?? []).find((e) => e?.name === name);
  if (!entry) throw new Error(`${name} is not in ${PACK_ID}`);
  const doc = await pack.getDocument(entry._id ?? entry.id);
  if (!doc) throw new Error(`${name} could not be read from ${PACK_ID}`);
  return itemList(doc.items).map(sourceOf);
}

/** The actor's record: the stored flag normalized, or a fresh one whose worn mask is the persona in the actor's name. */
export function readRecord(actor) {
  return normalizeRecord(actor?.getFlag?.(MODULE_ID, CHANGE_CHARACTERS_FLAG), startingMask(actor));
}

/** Records `mask` as broken on `actor` (Exit Stage, #2458, calls this); written only when it was not already. */
export async function markActorMaskBroken(actor, mask) {
  const record = readRecord(actor);
  const next = markMaskBroken(record, mask);
  if (next.broken.length !== record.broken.length) await actor.setFlag(MODULE_ID, CHANGE_CHARACTERS_FLAG, next);
  return next;
}

// --- limited-use state -------------------------------------------------------------------------------------------------------------

/** A spellcasting entry's spent slots by spell name (ids do not survive the swap): `{ slotN: { value?, prepared?: [{ name, expended? }] } }`. */
function slotState(entry, spellsById) {
  const out = {};
  for (const [key, slot] of Object.entries(entry.system?.slots ?? {})) {
    const kept = {};
    if (typeof slot?.value === "number") kept.value = slot.value;
    if (Array.isArray(slot?.prepared)) kept.prepared = slot.prepared.map((p) => ({ name: spellsById.get(p?.id) ?? null, ...(p?.expended ? { expended: true } : {}) }));
    out[key] = kept;
  }
  return out;
}

/** The slots of a re-created entry: the source slots with the prepared ids remapped to the new spells, and the saved spent state laid over them. */
function restoredSlots(sourceSlots, saved, spellIdMap, newSpellNameById) {
  const out = structuredClone(sourceSlots ?? {});
  for (const [key, slot] of Object.entries(out)) {
    if (Array.isArray(slot.prepared)) slot.prepared = slot.prepared.map((p) => ({ ...p, id: spellIdMap.get(p.id) ?? p.id }));
    const was = saved?.[key];
    if (!was) continue;
    if (typeof was.value === "number" && typeof slot.value === "number") slot.value = Math.min(was.value, typeof slot.max === "number" ? slot.max : was.value);
    if (Array.isArray(was.prepared) && Array.isArray(slot.prepared)) {
      slot.prepared = slot.prepared.map((p, n) => (was.prepared[n]?.expended && was.prepared[n].name === newSpellNameById.get(p.id) ? { ...p, expended: true } : p));
    }
  }
  return out;
}

// --- the swap ----------------------------------------------------------------------------------------------------------------------

const defaultDeps = () => ({
  loadStatBlock: loadStatBlockFromPack,
  choose: null,
  postLine: async (html) => { await globalThis.ChatMessage.create({ content: html }); },
  whisperGm: async (html) => { await globalThis.ChatMessage.create({ content: html, whisper: globalThis.ChatMessage.getWhisperRecipients("GM").map((u) => u.id) }); },
});

/** The record of an actor that has none stored, when its name gives no persona: the persona whose own items it holds (reads the seven persona blocks). */
async function startingMaskFromItems(actor, plain, load) {
  const byName = startingMask(actor);
  if (byName) return byName;
  const shared = new Set(plain.map((i) => i.name));
  const held = itemList(actor.items);
  const hasOwn = held.some((i) => ["melee", "spell", "action", "spellcastingEntry"].includes(i?.type) && !shared.has(i.name));
  if (!hasOwn) return null;
  const byMask = {};
  for (const mask of MASK_NAMES) byMask[mask] = personaItemNames(await load(personaOfMask(mask)), plain);
  return startingMask(actor, byMask);
}

/**
 * Taljjae removes its mask and dons the next one: swaps the persona items, restores 25 Hit Points (never above the maximum) and updates the
 * record. `deps` (all optional): `loadStatBlock(name)`, `choose(candidates)` (replaces the usable-options choice), `postLine(html)`,
 * `whisperGm(html)`. Does not touch the once-per-round recharge (the caller sets it). Returns `{ changed: true, mask, previous, healed }`
 * or `{ changed: false, reason }`; a failure leaves the actor as it was and whispers the GM.
 */
export async function changeCharacters(actor, deps = {}) {
  const d = { ...defaultDeps(), ...deps };
  const done = { items: [], hp: null, flag: false };
  const previousFlag = actor?.getFlag?.(MODULE_ID, CHANGE_CHARACTERS_FLAG);
  try {
    const masks = masksOf(actor.items);
    const plain = await d.loadStatBlock(PLAIN_NAME);
    const stored = actor.getFlag(MODULE_ID, CHANGE_CHARACTERS_FLAG);
    const record = normalizeRecord(stored, stored ? null : await startingMaskFromItems(actor, plain, d.loadStatBlock));
    const plan = cyclePlan(record, masks);
    if (!plan.candidates.length) return { changed: false, reason: "no mask is available (every other mask is worn this cycle or broken)" };
    const hp = actor.system?.attributes?.hp;
    if (!Number.isFinite(hp?.value) || !Number.isFinite(hp?.max)) throw new Error("the Hit Points are unreadable");

    // The candidates' items, and the choice.
    const own = {};
    for (const mask of plan.candidates) {
      const block = await d.loadStatBlock(personaOfMask(mask));
      const names = new Set(personaItemNames(block, plain));
      own[mask] = block.filter((i) => names.has(i.name));
    }
    const chosen = nextMask(record, masks, (candidates) => (d.choose ? d.choose(candidates) : chooseMask(candidates, (m) => countUsableOptions(own[m]))));
    if (!chosen) return { changed: false, reason: "no mask could be chosen" };
    const { mask } = chosen;
    const next = chosen.record;

    // What goes: the items flagged for the old mask; for the persona the token was built from, that persona's own unflagged items by name.
    const held = itemList(actor.items);
    let old = record.worn ? held.filter((i) => flagOf(i) === record.worn) : [];
    if (record.worn && !old.length && !held.some((i) => flagOf(i))) {
      const names = new Set(personaItemNames(await d.loadStatBlock(personaOfMask(record.worn)), plain));
      old = held.filter((i) => names.has(i.name) && !flagOf(i) && i.type !== "effect" && i.type !== "equipment");
    }
    const spellsById = new Map(old.filter((i) => i.type === "spell").map((i) => [i.id, i.name]));
    for (const item of old) {
      if (typeof item.system?.frequency?.value === "number") next.uses[item.name] = item.system.frequency.value;
      if (item.type === "spellcastingEntry") next.slots[item.name] = slotState(item, spellsById);
    }

    // What comes: the new persona's items, flagged, with the saved use counts.
    const sources = own[mask].map((src) => {
      const s = structuredClone(src);
      s.flags = { ...(s.flags ?? {}), [MODULE_ID]: { ...(s.flags?.[MODULE_ID] ?? {}), [PERSONA_FLAG]: mask } };
      if (s.system?.frequency && typeof next.uses[s.name] === "number") s.system.frequency.value = next.uses[s.name];
      return s;
    });
    const entrySources = sources.filter((s) => s.type === "spellcastingEntry");
    const restSources = sources.filter((s) => s.type !== "spellcastingEntry");
    const strip = (s) => { const { _id, ...rest } = s; return rest; };

    const entries = entrySources.length ? await actor.createEmbeddedDocuments("Item", entrySources.map(strip)) : [];
    done.items.push(...entries);
    const entryIdMap = new Map(entrySources.map((s, n) => [s._id, entries[n]?.id]));
    const restDocs = restSources.length
      ? await actor.createEmbeddedDocuments("Item", restSources.map((s) => {
        const c = strip(s);
        if (c.type === "spell" && entryIdMap.has(c.system?.location?.value)) c.system = { ...c.system, location: { ...c.system.location, value: entryIdMap.get(c.system.location.value) } };
        return c;
      }))
      : [];
    done.items.push(...restDocs);
    if (entrySources.some((s) => !entryIdMap.get(s._id)) || restDocs.length !== restSources.length) throw new Error("the new items were not all created");
    const spellIdMap = new Map();
    const newSpellNameById = new Map();
    restSources.forEach((s, n) => {
      if (s.type !== "spell") return;
      spellIdMap.set(s._id, restDocs[n].id);
      newSpellNameById.set(restDocs[n].id, s.name);
    });
    const slotUpdates = entrySources
      .map((s, n) => ({ _id: entries[n].id, "system.slots": restoredSlots(s.system?.slots, next.slots[s.name], spellIdMap, newSpellNameById) }))
      .filter((u, n) => Object.keys(u["system.slots"]).length > 0 && JSON.stringify(u["system.slots"]) !== JSON.stringify(entrySources[n].system?.slots));
    if (slotUpdates.length) await actor.updateEmbeddedDocuments("Item", slotUpdates);

    // The heal, the record, and last the removal of the old items.
    const before = hp.value;
    const after = healedHp(hp);
    if (after !== before) {
      await actor.update({ "system.attributes.hp.value": after });
      done.hp = before;
    }
    await actor.setFlag(MODULE_ID, CHANGE_CHARACTERS_FLAG, next);
    done.flag = true;
    if (old.length) await actor.deleteEmbeddedDocuments("Item", old.map((i) => i.id));

    const healed = after - before;
    try {
      await d.postLine(`<p>${esc(actor.name)} removes its mask and dons ${esc(mask)}${healed ? `, restoring ${healed} Hit Points` : ""}.</p>`);
    } catch (err) {
      console.warn(`${MODULE_ID} | #2130: the Change Characters chat line failed:`, err?.message ?? err);
    }
    return { changed: true, mask, previous: record.worn, healed };
  } catch (err) {
    const undone = [];
    if (done.flag) {
      try {
        if (previousFlag === undefined) await clearFlag(actor, MODULE_ID, CHANGE_CHARACTERS_FLAG);
        else await actor.setFlag(MODULE_ID, CHANGE_CHARACTERS_FLAG, previousFlag);
      } catch (e) { undone.push(`the Change Characters record`); console.error(`${MODULE_ID} | #2130: restoring the record failed:`, e?.message ?? e); }
    }
    if (done.hp !== null) {
      try { await actor.update({ "system.attributes.hp.value": done.hp }); } catch (e) { undone.push("the Hit Points"); console.error(`${MODULE_ID} | #2130: restoring the Hit Points failed:`, e?.message ?? e); }
    }
    if (done.items.length) {
      try { await actor.deleteEmbeddedDocuments("Item", done.items.map((i) => i.id)); } catch (e) { undone.push("the new mask items"); console.error(`${MODULE_ID} | #2130: removing the new items failed:`, e?.message ?? e); }
    }
    console.error(`${MODULE_ID} | #2130: Change Characters failed for ${actor?.name}:`, err?.message ?? err);
    try {
      await d.whisperGm(`<p>Change Characters failed for ${esc(actor?.name)} (${esc(err?.message ?? err)}); nothing was changed${undone.length ? `, except that ${esc(undone.join(", "))} could not be restored: check them by hand` : ""}.</p>`);
    } catch (e) {
      console.error(`${MODULE_ID} | #2130: the GM note failed:`, e?.message ?? e);
    }
    return { changed: false, reason: String(err?.message ?? err) };
  }
}

// --- the offer, the executor and Second Act -----------------------------------------------------------------------------------------

/** Whether a mask can be donned now (the unbroken masks not worn this cycle; the cycle restarting counts). */
function maskAvailable(actor) {
  return cyclePlan(readRecord(actor), masksOf(actor.items)).candidates.length > 0;
}

/** The npcSelf vocabulary entries `item` offers `combatant` (none, or one), for computeNpcSelfEntries. */
export function changeCharactersEntries(combat, combatant, item, actionsRemaining, core) {
  try {
    const actor = combatant?.actor;
    if (actor?.type !== "npc" || !isChangeCharactersItem(item) || actionsRemaining < 1) return [];
    if (!core.isAbilityRecharged(combat, combatant.id, core.actionItemSlug(item)) || !maskAvailable(actor)) return [];
    return [{
      itemId: item.id, slug: core.actionItemSlug(item), name: item.name, family: CHANGE_CHARACTERS_FAMILY, cost: 1, traits: core.featGatingTraits(item),
      hpFraction: null, tier: 2, effectSummary: null, durationLabel: null, frequencyLabel: null, targetId: null, affectedIds: [],
      summary: `${item.name} (1 action): remove the current mask and don a new one, restoring 25 Hit Points`,
    }];
  } catch (err) {
    console.warn(`${MODULE_ID} | #2130: offering ${item?.name} failed:`, err?.message ?? err);
    return [];
  }
}

const recordRecharge = async (core, combat, combatant, item) => {
  try {
    await core.setAbilityRecharge(combat, combatant.id, core.actionItemSlug(item), ONCE_PER_ROUND); // once per round: back next round
  } catch (err) {
    console.warn(`${MODULE_ID} | #2130: recording ${item.name}'s recharge failed:`, err?.message ?? err);
  }
};

const coreDeps = (core) => ({ postLine: core.postPublicChat, whisperGm: core.whisperGmContent });

/**
 * Runs the one-action Change Characters: everything is re-read now and a use that no longer holds returns `{ performed: false }` with
 * nothing spent. The once-per-round recharge is recorded after a change.
 */
export async function executeChangeCharacters(combat, combatant, item, candidate, core, deps = {}) {
  const noop = { performed: false };
  const actor = combatant?.actor;
  if (actor?.type !== "npc" || !isChangeCharactersItem(item)) return noop;
  if (!core.isAbilityRecharged(combat, combatant.id, core.actionItemSlug(item)) || !maskAvailable(actor)) return noop;
  const result = await changeCharacters(actor, { ...coreDeps(core), ...deps });
  if (!result.changed) return noop;
  await recordRecharge(core, combat, combatant, item);
  return { performed: true, attacks: 0, tone: "success", healed: result.healed, text: `${item.name}: dons ${result.mask}${result.healed ? `, restoring ${result.healed} Hit Points` : ""}` };
}

/**
 * Second Act, at the start of the turn (turn-start-feat-trigger.mjs's `emitTurnStart` calls this): a free action that makes the creature
 * Change Characters. It needs the pinned Second Act, the pinned Change Characters (an ability's frequency limits every use of it, so the
 * change spends the once-per-round recharge: Change Characters is not offered again this round, and Second Act does not fire while that
 * recharge is still running), HP at or below 200 and nothing done yet this turn. Never throws; returns `{ ran }`.
 */
export async function secondActAtTurnStart(combat, combatant, core, deps = {}) {
  try {
    const actor = combatant?.actor;
    if (actor?.type !== "npc" || combatant.isDefeated) return { ran: false };
    const items = itemList(actor.items);
    const secondAct = items.find(isSecondActItem);
    const change = items.find(isChangeCharactersItem);
    if (!secondAct || !change) return { ran: false };
    if (!secondActAvailable(actor, { ...core.getAgentTurnState(combat, combatant.id), maxActions: core.maxActions })) return { ran: false };
    if (!core.isAbilityRecharged(combat, combatant.id, core.actionItemSlug(change)) || !maskAvailable(actor)) return { ran: false };
    const result = await changeCharacters(actor, { ...coreDeps(core), ...deps });
    if (!result.changed) return { ran: false };
    await recordRecharge(core, combat, combatant, change);
    return { ran: true, mask: result.mask };
  } catch (err) {
    console.error(`${MODULE_ID} | #2130: Second Act for ${combatant?.name ?? "a combatant"} failed:`, err?.message ?? err);
    return { ran: false };
  }
}

