/**
 * #1077: the module's record of an actor's current (assumed) form -- the
 * `flags.pf2e-dungeon-crawl.form` handle that the `inForm` requirement, the
 * Dismiss entries and the Strike restriction read. The PF2e effect item
 * carries the form's rule elements; this record is the module's own pointer
 * to that item. Both are removed together.
 *
 * Record: { slug, name, source, entryKey, effectUuid, enteredAtWorldTime,
 * expiresAtWorldTime: number | null, dismissCost: 0 | 1, scraps: boolean,
 * restricts: ("melee-attack" | "ranged-attack")[] }.
 */
const MODULE_ID = "pf2e-dungeon-crawl";
const FLAG = "form";
const LEAVING = new Set();

/** The embedded effect item's id: the last segment of the record's uuid. */
export function formEffectId(record) {
  const uuid = record?.effectUuid;
  if (typeof uuid !== "string" || !uuid) return null;
  return uuid.split(".").pop() || null;
}

function readRecord(actor) {
  const record = actor?.getFlag?.(MODULE_ID, FLAG);
  return record && typeof record === "object" ? record : null;
}

/**
 * The actor's current form record, or null. A record whose effect item no
 * longer exists (expired or deleted by hand) reads as not in form and is
 * cleaned (fire-and-forget; reads stay synchronous).
 */
export function currentForm(actor) {
  const record = readRecord(actor);
  if (!record) return null;
  const id = formEffectId(record);
  if (id && actor.items?.get?.(id)) return record;
  try {
    Promise.resolve(actor.unsetFlag?.(MODULE_ID, FLAG)).catch(() => {});
  } catch {
    // Cleaning is best-effort; the read is already "not in form".
  }
  return null;
}

/**
 * Leaves the current form: clears the record first (so the effect item's own
 * deletion hook finds nothing left to do), then removes the effect item.
 * Idempotent; returns the removed record, or null when there was none.
 */
export async function leaveForm(actor, { reason = null } = {}) {
  const record = readRecord(actor);
  if (!record) return null;
  // Two callers can race (the effect's deletion hook and combat-end cleanup):
  // only the first to claim a record gets it back.
  const claim = `${actor.uuid ?? ""}|${record.effectUuid}`;
  if (LEAVING.has(claim)) return null;
  LEAVING.add(claim);
  try {
    await actor.unsetFlag?.(MODULE_ID, FLAG);
    const id = formEffectId(record);
    if (id && actor.items?.get?.(id)) {
      try {
        await actor.deleteEmbeddedDocuments("Item", [id]);
      } catch (err) {
        console.warn(`${MODULE_ID} | #1077: removing ${record.name ?? record.slug}'s form effect failed (${reason ?? "leave"}):`, err?.message ?? err);
      }
    }
  } finally {
    LEAVING.delete(claim);
  }
  return record;
}

/**
 * Records `record` as the actor's form, first leaving any form it is already
 * in (its effect removed). Returns the previous record that was left, or null.
 */
export async function enterForm(actor, record) {
  const previous = await leaveForm(actor, { reason: "replaced" });
  await actor.setFlag(MODULE_ID, FLAG, record);
  return previous;
}

/** `inForm`, `inForm:<slug>`, `notInForm` against the actor. Anything else is false. */
export function formRequirementHolds(requirement, actor) {
  const text = String(requirement);
  if (text === "notInForm") return !currentForm(actor);
  if (text === "inForm") return !!currentForm(actor);
  const match = /^inForm:([a-z0-9][a-z0-9-]*)$/.exec(text);
  if (match) return currentForm(actor)?.slug === match[1];
  return false;
}

export function isRangedStrike(action) {
  const range = action?.item?.system?.range;
  const increment = typeof range === "number" ? range : range?.increment;
  if (Number.isFinite(increment) && increment > 0) return true;
  return (action?.item?.system?.traits?.value ?? []).some((t) => String(t).startsWith("range-increment"));
}

/** The line the reasoning model sees while a form restricts Strikes, or null. */
export function formNote(actor) {
  const form = currentForm(actor);
  const restricts = form?.restricts;
  if (!Array.isArray(restricts) || !restricts.length) return null;
  const both = restricts.includes("melee-attack") && restricts.includes("ranged-attack");
  const what = both ? "cannot Strike" : restricts.includes("melee-attack") ? "cannot make melee Strikes" : "cannot make ranged Strikes";
  return `in ${form.name ?? form.slug}: ${what}`;
}

/** Whether the actor's current form forbids this Strike action (melee and/or ranged). */
export function formRestrictsStrike(actor, action) {
  if (action?.type !== "strike") return false;
  const restricts = currentForm(actor)?.restricts;
  if (!Array.isArray(restricts) || !restricts.length) return false;
  return restricts.includes(isRangedStrike(action) ? "ranged-attack" : "melee-attack");
}
