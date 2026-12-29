/**
 * #2738: Attach. After a Strike that carries the `attach` effect HITS a strictly larger creature, and its user owns the reviewed Attach item
 * (npc-attach.mjs), the user is recorded as attached (attach-record.mjs): Off-Guard through a module effect (the host's too for the Bee Borer),
 * placed next to the host and moving with it, ended by the host's Escape, and, for the blood-drinkers that have drained the host, a persistent
 * bleed 1 on the host if the attacher is killed or pushed away. The attached drain abilities (Blood Drain, Drain Water, Drain Fat) read the
 * record through `attachedHostOf`. Imports no combat module that imports this one (#2388); every Foundry call is behind `deps` (default: the
 * live world), and nothing here throws: a failing step is a GM whisper and the earlier steps stand.
 *
 * Reads of the text (pf2e 8.7.2): "hits a target larger than itself" (the Giant Tick "Strikes a creature larger than itself", read as a hit);
 * "similar to Grabbing ... but moves with that creature rather than holding it in place" (the host gets no Grabbed or Restrained); "Off-Guard
 * while attached"; "killed or pushed away while attached to a creature it has drained blood from, that creature takes 1 bleed damage" (bleed is
 * persistent damage in pf2e: `1[bleed]` through applyDamage makes the persistent-damage condition); "Escaping the attach or removing it in other
 * ways doesn't cause bleed damage". A push is detected only for the module's own push (pushTokenAway); a hand-moved token is the GM's call.
 */
import { findSceneCombatantForSpeaker } from "./save-speaker-combatant.mjs";
import { attachEntryFor, getAttachTable, loadAttachTable, strikeSlugOf } from "./npc-attach.mjs";
import { attachOf, attachersOf, clearAttach, readAttaches, clearAttachesInvolving, combatantById, isLarger, markDrained, setAttach } from "./attach-record.mjs";
import { conditionItemUuid } from "./condition-uuid.mjs";
import { executeEscapeMist } from "./area-move.mjs";
import { footprint, overlaps } from "./placement.mjs";
import { findPath, blockedEdgesFromWalls, wallBlocksMovement } from "./pathfinding.mjs";
import { grabEscapeDc, whisperGmContent } from "./combat-primitives.mjs";
import { blockEscape } from "./escape-block.mjs"; // #2968
import { rollUnarmedEscape } from "./unarmed-escape.mjs"; // #2968
import { combatantForToken } from "./troop-combatants.mjs"; // #3495
import { placeToken } from "./scripted-move.mjs"; // #3820

const MODULE_ID = "pf2e-dungeon-crawl";
export const ATTACH_OFF_GUARD_FLAG = "attachOffGuard";
const HITS = new Set(["success", "criticalSuccess"]);
const TAG = `${MODULE_ID} | #2738:`;

const esc = (s) => String(s ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);
const nameOf = (c) => c?.name ?? c?.actor?.name ?? "The creature";
const itemsOf = (actor) => (actor?.items && typeof actor.items[Symbol.iterator] === "function" ? Array.from(actor.items) : []);
const isActiveGm = () => globalThis.game?.users?.activeGM?.isSelf ?? globalThis.game?.user?.isGM;

/** The effect source that makes `who` Off-Guard while the attach lasts (the `untilHealedEffect` GrantItem pattern; ends with the record). */
export function attachOffGuardEffect({ attackerId, who, attackerName }) {
  return {
    name: `Effect: Off-Guard (attached${attackerName ? `: ${attackerName}` : ""})`,
    type: "effect",
    img: "icons/svg/downgrade.svg",
    system: {
      slug: "effect-attached-off-guard",
      description: { value: `<p>${who === "host" ? "Off-Guard while a creature is attached to it" : "Off-Guard while attached to a creature"}.</p>` },
      duration: { value: -1, unit: "unlimited", sustained: false, expiry: null },
      rules: [{ key: "GrantItem", uuid: conditionItemUuid("off-guard"), inMemoryOnly: true }],
    },
    flags: { [MODULE_ID]: { [ATTACH_OFF_GUARD_FLAG]: { attackerId, who } } },
  };
}

function effectsOf(actor) {
  const typed = actor?.itemTypes?.effect;
  return Array.isArray(typed) ? typed : itemsOf(actor).filter((i) => i?.type === "effect");
}

/** The attach Off-Guard effects of `attackerId` on `actor` (both the attacker's own and the host's). */
export function attachEffectsOn(actor, attackerId) {
  return effectsOf(actor).filter((e) => e?.flags?.[MODULE_ID]?.[ATTACH_OFF_GUARD_FLAG]?.attackerId === attackerId);
}

/** Pixel position of a footprint's top-left. */
const pixel = (cell, grid) => ({ x: cell.gx * grid, y: cell.gy * grid });

/**
 * The free square next to `host` (a footprint `{gx, gy, gw, gh}`) for an attacher of footprint size `size`, nearest `from` (its old square),
 * or null. A spot must be inside `bounds`, clear of every footprint in `occupied` (the host's included), and touch the host by a legal step
 * (`isBlocked(a, b)` is the module's wall predicate on `{gx, gy}`). Pure.
 */
export function findAttachSpot({ host, from, size = { gw: 1, gh: 1 }, occupied = [], bounds = null, isBlocked = () => false }) {
  const { gw, gh } = size;
  const cells = (f) => {
    const out = [];
    for (let gx = f.gx; gx < f.gx + f.gw; gx += 1) for (let gy = f.gy; gy < f.gy + f.gh; gy += 1) out.push({ gx, gy });
    return out;
  };
  const hostCells = cells(host);
  const spots = [];
  for (let gx = host.gx - gw; gx <= host.gx + host.gw; gx += 1) {
    for (let gy = host.gy - gh; gy <= host.gy + host.gh; gy += 1) {
      const spot = { gx, gy, gw, gh };
      if (overlaps(spot, host) || occupied.some((o) => overlaps(spot, o))) continue;
      if (bounds && (gx < bounds.gx0 || gy < bounds.gy0 || gx + gw - 1 > bounds.gx1 || gy + gh - 1 > bounds.gy1)) continue;
      const touches = cells(spot).some((c) => hostCells.some((h) => {
        if (Math.max(Math.abs(c.gx - h.gx), Math.abs(c.gy - h.gy)) !== 1) return false;
        const path = findPath(h, c, isBlocked, bounds, 50);
        return !!path && path.length === 2;
      }));
      if (touches) spots.push({ ...spot, d: Math.max(Math.abs(gx - from.gx), Math.abs(gy - from.gy)) });
    }
  }
  spots.sort((a, b) => a.d - b.d || a.gy - b.gy || a.gx - b.gx);
  return spots[0] ? { gx: spots[0].gx, gy: spots[0].gy, gw, gh } : null;
}

/** The live dependencies, over the real world; a test passes its own for any of them. */
export function liveAttachDeps(combat, overrides = {}) {
  return {
    table: undefined,
    createEffect: (actor, source) => actor.createEmbeddedDocuments("Item", [source]),
    deleteEffects: (actor, ids) => actor.deleteEmbeddedDocuments("Item", ids),
    applyBleed: async (host) => {
      const DamageRoll = globalThis.CONFIG?.Dice?.rolls?.find((c) => c.name === "DamageRoll");
      const roll = await new DamageRoll("1[bleed]").evaluate();
      await host.actor.applyDamage({ damage: roll, token: host.token, outcome: "success" }); // dmg-reaction: counter a rider of the attach Strike
      return true;
    },
    whisper: whisperGmContent,
    findSpot: (host, attacker, position) => liveAttachSpot(combat, host, attacker, position),
    moveToken: (attacker, spot) => placeToken(attacker.token, { x: pixel(spot, combat.scene?.grid?.size ?? 100).x, y: pixel(spot, combat.scene?.grid?.size ?? 100).y }),
    rollSkill: async (c, slug, dc, modifiers = []) => {
      if (slug === "unarmed") return rollUnarmedEscape(c, dc, modifiers); // #2968 (#3161: with the MAP)
      await c.actor?.skills?.[slug]?.roll?.({ dc: { value: dc }, createMessage: true, skipDialog: true, ...(modifiers.length ? { modifiers } : {}) });
      return globalThis.game?.messages?.contents?.at?.(-1)?.flags?.pf2e?.context?.outcome ?? null;
    },
    ...overrides,
  };
}

/** The spot next to `host`'s token for `attacker`, read from the scene (tokens, walls, bounds), or null. */
function liveAttachSpot(combat, host, attacker, hostPosition = null) {
  const scene = combat?.scene;
  const grid = scene?.grid?.size ?? 100;
  const hostToken = host.token;
  const hostFp = footprint({ x: hostPosition?.x ?? hostToken?.x, y: hostPosition?.y ?? hostToken?.y, width: hostToken?.width, height: hostToken?.height }, grid);
  const tokens = Array.from(scene?.tokens ?? []);
  const occupied = tokens.filter((t) => t.id !== attacker.token?.id && t.id !== hostToken?.id).map((t) => footprint(t, grid));
  occupied.push(hostFp);
  const walls = (scene?.walls?.contents ?? []).filter(wallBlocksMovement).map((w) => ({ x1: w.c[0], y1: w.c[1], x2: w.c[2], y2: w.c[3] }));
  const bounds = scene?.width && scene?.height ? { gx0: 0, gy0: 0, gx1: Math.ceil(scene.width / grid) - 1, gy1: Math.ceil(scene.height / grid) - 1 } : null;
  const from = footprint(attacker.token ?? {}, grid);
  return findAttachSpot({ host: hostFp, from, size: { gw: from.gw, gh: from.gh }, occupied, bounds, isBlocked: blockedEdgesFromWalls(walls, grid) });
}

async function say(deps, html) {
  try {
    await deps.whisper(html);
  } catch (err) {
    console.error(`${TAG} the GM note failed:`, err?.message ?? err);
  }
}

/** The reviewed Attach entry `combatant` owns for `strike`, or null. */
function ownAttachEntry(combatant, strike, table) {
  const slug = strikeSlugOf(strike);
  if (!slug) return null;
  for (const item of itemsOf(combatant?.actor)) {
    const entry = attachEntryFor(item, table);
    if (entry && entry.strike === slug) return entry;
  }
  return null;
}

/** Removes the attach Off-Guard effects of `attackerId` from both creatures; a failure is a note. */
async function removeEffects(combat, entry, deps, notes) {
  for (const id of [entry.attackerId, entry.hostId]) {
    const actor = combatantById(combat, id)?.actor;
    if (!actor) continue;
    try {
      const ids = attachEffectsOn(actor, entry.attackerId).map((e) => e.id).filter(Boolean);
      if (ids.length) await deps.deleteEffects(actor, ids);
    } catch (err) {
      notes.push(`The Off-Guard effect could not be removed from ${nameOf(combatantById(combat, id))} (${err?.message ?? err}); delete it by hand.`);
    }
  }
}

/**
 * Ends the attacher's attach (`cause`: `killed`, `pushed`, `escaped` or `removed`), removing the record and its Off-Guard effects. A drained
 * attacher that was `killed` or `pushed` away (`bleedOnEnd` entries only) leaves its host with persistent bleed 1; every other cause none.
 * Returns `{ ended, bled }`. Never throws.
 */
export async function endAttach(combat, attackerId, cause, deps = liveAttachDeps(combat)) {
  const none = { ended: false, bled: false };
  try {
    const entry = await clearAttach(combat, attackerId);
    if (!entry) return none;
    const notes = [];
    const attacker = combatantById(combat, entry.attackerId);
    const host = combatantById(combat, entry.hostId);
    const who = nameOf(attacker);
    const hostName = nameOf(host);
    await removeEffects(combat, entry, deps, notes);
    let bled = false;
    let bleedLine = "";
    if ((cause === "killed" || cause === "pushed") && entry.drained === true && entry.bleedOnEnd === true && host?.actor && !host.isDefeated) {
      try {
        bled = (await deps.applyBleed(host)) !== false;
        bleedLine = bled ? ` ${hostName} takes 1 persistent bleed damage (it had been drained by ${who}).` : "";
      } catch (err) {
        notes.push(`${hostName}'s bleed could not be applied (${err?.message ?? err}); apply 1 persistent bleed damage by hand.`);
      }
    }
    const why = { killed: "was killed", pushed: "was pushed away", escaped: "was escaped", removed: "ended" }[cause] ?? "ended";
    await say(deps, `<p><strong>${esc(who)}'s attach to ${esc(hostName)} ${why}.</strong> The attach Off-Guard is gone.${esc(bleedLine)}</p>${notes.map((n) => `<p>${esc(n)}</p>`).join("")}`);
    return { ended: true, bled };
  } catch (err) {
    console.error(`${TAG} ending an attach failed:`, err?.message ?? err);
    return none;
  }
}

/**
 * The post-hit rider (called beside resolveDrainBloodRider at both Strike seams). Returns null when it does not apply (a miss, no `attach`
 * effect, no reviewed Attach item for this Strike), else `{ attached, note? }`: false with a note when the target is not larger.
 * An attacher already attached elsewhere is released first (no bleed). Never throws.
 */
export async function resolveAttachRider(combat, combatant, target, strike, outcome, deps = liveAttachDeps(combat)) {
  try {
    if (!HITS.has(outcome)) return null;
    const effects = strike?.item?.system?.attackEffects?.value;
    if (!effects || typeof effects[Symbol.iterator] !== "function" || !Array.from(effects).includes("attach")) return null;
    const table = deps.table ?? (await loadAttachTable().then((t) => (t.length ? t : getAttachTable())));
    const entry = ownAttachEntry(combatant, strike, table);
    if (!entry) return null;
    const who = nameOf(combatant);
    const hostName = nameOf(target);
    if (!target?.actor || target.id === combatant.id || target.isDefeated) return null;
    if (!isLarger(combatant.actor, target.actor)) {
      await say(deps, `<p><strong>${esc(who)}'s Attach:</strong> ${esc(hostName)} is not larger than ${esc(who)}, so it does not attach.</p>`);
      return { attached: false, note: "not larger" };
    }
    if (attachOf(combat, combatant.id)) await endAttach(combat, combatant.id, "removed", { ...deps, whisper: async () => {} });
    await setAttach(combat, combatant, target, { limb: entry.strike, escapeDc: entry.escapeDc, bleedOnEnd: entry.bleedOnEnd, offGuard: entry.offGuard });
    const notes = [];
    const targets = [[combatant, "attacker"], ...(entry.offGuard === "both" ? [[target, "host"]] : [])];
    for (const [c, role] of targets) {
      try {
        await deps.createEffect(c.actor, attachOffGuardEffect({ attackerId: combatant.id, who: role, attackerName: who }));
      } catch (err) {
        notes.push(`Off-Guard could not be applied to ${nameOf(c)} (${err?.message ?? err}); add it by hand while the attach lasts.`);
      }
    }
    const offGuard = entry.offGuard === "both" ? `${who} and ${hostName} are Off-Guard` : `${who} is Off-Guard`;
    const escape = entry.escapeDc ? `Escape DC ${entry.escapeDc}` : "Escape as for a grab";
    await say(deps, `<p><strong>${esc(who)} attaches to ${esc(hostName)}</strong> (Attach): ${esc(offGuard)} while attached; it moves with ${esc(hostName)}, who is not held (${esc(escape)}).${entry.bleedOnEnd ? ` If ${esc(who)} has drained ${esc(hostName)} and is killed or pushed away, ${esc(hostName)} takes 1 persistent bleed damage.` : ""}</p>${notes.map((n) => `<p>${esc(n)}</p>`).join("")}`);
    return { attached: true };
  } catch (err) {
    console.error(`${TAG} the Attach rider failed:`, err?.message ?? err);
    return null;
  }
}

/** The defeat path (after clearGrabsInvolving): an attacher killed bleeds a drained host; a defeated host just releases its attachers. */
export async function endAttachesOnDefeat(combat, defeated, deps = liveAttachDeps(combat)) {
  try {
    if (!combat || !defeated) return;
    if (attachOf(combat, defeated.id)) await endAttach(combat, defeated.id, "killed", deps);
    for (const e of attachersOf(combat, defeated.id)) await endAttach(combat, e.attackerId, "removed", deps);
  } catch (err) {
    console.error(`${TAG} ending the attaches of a defeated creature failed:`, err?.message ?? err);
  }
}

/** pushTokenAway of an attacher: it was pushed away while attached. */
export async function attachOnPushed(combat, target, deps = liveAttachDeps(combat)) {
  if (!combat || !target?.id || !attachOf(combat, target.id)) return;
  await endAttach(combat, target.id, "pushed", deps);
}

/** A drained blood marker: the executor's landed drain through the attached ability sets the record's `drained`. */
export async function afterAttachedDrain(combat, combatant, entry, result) {
  try {
    if (entry?.requires === "attachedTo" && result?.tone === "success") await markDrained(combat, combatant.id);
  } catch (err) {
    console.error(`${TAG} marking the drain failed:`, err?.message ?? err);
  }
  return result;
}

/**
 * The host's token moved: each attacher on it is placed on a free square next to the host's new position (teleport, no animation race).
 * With none free the record stands and the GM gets a note. Never throws.
 */
export async function followHost(combat, hostCombatant, position, deps = liveAttachDeps(combat)) {
  try {
    for (const entry of attachersOf(combat, hostCombatant.id)) {
      const attacker = combatantById(combat, entry.attackerId);
      if (!attacker?.token || attacker.isDefeated) continue;
      const spot = deps.findSpot(hostCombatant, attacker, position);
      if (!spot) {
        await say(deps, `<p><strong>${esc(nameOf(attacker))}</strong> stays attached to ${esc(nameOf(hostCombatant))} but there is no free square next to it; place it by hand.</p>`);
        continue;
      }
      await deps.moveToken(attacker, spot);
    }
  } catch (err) {
    console.error(`${TAG} moving an attacher with its host failed:`, err?.message ?? err);
  }
}

/** The Escape candidate(s) of an AI host with attachers (1 action each); a player character gets none, the GM adjudicates. */
export function escapeAttachCandidates(combatant, { combat }) {
  if (!combatant?.actor || combatant.actor.type === "character" || combatant.actor.hasPlayerOwner) return [];
  return attachersOf(combat, combatant.id).flatMap((e) => {
    const attacker = combatantById(combat, e.attackerId);
    if (!attacker || attacker.isDefeated) return [];
    // grabEscapeDc reads the record's own `escapeDc` first (Number(null) is 0): an attach with none passes an empty record, so it is the Athletics DC.
    const dc = e.escapeDc ?? grabEscapeDc(attacker, {});
    if (!Number.isFinite(dc)) return [];
    return [{ type: "escapeAttach", slug: `escape-attach-${e.attackerId}`, name: `Escape ${nameOf(attacker)}`, cost: 1, dc, attackerId: e.attackerId, summary: `Escape the attached ${nameOf(attacker)} (Athletics or Acrobatics vs DC ${dc})` }];
  });
}

/** An AI host's Escape from `candidate.attackerId`: the better of Athletics and Acrobatics against the DC; a success ends the attach, no bleed. */
export async function executeAttachEscape(combat, combatant, candidate, deps = liveAttachDeps(combat), { mapIncrement = 0 } = {}) {
  const entry = attachOf(combat, candidate?.attackerId);
  if (!entry || entry.hostId !== combatant?.id) return { performed: false };
  const attacker = combatantById(combat, entry.attackerId);
  const dc = entry.escapeDc ?? grabEscapeDc(attacker, {});
  return executeEscapeMist(
    combatant,
    { markerOf: () => ({ escapeDC: dc }), rollSkill: deps.rollSkill, free: () => endAttach(combat, entry.attackerId, "escaped", deps), blockEscape: (c) => blockEscape(combat, c.id) /* #2968 */ },
    { subject: `${nameOf(attacker)}'s attach`, mapIncrement }, // #3161: Escape has the attack trait
  );
}

const escapeCardsHandled = new Set();

/** A player host's Escape card (a skill check with the `action:escape` option) that succeeded ends the oldest attach on it. Never throws. */
export async function handleAttachEscape(message, deps = null) {
  try {
    if (!isActiveGm()) return;
    const context = message?.flags?.pf2e?.context;
    if (context?.type !== "skill-check") return;
    if (!Array.from(context.options ?? []).includes("action:escape") && context.action !== "escape") return;
    if (context.outcome !== "success" && context.outcome !== "criticalSuccess") return;
    const found = findSceneCombatantForSpeaker(message, () => true); // #3154: an unlinked host's card has no speaker.token
    const combat = found?.combat;
    const roller = found?.combatant;
    if (!roller || roller.isDefeated) return;
    const records = attachersOf(combat, roller.id).sort((a, b) => (a.round ?? 0) - (b.round ?? 0));
    if (!records.length) return;
    if (message.id) {
      if (escapeCardsHandled.has(message.id)) return;
      escapeCardsHandled.add(message.id);
      if (escapeCardsHandled.size > 200) escapeCardsHandled.delete(escapeCardsHandled.values().next().value);
    }
    await endAttach(combat, records[0].attackerId, "escaped", deps ?? liveAttachDeps(combat));
  } catch (err) {
    console.error(`${TAG} reading an Escape card failed:`, err?.message ?? err);
  }
}

/** Combat end, or a creature leaving the combat: every attach of this combat (or of this creature) goes, no bleed. */
export async function endAllAttaches(combat, deps = liveAttachDeps(combat)) {
  try {
    // The combat document is being deleted: its flag is not written, only the Off-Guard effects on the actors are removed.
    for (const e of Object.values(readAttaches(combat))) await removeEffects(combat, e, deps, []);
  } catch (err) {
    console.error(`${TAG} ending the attaches of a combat failed:`, err?.message ?? err);
  }
}

export async function endAttachesOfLeaver(combat, combatantId, deps = liveAttachDeps(combat)) {
  try {
    const removed = await clearAttachesInvolving(combat, combatantId);
    for (const e of removed) {
      // The record is already gone; clean the effects (the leaver's actor may be too: a failure is only a note).
      const notes = [];
      await removeEffects(combat, e, deps, notes);
    }
  } catch (err) {
    console.error(`${TAG} cleaning up after a leaver failed:`, err?.message ?? err);
  }
}

/** Registers the hooks (GM client only); called once from module.mjs through safeRegister. No socket. */
export function registerAttachHooks(Hooks, { isActiveGM = isActiveGm } = {}) {
  const moduleCombatOf = (tokenDoc) => Array.from(globalThis.game?.combats?.contents ?? []).find((c) => c.scene?.id === tokenDoc?.parent?.id && Array.from(c.combatants ?? []).some((x) => x === combatantForToken(c, tokenDoc)));
  Hooks.on("updateToken", (tokenDoc, changes) => {
    if (!isActiveGM() || (changes?.x === undefined && changes?.y === undefined)) return;
    const combat = moduleCombatOf(tokenDoc);
    const host = combat ? combatantForToken(combat, tokenDoc) : null; // #3495
    if (!host || !attachersOf(combat, host.id).length) return;
    const position = { x: changes.x ?? tokenDoc.x, y: changes.y ?? tokenDoc.y };
    void followHost(combat, host, position);
  });
  Hooks.on("createChatMessage", (message) => { void handleAttachEscape(message); });
  Hooks.on("updateCombatant", (combatant, changes) => {
    if (!isActiveGM() || changes?.defeated !== true) return;
    const combat = combatant.parent ?? combatant.combat;
    // Only a defeated HOST is released here; a defeated attacher goes through the defeat path (the bleed rule needs the "killed" cause).
    for (const e of combat ? attachersOf(combat, combatant.id) : []) void endAttach(combat, e.attackerId, "removed");
  });
  Hooks.on("deleteCombatant", (combatant) => {
    if (!isActiveGM()) return;
    const combat = combatant.parent ?? combatant.combat;
    if (combat) void endAttachesOfLeaver(combat, combatant.id);
  });
  Hooks.on("deleteCombat", (combat) => {
    if (!isActiveGM()) return;
    void endAllAttaches(combat);
  });
}

export { liveAttachSpot };
