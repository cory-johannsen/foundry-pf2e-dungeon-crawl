/**
 * #2011: the guardians' bond lifecycle (Chakanaj; Tattoo Guardian; Thorn Guardian), on #1673's bond record (bond.mjs).
 *
 *  - Bond with Host / Bond with Ward (1 action, concentrate, move): "The chakanaj enters the space of the creature
 *    (thereafter called its host) ... occupies the same space as its host and moves with its host." The guardian's
 *    bond record becomes `{ hostTokenId, state: "bonded" }`, its token is hidden and put on the host's square.
 *  - Peel Away / Fly Free (1 action, Bonded): the guardian "removes itself from its host and enters an adjacent
 *    space": the record becomes `free` (the host stays as its ward, so Interpose still reads it), the token is put
 *    on a free adjacent square and unhidden.
 *  - While bonded the guardian's token follows its host (registerBondHooks), and a host that is deleted or defeated
 *    frees it.
 *
 * Hiding the token is the model of "occupies the same space": nothing can target the guardian, so attacks land on the
 * host. The constant Share Life effect is share-life.mjs (#2359, with a recorded deviation D1 from RAW, see there). The higher AC or saving throw of guardian and host and area effects applying to both are
 * guardian-defenses.mjs (#2360). NOT MODELLED (filed): the Chakanaj's Impersonating (no model in the module).
 *
 * The reviewed entries are data/npc-bond-abilities.json (pinned by `descriptionHash`; a changed text disables its
 * entry). The module's combat helpers come from the leaf modules (combat-leaves.mjs, combat-primitives.mjs,
 * placement.mjs); this file imports nothing from dungeon-combat.mjs.
 */
import { warnHashMiss } from "./hash-gate-miss.mjs"; // #4163
import { descriptionHash } from "./npc-prose-table.mjs";
import { readBond, bondTargetToken, guardiansBondedTo, isHiddenBondedGuardian } from "./bond.mjs";
import { registerGuardianDefenseHooks } from "./guardian-defenses.mjs"; // #2360
import { chebyshevSquares } from "./combat-leaves.mjs";
import { combatantAllies, actionItemSlug, whisperGmContent, FEAT_TURN_GATING_TRAITS, otherVisibleTokenFootprints, sceneWallBlockedEdges, sceneBounds } from "./combat-primitives.mjs";
import { footprint, freeSpot, overlaps, isPositionChange } from "./placement.mjs";
import { findPath } from "./pathfinding.mjs";
import { stashShareLifeHp, handleShareLifeHpChange } from "./share-life.mjs";
import { clearFlag } from "./clear-flag.mjs"; // #3517
import { placeToken } from "./scripted-move.mjs"; // #3820

const MODULE_ID = "pf2e-dungeon-crawl";
/** The actor flag a GM sets on a player character to make it a legal host/ward: the guardian's token id. */
export const GUARDIAN_WARD_FLAG = "guardianWard";
export const BOND_FAMILY = "bond";
export const RELEASE_FAMILY = "release";
const ABILITIES = Object.freeze(["bond", "release"]);
const KINDS = Object.freeze(["host", "ward"]);
const isObj = (v) => v !== null && typeof v === "object" && !Array.isArray(v);

function entryProblems(e) {
  if (!isObj(e)) return ["entry must be an object"];
  const p = [];
  if (typeof e.name !== "string" || !e.name) p.push("name required");
  if (!/^[0-9a-f]{14}$/.test(String(e.descriptionHash))) p.push("descriptionHash must be 14 hex digits");
  if (!ABILITIES.includes(e.ability)) p.push(`ability must be one of ${ABILITIES.join("/")}`);
  if (!KINDS.includes(e.kind)) p.push(`kind must be one of ${KINDS.join("/")}`);
  if (e.cost !== 1) p.push("cost must be 1");
  if (typeof e.reviewer !== "string" || e.reviewer.length < 10) p.push("reviewer note required");
  return p;
}

/** Validates the shipped table: `{ entries, problems }`. A bad or duplicate entry is dropped with a problem; the rest
 * still load. Mirrors the JSON schema. */
export function validateBondTable(raw) {
  const entries = [];
  const problems = [];
  if (!isObj(raw) || !Array.isArray(raw.entries)) return { entries, problems: ["table must be an object with an entries array"] };
  const seen = new Set();
  raw.entries.forEach((e, i) => {
    const where = `entries[${i}]${isObj(e) && e.name ? ` (${e.name})` : ""}`;
    const bad = entryProblems(e);
    if (bad.length) return problems.push(...bad.map((m) => `${where}: ${m}`));
    const key = `${e.name}|${e.descriptionHash}`;
    if (seen.has(key)) return problems.push(`${where}: duplicate name and descriptionHash`);
    seen.add(key);
    entries.push(e);
  });
  return { entries, problems };
}

let TABLE_CACHE = null;

/** The validated shipped table. Never rejects: a failure logs and yields no entries (nothing is offered); failures are
 * not cached. */
export async function loadBondTable() {
  if (TABLE_CACHE) return TABLE_CACHE;
  try {
    const res = await fetch(`modules/${MODULE_ID}/data/npc-bond-abilities.json`);
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const { entries, problems } = validateBondTable(await res.json());
    for (const problem of problems) console.error(`${MODULE_ID} | #2011: skipping bond ability ${problem}`);
    TABLE_CACHE = entries;
    return entries;
  } catch (err) {
    console.error(`${MODULE_ID} | #2011: bond ability table unavailable:`, err?.message ?? err);
    return [];
  }
}

/** The loaded table, or [] before `loadBondTable` has resolved. */
export function getBondTable() {
  return TABLE_CACHE ?? [];
}

/** Test seam: replaces (or clears, with null) the cached table. */
export function setBondTable(entries) {
  TABLE_CACHE = entries;
}

/** The table entry for `item`: name and description hash match; null otherwise (including a drifted text). */
export function bondEntryFor(item, table) {
  if (!item || !Array.isArray(table) || !table.length) return null;
  const hash = descriptionHash(item.system?.description?.value);
  const found = table.find((e) => e.name === item.name && e.descriptionHash === hash) ?? null;
  if (!found) warnHashMiss("bond table", item, hash, table); // #4163
  return found;
}

const nameOf = (c) => c?.name ?? c?.actor?.name ?? c?.id;

const baseEntry = (item, entry) => ({
  itemId: item.id, slug: actionItemSlug(item), name: item.name, family: entry.ability === "bond" ? BOND_FAMILY : RELEASE_FAMILY, cost: entry.cost,
  traits: (item.system?.traits?.value ?? []).filter((t) => FEAT_TURN_GATING_TRAITS.includes(t)),
  hpFraction: null, tier: 2, effectSummary: null, durationLabel: null, frequencyLabel: null,
});

/** Whether `actor` is a guardian whose record says it is bonded (hidden on its host): such a creature is never a host. */
function isBondedGuardian(actor, scene) {
  return readBond(actor, scene)?.state === "bonded";
}

/** The default tests, over the module's own leaf helpers; `deps` overrides any of them. */
function resolveDeps(combat, deps = {}) {
  const gridSize = combat?.scene?.grid?.size ?? 100;
  return {
    adjacent: deps.adjacent ?? ((a, b) => chebyshevSquares(a, b, gridSize) <= 1),
    isAlly: deps.isAlly ?? ((c, guardian, other) => combatantAllies(c, guardian).some((x) => x.id === other.id)),
    pcMarked: deps.pcMarked ?? ((other, guardianTokenId) => other.actor?.getFlag?.(MODULE_ID, GUARDIAN_WARD_FLAG) === guardianTokenId),
  };
}

/** A combatant that can be this guardian's host or ward: alive, not itself, on the board, not another bonded guardian,
 * adjacent and willing. Willing is an ally of the guardian; a player character only when the GM marked it (the actor
 * flag `guardianWard` holding the guardian's token id), whatever its side. */
function isLegalHost(combat, guardian, other, deps) {
  if (!other?.actor || !other.token || other.id === guardian.id || other.isDefeated) return false;
  if (isBondedGuardian(other.actor, combat.scene)) return false;
  if (!deps.adjacent(guardian.token, other.token)) return false;
  if (other.actor.type === "character") return deps.pcMarked(other, guardian.token?.id) === true;
  return deps.isAlly(combat, guardian, other) === true;
}

/**
 * The vocabulary entries `item` (a matched table `entry`) offers `combatant` now. `bond`: one per adjacent willing
 * creature while the guardian has no bond record at all (a free guardian keeps its ward, so it does not bond again).
 * `release`: one while the record's state is `bonded`. `[]` otherwise.
 */
export function bondCandidates({ combat, combatant, item, entry, deps = {} }) {
  if (!entry || !combatant?.actor || !combatant.token) return [];
  const bond = readBond(combatant.actor, combat?.scene);
  const base = baseEntry(item, entry);
  if (entry.ability === "release") {
    if (bond?.state !== "bonded") return [];
    const host = Array.from(combat.combatants ?? []).find((c) => c.token?.id === bond.hostTokenId);
    return [{ ...base, targetId: null, affectedIds: host ? [host.id] : [], summary: `${item.name}: leave ${host ? nameOf(host) : "its host"} and appear on an adjacent free square` }];
  }
  if (bond) return [];
  const d = resolveDeps(combat, deps);
  const word = entry.kind === "ward" ? "ward" : "host";
  return Array.from(combat.combatants ?? [])
    .filter((other) => isLegalHost(combat, combatant, other, d))
    .map((other) => ({ ...base, targetId: other.id, affectedIds: [other.id], summary: `${item.name}: enter the space of ${nameOf(other)}, an adjacent willing creature, and move with it as its ${word}` }));
}

/**
 * The vocabulary entries for `item` when it is a reviewed Bond / Peel Away / Fly Free item, else null (the caller then
 * treats the item as any other). `[]` when it is reviewed but not offered now; never falls through to the parser, so a
 * drifted text is simply not offered.
 */
export async function bondEntries(combat, combatant, item, actionsRemaining, deps = {}) {
  const entry = bondEntryFor(item, await loadBondTable());
  if (!entry) return null;
  if (entry.cost > actionsRemaining) return [];
  return bondCandidates({ combat, combatant, item, entry, deps });
}

/** While the guardian is bonded it is offered only its release action, Interpose and End Turn (it takes no movement or Strikes of
 * its own: it would leave its host's square). The same array when it is not bonded. */
export function bondedCandidateFilter(candidates, actor, scene) {
  if (readBond(actor, scene)?.state !== "bonded") return candidates;
  // #4163: Interpose stays: its text requires the guardian to be Bonded, so a bonded guardian is offered it on its own turn.
  return candidates.filter((c) => c?.type === "endTurn" || (c?.type === "npcSelf" && (c.family === RELEASE_FAMILY || (c.family === "allyEffectSingle" && c.slug === "interpose"))));
}

// isHiddenBondedGuardian lives in bond.mjs (#2857: area-move.mjs needs it and must not import this file); re-exported for its existing callers.
export { isHiddenBondedGuardian };

/** Puts `token` at pixel (x, y) with a scripted placement (placeToken: a displace move marked pf2edcScripted, #3820). Never a wall-constrained update. */
export async function moveToken(token, x, y) {
  await placeToken(token, { x, y });
}

const tokenOn = (scene, id) => {
  const tokens = scene?.tokens;
  if (!tokens) return null;
  if (typeof tokens.get === "function") return tokens.get(id) ?? null;
  return Array.from(tokens?.contents ?? tokens).find((t) => t?.id === id) ?? null;
};
const combatantOfToken = (combat, tokenId) => Array.from(combat?.combatants ?? []).find((c) => c.token?.id === tokenId) ?? null;
const warn = (what, err) => console.warn(`${MODULE_ID} | #2011: ${what}:`, err?.message ?? err);

/** Best-effort undo of a half-done bond or release: the record, the position and the hidden flag. Never throws. */
async function rollback(actor, token, { record, x, y, hidden }) {
  const attempt = async (fn, what) => {
    try {
      await fn();
    } catch (err) {
      warn(`bond rollback (${what}) failed`, err);
    }
  };
  await attempt(() => (record ? actor.setFlag(MODULE_ID, "bond", record) : clearFlag(actor, MODULE_ID, "bond")), "record");
  if (token.x !== x || token.y !== y) await attempt(() => moveToken(token, x, y), "position");
  await attempt(() => token.update({ hidden }), "hidden flag");
}

/**
 * #2012: the write half of a bond, with no combat and no legality check (the callers decide that): writes the record
 * `{ hostTokenId: hostToken.id, state: "bonded" }`, hides `token` and puts it on the host's square (Share Life needs nothing
 * more: its hooks read the record). A failure after the record is written undoes all three and returns false. Never throws.
 */
export async function writeBond(actor, token, hostToken, { label } = {}) {
  const undo = { record: null, x: token.x, y: token.y, hidden: token.hidden === true };
  try {
    await actor.setFlag(MODULE_ID, "bond", { hostTokenId: hostToken.id, state: "bonded" });
    await token.update({ hidden: true });
    await moveToken(token, hostToken.x, hostToken.y);
  } catch (err) {
    warn(`${label ?? "Bond"} failed, rolling back`, err);
    await rollback(actor, token, undo);
    return false;
  }
  return true;
}

/**
 * Bond with Host / Ward: re-checks live that the entry is a bond entry, the guardian has no record and the host (the
 * combatant whose token is `hostTokenId`) is an adjacent willing creature, then writes the record
 * `{ hostTokenId, state: "bonded" }`, hides the guardian's token and puts it on the host's square. A failure after the
 * record is written undoes all three and returns `{ performed: false }`; a refusal writes nothing.
 */
export async function performBond(combat, combatant, item, entry, hostTokenId, deps = {}) {
  const actor = combatant?.actor;
  const token = combatant?.token;
  if (entry?.ability !== "bond" || !actor || !token) return { performed: false };
  const host = combatantOfToken(combat, hostTokenId);
  if (!host || readBond(actor, combat.scene) || !isLegalHost(combat, combatant, host, resolveDeps(combat, deps))) return { performed: false };
  if (!(await writeBond(actor, token, host.token, { label: item?.name }))) return { performed: false };
  return { performed: true, text: `enters the space of ${nameOf(host)} and moves with it, hidden`, tone: "success" };
}

/** The squares around the host's footprint a guardian could step onto: inside the scene, free of visible tokens, touching
 * the host and reachable by one legal step (the wall-aware findPath, as a mount's landing). Null when none. */
function freeAdjacentSpot(combat, token, host) {
  const grid = combat.scene?.grid?.size ?? 100;
  const mine = footprint(token, grid);
  const hostFp = footprint(host, grid);
  const occupied = otherVisibleTokenFootprints(token, grid);
  const rect = combat.scene?.dimensions?.sceneRect;
  const bounds = sceneBounds(combat, grid);
  const isBlocked = sceneWallBlockedEdges(combat);
  const around = { gx: hostFp.gx - 1, gy: hostFp.gy - 1, gw: hostFp.gw + 2, gh: hostFp.gh + 2 };
  const hostCells = [];
  for (let gx = hostFp.gx; gx < hostFp.gx + hostFp.gw; gx += 1) for (let gy = hostFp.gy; gy < hostFp.gy + hostFp.gh; gy += 1) hostCells.push({ gx, gy });
  const accept = (spot) => {
    if (!overlaps(spot, around) || overlaps(spot, hostFp)) return false;
    if (rect && !(spot.gx * grid >= rect.x && spot.gy * grid >= rect.y && (spot.gx + spot.gw) * grid <= rect.x + rect.width && (spot.gy + spot.gh) * grid <= rect.y + rect.height)) return false;
    if (bounds && (spot.gx < bounds.gx0 || spot.gy < bounds.gy0 || spot.gx > bounds.gx1 || spot.gy > bounds.gy1)) return false;
    return hostCells.some((h) => {
      if (Math.max(Math.abs(spot.gx - h.gx), Math.abs(spot.gy - h.gy)) !== 1) return false;
      const path = findPath(h, { gx: spot.gx, gy: spot.gy }, isBlocked, bounds, 50);
      return !!path && path.length === 2;
    });
  };
  return freeSpot({ occupied, gx: hostFp.gx, gy: hostFp.gy, gw: mine.gw, gh: mine.gh, maxRing: Math.max(hostFp.gw, hostFp.gh), accept });
}

/**
 * Peel Away / Fly Free: needs the `bonded` record and a free adjacent square (none: `{ performed: false }`, still
 * bonded). Sets the record to `free` (the host id kept: it is now the guardian's ward, which Interpose reads), moves the
 * token to that square and unhides it; a failure undoes the record, the position and the hidden flag.
 */
export async function performRelease(combat, combatant, item, entry, _deps = {}) {
  const actor = combatant?.actor;
  const token = combatant?.token;
  if (entry?.ability !== "release" || !actor || !token) return { performed: false };
  const bond = readBond(actor, combat.scene);
  const host = bond?.state === "bonded" ? tokenOn(combat.scene, bond.hostTokenId) : null;
  if (!host) return { performed: false };
  const spot = freeAdjacentSpot(combat, token, host);
  if (!spot) return { performed: false };
  const grid = combat.scene?.grid?.size ?? 100;
  const undo = { record: { hostTokenId: bond.hostTokenId, state: "bonded" }, x: token.x, y: token.y, hidden: token.hidden === true };
  try {
    await actor.setFlag(MODULE_ID, "bond", { hostTokenId: bond.hostTokenId, state: "free" });
    await moveToken(token, spot.gx * grid, spot.gy * grid);
    await token.update({ hidden: false });
  } catch (err) {
    warn(`${item?.name ?? "Peel Away"} failed, rolling back`, err);
    await rollback(actor, token, undo);
    return { performed: false };
  }
  return { performed: true, text: `leaves ${host.name ?? "its host"} and appears on an adjacent square`, tone: "success" };
}

/**
 * Executes a chosen Bond / Peel Away / Fly Free candidate: re-resolves the entry (a drifted text refuses), then runs
 * performBond (the candidate's `targetId` is the host combatant) or performRelease; the item's usage card is posted on
 * success. `{ performed: false }` (nothing spent) when it is no longer legal. Returns `{ performed, attacks, text, tone }`.
 */
export async function executeBondAbility(combat, combatant, candidate, item, deps = {}) {
  const entry = bondEntryFor(item, await loadBondTable());
  if (!entry || entry.cost !== candidate.cost) return { performed: false };
  let result;
  if (entry.ability === "bond" && candidate.family === BOND_FAMILY) {
    const host = Array.from(combat.combatants ?? []).find((c) => c.id === candidate.targetId);
    result = host?.token?.id ? await performBond(combat, combatant, item, entry, host.token.id, deps) : { performed: false };
  } else if (entry.ability === "release" && candidate.family === RELEASE_FAMILY) {
    result = await performRelease(combat, combatant, item, entry, deps);
  } else {
    return { performed: false };
  }
  if (!result.performed) return result;
  try {
    await item.toMessage?.();
  } catch (err) {
    warn(`posting ${item.name}'s usage card failed`, err);
  }
  return { ...result, attacks: 0 };
}

// ---- following the host, and a gone host ---------------------------------------------------------------------------

const isActiveGm = () => !!(globalThis.game?.users?.activeGM?.isSelf ?? globalThis.game?.user?.isGM);
const esc = (v) => String(v ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);

// guardiansBondedTo lives in bond.mjs (#2360); re-exported here for its existing callers.
export { guardiansBondedTo };

/**
 * The `updateToken` hook body: when a host's token moved (a Stride, a push, a teleport: any change that carries x or y or
 * a `_movement` payload), every guardian bonded to it is placed on the host's new square. The active GM's client only. The
 * guardian's own move fires the hook again, but nobody is bonded to the guardian, so nothing loops. Never throws; one
 * guardian failing does not stop the next.
 */
export async function followHost(tokenDoc, changes, _options, _userId) {
  try {
    if (!tokenDoc || !changes || !isPositionChange(changes)) return;
    if (!isActiveGm()) return;
    const x = changes.x ?? tokenDoc.x;
    const y = changes.y ?? tokenDoc.y;
    if (!Number.isFinite(x) || !Number.isFinite(y)) return;
    for (const guardian of guardiansBondedTo(tokenDoc.parent, tokenDoc.id)) {
      if (guardian.x === x && guardian.y === y) continue;
      try {
        await moveToken(guardian, x, y);
      } catch (err) {
        warn(`moving ${guardian.name ?? "a bonded guardian"} with its host failed`, err);
      }
    }
  } catch (err) {
    warn("following the host failed", err);
  }
}

/** Guardian token ids being freed right now (a defeat and a delete can arrive together). */
const clearing = new Set();

/**
 * Frees every guardian bonded to the host token `hostTokenId` on `scene`: unhides it on the host's last square (its own
 * square, where it already is), or the nearest free one when a visible token holds that, then clears its bond record. A
 * guardian that cannot be unhidden keeps its record and the GM is told. Idempotent: a second call finds no record.
 */
export async function clearBondOfGoneHost(scene, hostTokenId) {
  const grid = scene?.grid?.size ?? 100;
  const rect = scene?.dimensions?.sceneRect;
  for (const guardian of guardiansBondedTo(scene, hostTokenId)) {
    const key = `${scene.id}:${guardian.id}`;
    if (clearing.has(key)) continue;
    clearing.add(key);
    try {
      const mine = footprint(guardian, grid);
      const occupied = otherVisibleTokenFootprints(guardian, grid);
      const inScene = (spot) => !rect || (spot.gx * grid >= rect.x && spot.gy * grid >= rect.y && (spot.gx + spot.gw) * grid <= rect.x + rect.width && (spot.gy + spot.gh) * grid <= rect.y + rect.height);
      if (occupied.some((o) => overlaps(mine, o))) {
        const spot = freeSpot({ occupied, gx: mine.gx, gy: mine.gy, gw: mine.gw, gh: mine.gh, accept: inScene });
        if (spot) await moveToken(guardian, spot.gx * grid, spot.gy * grid);
      }
      await guardian.update({ hidden: false });
      await clearFlag(guardian.actor, MODULE_ID, "bond");
    } catch (err) {
      warn(`freeing ${guardian.name ?? "a bonded guardian"} from its gone host failed`, err);
      await whisperGmContent(`<p>${esc(guardian.name ?? "A bonded guardian")} could not be freed from its host: unhide it by hand.</p>`).catch(() => {});
    } finally {
      clearing.delete(key);
    }
  }
}

/** `deleteToken`: a host's token is gone; its guardians are freed. The active GM's client only. Never throws. */
export async function handleHostTokenDeleted(tokenDoc) {
  try {
    if (!tokenDoc?.parent || !isActiveGm()) return;
    await clearBondOfGoneHost(tokenDoc.parent, tokenDoc.id);
  } catch (err) {
    warn("freeing guardians of a deleted host failed", err);
  }
}

/** `updateCombatant` with `changes.defeated === true` (the #983 hook shape): a host is defeated; its guardians are freed. */
export async function handleHostDefeated(combatant, changes) {
  try {
    if (changes?.defeated !== true || !isActiveGm()) return;
    const token = combatant?.token;
    if (!token?.parent) return;
    await clearBondOfGoneHost(token.parent, token.id);
  } catch (err) {
    warn("freeing guardians of a defeated host failed", err);
  }
}

const SHARE_LIFE_DEPS = { guardiansBondedTo };

/** Registers the hooks (one call from module.mjs, as registerMountHooks): the guardian follows its host's token and
 * is freed when its host is deleted or defeated. */
export function registerBondHooks(hooks) {
  hooks.on("updateToken", (tokenDoc, changes, options, userId) => followHost(tokenDoc, changes ?? {}, options, userId));
  hooks.on("deleteToken", (tokenDoc) => handleHostTokenDeleted(tokenDoc));
  hooks.on("updateCombatant", (combatant, changes) => handleHostDefeated(combatant, changes ?? {}));
  // #2359: the constant Share Life effect (share-life.mjs), on the stashed-HP pattern of the fated duel guard.
  hooks.on("preUpdateActor", (actor, changes, options) => stashShareLifeHp(actor, changes, options, SHARE_LIFE_DEPS));
  hooks.on("updateActor", (actor, changes, options) => handleShareLifeHpChange({ actor, changes, options, deps: SHARE_LIFE_DEPS }));
  // #2360: the host uses the guardian's higher AC and saves (guardian-defenses.mjs), and a player-placed area over it is flagged.
  registerGuardianDefenseHooks(hooks);
}

// ---- Retaliate -----------------------------------------------------------------------------------------------------

/**
 * Whether a guardian's Retaliate may answer an attack on `attackedTokenId`: its bond record names that token as the host
 * or ward, the host is live, and the record's state suits the mode: "bonded" (the Chakanaj, "Bonded with a Host") needs
 * `bonded`; "bond" (Tattoo and Thorn Guardian) accepts `bonded` or `free` (the ward). Any other mode, no record or a
 * gone host: false.
 */
export function retaliateGate(actor, scene, attackedTokenId, mode) {
  if ((mode !== "bonded" && mode !== "bond") || !actor || !attackedTokenId) return false;
  const bond = readBond(actor, scene);
  if (!bond || (mode === "bonded" && bond.state !== "bonded")) return false;
  return bondTargetToken(actor, scene)?.id === attackedTokenId;
}

const HIT = new Set(["success", "criticalSuccess"]);

/**
 * The reviewed riders of a Retaliate Strike (the def's `riders`), after the Strike: `cardNote` is added to the reaction
 * card; `onHitDamage` (`{ formula, type }`, the Thorn Guardian's additional 2d6 bleed) is rolled and applied to the
 * struck creature only when the Strike hit, doubled on a critical hit, through `deps.applyBasicSaveDamage` (the module's
 * damage funnel; a hit is "failure", a critical hit "criticalFailure", which it doubles). Returns the card notes; never
 * throws (a failed damage roll becomes a note for the GM).
 */
export async function applyRetaliateRiders(riders, { reactor, attacker, outcome }, deps = {}) {
  const notes = [];
  if (!riders) return notes;
  if (riders.cardNote) notes.push(riders.cardNote);
  const spec = riders.onHitDamage;
  if (!spec || !HIT.has(outcome)) return notes;
  const label = `${spec.formula} ${spec.type}`;
  try {
    const DamageRollClass = globalThis.CONFIG?.Dice?.rolls?.find((c) => c.name === "DamageRoll");
    if (!DamageRollClass) throw new Error("DamageRoll is unavailable");
    const roll = new DamageRollClass(`(${spec.formula})[${spec.type}]`);
    await roll.evaluate();
    try {
      await roll.toMessage?.({ flavor: `Retaliate: additional ${label} damage`, speaker: globalThis.ChatMessage?.getSpeaker?.({ actor: reactor?.actor, token: reactor?.token }) });
    } catch (err) {
      warn("posting the Retaliate bleed roll failed", err);
    }
    await deps.applyBasicSaveDamage(roll, outcome === "criticalSuccess" ? "criticalFailure" : "failure", attacker, reactor, { reactions: false }); // not-area: Retaliate bleed on the one attacker // dmg-reaction: counter a reaction's own rider
    notes.push(`Additional ${label} damage to ${nameOf(attacker)}${outcome === "criticalSuccess" ? " (doubled on a critical hit)" : ""}.`);
  } catch (err) {
    console.error(`${MODULE_ID} | #2011: Retaliate's additional ${label} damage failed:`, err?.message ?? err);
    notes.push(`Retaliate's additional ${label} damage could not be applied to ${nameOf(attacker)}: apply it by hand.`);
  }
  return notes;
}
