// #1762: keeps the initiative a module-built effect carries in its creation data. pf2e 8.7.2 EffectPF2e._preCreate
// overwrites `_source.system.start` of every owned effect with the world time and
// `this.origin?.combatant?.initiative ?? game.combat?.combatant?.initiative ?? null`. `game.combat` is the combat of
// the scene the CLIENT views, so on a client viewing another scene both lookups are null and the copy keeps
// initiative null, whatever the builder (agentSelfEffectSource and the other start writers) put in the data.
// A turn-start/turn-end effect then never counts from the acting creature's own turn.
//
// Foundry runs the document's own `_preCreate` first and the `preCreateItem` hooks after it (unverified live: the
// core source is not on the dev machine), so a preCreateItem handler can correct `_source` with updateSource. As a
// belt and braces for the opposite order, `createItem` re-stamps once, on the creating client, when the stored
// initiative still differs from the one the data carried.
//
// Only module-made effects (the data carries `flags.pf2e-dungeon-crawl`) whose data carries a FINITE initiative
// are touched (0 is finite). pf2e-native effects and effects without an initiative stay exactly as pf2e writes them.
const MODULE_ID = "pf2e-dungeon-crawl";
/** #2671: the restore marker `pausedSource` puts on a restored effect's data; the stamp removes it once applied. */
export const START_STAMP_FLAG = "startStamp";
const PENDING_TTL_MS = 10_000;
const PENDING_CAP = 100;

const intendedInitiative = (data) => {
  const v = data?.system?.start?.initiative;
  return typeof v === "number" && Number.isFinite(v) ? v : null;
};

/** True for an owned, module-made effect whose creation data carries a finite start.initiative. Never throws. */
export function isStampableEffect(document, data) {
  try {
    if (!document || !data) return false;
    if ((document.type ?? data.type) !== "effect") return false;
    if (!(document.isOwned ?? !!document.parent)) return false;
    const flags = data.flags?.[MODULE_ID];
    if (!flags || typeof flags !== "object") return false;
    if (flags[START_STAMP_FLAG] === true) return true; // #2671: a restored paused effect, null initiative allowed
    return intendedInitiative(data) !== null;
  } catch {
    return false;
  }
}

/** `{ value, initiative }` the copy should carry: the data's value when finite and > 0 (a deliberate start), else the
 * value pf2e wrote (the world time at creation, which the builders also use). */
function wantedStart(data, storedStart) {
  const dv = Number(data.system.start.value);
  const stored = Number(storedStart?.value);
  const value = Number.isFinite(dv) && dv > 0 ? dv : Number.isFinite(stored) ? stored : (globalThis.game?.time?.worldTime ?? 0);
  return { value, initiative: intendedInitiative(data) };
}

// intents the createItem fallback checks: key -> one entry { document, initiative, value, at }. Keyed by parent uuid
// and name because the document id may not exist yet in preCreate; a newer creation of the same key supersedes the
// older one, so a creation that was cancelled can never stamp a later effect. At createItem the entry is matched by
// the document instance or id when either is known, else by the key alone while still fresh.
const pending = new Map();
const keyOf = (document) => `${document.parent?.uuid ?? ""}|${document.name ?? ""}`;
const remember = (document, want) => {
  const now = Date.now();
  for (const [k, e] of pending) if (now - e.at >= PENDING_TTL_MS) pending.delete(k);
  if (pending.size >= PENDING_CAP) pending.delete(pending.keys().next().value);
  pending.set(keyOf(document), { ...want, document, id: document.id ?? null, at: now });
};

/** preCreateItem handler. Never throws and never cancels the creation. */
export function stampEffectStart(document, data) {
  try {
    if (!isStampableEffect(document, data)) return;
    const want = wantedStart(data, document._source?.system?.start);
    remember(document, { ...want, marked: data.flags?.[MODULE_ID]?.[START_STAMP_FLAG] === true });
    if (document._source?.system?.start?.initiative === want.initiative && document._source?.system?.start?.value === want.value) return;
    document.updateSource({ "system.start": want });
  } catch (err) {
    console.warn(`${MODULE_ID} | #1762: stamping an effect's start failed; continuing:`, err);
  }
}

/** #3090: removes the restore marker from `item` when it carries it. Never throws (a failure is warned about). */
async function clearRestoreMarker(item) {
  try {
    if (item.flags?.[MODULE_ID]?.[START_STAMP_FLAG] !== true) return;
    await item.unsetFlag(MODULE_ID, START_STAMP_FLAG);
  } catch (err) {
    console.warn(`${MODULE_ID} | #2671: clearing the restore marker failed; continuing:`, err);
  }
}

/** createItem handler, creating client only: re-stamps once when the stored initiative still differs, and clears the restore marker. */
export async function restampCreatedEffect(item, _options, userId) {
  try {
    if (!item || item.type !== "effect" || userId !== globalThis.game?.user?.id) return;
    const key = keyOf(item);
    const entry = pending.get(key);
    // #3090: the marker is cleared on every path below, not only after a matched pending entry (no entry, the TTL and a
    // different instance used to return before reaching it and left `startStamp: true` on the effect).
    if (!entry) return await clearRestoreMarker(item);
    const sameDoc = entry.document === item || (entry.id && item.id && entry.id === item.id);
    const knownOther = (entry.id && item.id && entry.id !== item.id);
    if (knownOther || (!sameDoc && Date.now() - entry.at >= PENDING_TTL_MS)) return await clearRestoreMarker(item);
    pending.delete(key);
    const start = item._source?.system?.start;
    // #2671: the value is compared too, so a wrong value is corrected whichever order the system's _preCreate and the hook ran in
    if (start?.initiative !== entry.initiative || start?.value !== entry.value) {
      await item.update({ "system.start": { value: entry.value, initiative: entry.initiative } });
    }
    await clearRestoreMarker(item);
  } catch (err) {
    console.warn(`${MODULE_ID} | #1762: re-stamping an effect's start failed; continuing:`, err);
  }
}

/** Registers both handlers on `Hooks`. */
export function registerEffectStartStamp(Hooks) {
  Hooks.on("preCreateItem", (document, data) => stampEffectStart(document, data));
  Hooks.on("createItem", (item, options, userId) => restampCreatedEffect(item, options, userId));
}
