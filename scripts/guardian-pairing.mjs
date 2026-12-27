/**
 * #2012: a generated encounter pairs its bonded guardians (Chakanaj, Tattoo Guardian, Thorn Guardian) with a host or ward from
 * their own group, so Interpose (#1673) is offered from round 1 instead of after a Bond action the AI may never take.
 *
 * Called once per placed roster from the encounter placement code (encounter-generator.mjs, after the tokens exist). The pack
 * text says nothing about generation; a guardian "remains on its ward" (Tattoo Guardian lore), so it starts bonded: the same
 * state a combat Bond writes (bond-lifecycle.mjs writeBond: the record, the hidden token on the host's square; Share Life's
 * hooks read the record, there is nothing more to stash). No action is spent and there is no combat yet, so this imports
 * nothing from dungeon-combat.mjs (#2388) and needs no adjacency.
 *
 * The partner: the nearest placed creature of the SAME group (the roster the generator placed together, so an ally by
 * construction), never a player character (only the GM's `guardianWard` flag makes one a host) and never another guardian
 * (stricter than combat, which only refuses a bonded one: a guardian chained onto a guardian would hide both). Ties go to the
 * higher level, then the name, then the token id, so the same placed tokens always pair the same way. No random draw, no
 * seeded generator state is read or advanced, and no token is created. A guardian that already has a record is left alone,
 * none qualifying leaves it unbonded, and one guardian's failure never stops the next or the encounter placing.
 */
import { readBond } from "./bond.mjs";
import { loadBondTable, bondEntryFor, writeBond } from "./bond-lifecycle.mjs";
import { footprintGapSquares, whisperGmContent } from "./combat-primitives.mjs";

const MODULE_ID = "pf2e-dungeon-crawl";
const warn = (what, err) => console.warn(`${MODULE_ID} | #2012: ${what}:`, err?.message ?? err);
const esc = (v) => String(v ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);

const nameOf = (t) => t?.name ?? t?.actor?.name ?? t?.id ?? "";
const levelOf = (t) => Number(t?.actor?.system?.details?.level?.value ?? t?.actor?.level ?? 0) || 0;
const cmp = (a, b) => (a < b ? -1 : a > b ? 1 : 0);

const tokenOn = (scene, id) => {
  const tokens = scene?.tokens;
  if (!tokens || id == null) return null;
  if (typeof tokens.get === "function") return tokens.get(id) ?? null;
  return Array.from(tokens?.contents ?? tokens).find((t) => t?.id === id) ?? null;
};

/** Whether the token's actor carries a reviewed Bond with Host / Ward item (the table is keyed by the item and its text hash). */
function isBondGuardian(token, table) {
  try {
    return Array.from(token?.actor?.items ?? []).some((item) => bondEntryFor(item, table)?.ability === "bond");
  } catch {
    return false;
  }
}

/** Squares between two placed tokens' footprints (Chebyshev, footprint-aware). */
function gap(a, b, grid) {
  const { dx, dy } = footprintGapSquares(a, b, grid);
  return Math.max(dx, dy);
}

/** The best host for `guardian` among `hosts`: nearest, then higher level, then name, then id. Null when none. */
function chooseHost(guardian, hosts, grid) {
  const scored = hosts.map((h) => ({ h, d: gap(guardian, h, grid) }));
  scored.sort((a, b) => a.d - b.d || levelOf(b.h) - levelOf(a.h) || cmp(nameOf(a.h), nameOf(b.h)) || cmp(a.h.id, b.h.id));
  return scored[0]?.h ?? null;
}

/**
 * Pairs each guardian among `placed` (the `{ name, actorId, tokenId }` rows spawnCreatures returned for one group) with the best
 * host of that group and starts it bonded. `deps` (tests): `table`, `write(actor, token, hostToken, opts) => boolean`,
 * `post(html)`. Returns `{ paired: [{ guardianId, hostId }], notes: [the chat lines] }`. Never throws.
 */
export async function pairGuardians(scene, placed, deps = {}) {
  const result = { paired: [], notes: [] };
  try {
    if (!scene || !Array.isArray(placed) || placed.length < 2) return result;
    const table = deps.table ?? (await loadBondTable());
    if (!Array.isArray(table) || !table.length) return result;
    const write = deps.write ?? writeBond;
    const post = deps.post ?? whisperGmContent;
    const grid = scene.grid?.size ?? 100;
    const seen = new Set();
    const tokens = [];
    for (const row of placed) {
      const token = tokenOn(scene, row?.tokenId);
      if (!token?.actor || seen.has(token.id)) continue;
      seen.add(token.id);
      tokens.push(token);
    }
    const guardians = tokens.filter((t) => isBondGuardian(t, table));
    if (!guardians.length) return result;
    const hosts = tokens.filter((t) => !guardians.includes(t) && t.actor.type !== "character");
    guardians.sort((a, b) => levelOf(b) - levelOf(a) || cmp(nameOf(a), nameOf(b)) || cmp(a.id, b.id));
    for (const guardian of guardians) {
      try {
        if (readBond(guardian.actor, scene)) continue; // a live record is the GM's or a combat's: untouched
        const host = chooseHost(guardian, hosts, grid);
        if (!host) continue;
        if ((await write(guardian.actor, guardian, host, { label: `${nameOf(guardian)} starting bond` })) !== true) continue;
        const note = `${nameOf(guardian)} starts bonded to ${nameOf(host)}.`;
        result.paired.push({ guardianId: guardian.id, hostId: host.id });
        result.notes.push(note);
        try {
          await post(`<p>${esc(note)}</p>`);
        } catch (err) {
          warn("posting the pairing line failed", err);
        }
      } catch (err) {
        warn(`pairing ${nameOf(guardian)} failed`, err);
      }
    }
  } catch (err) {
    warn("pairing failed", err);
  }
  return result;
}
