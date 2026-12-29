/**
 * #4140: door-bound traps fire from their rules trigger instead of a party token stepping on their mouth cell. A trap placed on a door (#4138) carries `trapDoorWallId`, the id of
 * the door wall it sits on, and its table entry (data/trap-placement.json) a `trigger`: `open` (the door goes CLOSED/LOCKED to OPEN: Electric Latch Rune, Hallucination Powder Trap),
 * `outsideOpen` (the same, with the opener on the side of the wall away from the trap's room: Pharaoh's Ward), `pickLock` (a Pick a Lock check beside the locked door: Poisoned Lock) or
 * `walk` (the mouth-cell walk-over, unchanged: Hammer Of Forbiddance). `handleDoorTrapUpdate` is the `updateWall` call-through, `handleDoorTrapChat` the `createChatMessage` one; both run
 * on the active GM client only, never throw, and fire through `fireTrapOnce` (trap-combat.mjs: once only, under the walk-over trigger's in-flight lock).
 *
 * Who counts: the trigger creature is the party token that opened the door, the acting user's own token nearest the door within two squares (a GM owns every token, so a GM open needs a PARTY
 * token near). A GM open with no party token near fires nothing; a non-party opener fires nothing and whispers the GM to resolve it by hand. A Pick a Lock card counts for a party speaker within
 * 5 ft of the door.
 *
 * NAMED LIMITS: breaking the powder tube (Hallucination Powder Trap's second trigger) and grasping the latch "with a tool" versus by hand are not told apart; Pharaoh's Ward does not reset when
 * the door shuts (once only); the Pick a Lock trap fires when the check's card is created, not before the roll (the outcome is already known then; the trap fires either way); the module's
 * own room-resolution unlock (LOCKED to CLOSED) is never a trigger. Imports no combat module (#2388).
 */
import { triggerOf } from "./trap-placement.mjs";
import { fireTrapOnce, isPartyActor, whisperGMChat } from "./trap-combat.mjs";

const MODULE_ID = "pf2e-dungeon-crawl";
const TAG = `${MODULE_ID} | #4140:`;
const OPEN_STATE = 1; // CONST.WALL_DOOR_STATES.OPEN, read from CONST when it exists
const OPENER_RANGE_SQUARES = 2;
const PICK_LOCK_RANGE_SQUARES = 1; // 5 ft from the door: an adjacent cell (token centre to the wall)
const PICK_A_LOCK = "action:pick-a-lock";

const isGM = (deps) => (deps.isGM ?? (() => globalThis.game?.users?.activeGM?.isSelf ?? globalThis.game?.user?.isGM))();
const openState = () => globalThis.CONST?.WALL_DOOR_STATES?.OPEN ?? OPEN_STATE;
const lockedState = () => globalThis.CONST?.WALL_DOOR_STATES?.LOCKED ?? 2;
const listOf = (c) => Array.from(c?.contents ?? c ?? []);
const centreOf = (t, size) => ({ x: (t.x ?? 0) + ((t.width ?? 1) * size) / 2, y: (t.y ?? 0) + ((t.height ?? 1) * size) / 2 });

/** Distance in squares from `p` to the wall segment `c = [x1, y1, x2, y2]` (pixels). */
function squaresToWall(p, c, size) {
  const [x1, y1, x2, y2] = c;
  const dx = x2 - x1;
  const dy = y2 - y1;
  const len2 = dx * dx + dy * dy;
  const t = len2 ? Math.max(0, Math.min(1, ((p.x - x1) * dx + (p.y - y1) * dy) / len2)) : 0;
  return Math.hypot(p.x - (x1 + t * dx), p.y - (y1 + t * dy)) / size;
}

const sideOfWall = (p, c) => Math.sign((c[2] - c[0]) * (p.y - c[1]) - (c[3] - c[1]) * (p.x - c[0]));

/** `"inside"` (the trap's own side of the door wall), `"outside"` (the other side) or null (the opener's centre is on the wall line, or either position is unreadable). */
export function openerSide(wall, token, hazardToken) {
  try {
    const size = wall?.parent?.grid?.size ?? token?.parent?.grid?.size ?? 100;
    const mine = sideOfWall(centreOf(token, size), Array.from(wall.c));
    const trap = sideOfWall(centreOf(hazardToken, size), Array.from(wall.c));
    if (!mine || !trap) return null;
    return mine === trap ? "inside" : "outside";
  } catch {
    return null;
  }
}

/**
 * The creature that opened the door: `{ token, party }` with the acting user's own token nearest the wall within two squares (a party token wins over any other); `{ token: null }` when none.
 * A GM user owns every token, so for a GM only a party token counts (a monster beside the door is not the opener).
 */
export function openerTokenFor(scene, wall, user, deps = {}) {
  const isParty = deps.isPartyActor ?? isPartyActor;
  const size = scene?.grid?.size ?? 100;
  const owns = (t) => !!user && (user.isGM || t.actor?.testUserPermission?.(user, "OWNER") === true);
  const near = listOf(scene?.tokens)
    .filter((t) => t.actor && t.actor.type !== "hazard" && !t.getFlag?.(MODULE_ID, "trapHazard") && owns(t))
    .map((t) => ({ t, d: squaresToWall(centreOf(t, size), Array.from(wall.c), size) }))
    .filter(({ d }) => d <= OPENER_RANGE_SQUARES)
    .sort((a, b) => a.d - b.d);
  const party = near.find(({ t }) => isParty(t.actor));
  if (party) return { token: party.t, party: true };
  if (user?.isGM || !near.length) return { token: null, party: false };
  return { token: near[0].t, party: false };
}

/** The scene's untriggered trap hazard tokens linked to `wall` whose table trigger is one of `triggers`. */
function trapsOnWall(scene, wall, triggers) {
  return listOf(scene?.tokens).filter((t) => {
    if (!t.getFlag?.(MODULE_ID, "trapHazard") || t.getFlag(MODULE_ID, "trapDoorWallId") !== wall.id) return false;
    const actor = t.actor;
    return !!actor && !actor.getFlag?.(MODULE_ID, "trapTriggered") && triggers.includes(triggerOf(actor));
  });
}

const moverOf = (token) => ({ actor: token.actor, token, name: token.name ?? token.actor?.name });

/**
 * `updateWall` call-through: a door going to OPEN fires the `open` traps linked to it and, when the opener is outside, the `outsideOpen` ones. `previousDs` is the door state before the
 * update when this client saw it (module.mjs's preUpdateWall map), undefined on a client that did not start the update; an update from OPEN is never an opening.
 */
export async function handleDoorTrapUpdate(wall, changes, previousDs, userId, deps = {}) {
  try {
    if (!isGM(deps) || changes?.ds !== openState() || previousDs === openState()) return;
    const scene = wall?.parent;
    const traps = trapsOnWall(scene, wall, ["open", "outsideOpen"]);
    if (!traps.length) return;
    const user = globalThis.game?.users?.get?.(userId) ?? null;
    const opener = openerTokenFor(scene, wall, user, deps);
    if (!opener.token) return;
    if (!opener.party) {
      const whisper = deps.whisperGM ?? whisperGMChat;
      await whisper("PF2EDC.Dungeon.Trap.DoorByHandGM", { name: opener.token.name ?? opener.token.actor?.name, trap: traps.map((t) => t.actor.name).join(", ") });
      return;
    }
    for (const hazardToken of traps) {
      if (triggerOf(hazardToken.actor) === "outsideOpen" && openerSide(wall, opener.token, hazardToken) === "inside") continue;
      await fireTrapOnce({ hazardToken, hazardActor: hazardToken.actor, scene, mover: moverOf(opener.token), deps });
    }
  } catch (err) {
    console.error(`${TAG} a door opening could not fire its trap:`, err?.message ?? err);
  }
}

/**
 * `createChatMessage` call-through: a Pick a Lock skill-check card from a party actor within 5 ft of a locked door fires the `pickLock` trap linked to that door.
 */
export async function handleDoorTrapChat(message, deps = {}) {
  try {
    if (!isGM(deps)) return;
    const context = message?.flags?.pf2e?.context;
    if (context?.type !== "skill-check" || !Array.from(context.options ?? []).includes(PICK_A_LOCK)) return;
    const speaker = message.speaker ?? {};
    const scene = deps.sceneFor?.(message) ?? globalThis.game?.scenes?.get?.(speaker.scene) ?? globalThis.canvas?.scene ?? null;
    if (!scene?.tokens) return;
    const token = speaker.token ? scene.tokens.get?.(speaker.token) : listOf(scene.tokens).find((t) => t.actor?.id === speaker.actor);
    if (!token?.actor || !(deps.isPartyActor ?? isPartyActor)(token.actor)) return;
    const size = scene.grid?.size ?? 100;
    const walls = listOf(scene.walls).filter((w) => w.ds === lockedState() && squaresToWall(centreOf(token, size), Array.from(w.c), size) <= PICK_LOCK_RANGE_SQUARES);
    for (const wall of walls) {
      for (const hazardToken of trapsOnWall(scene, wall, ["pickLock"])) {
        await fireTrapOnce({ hazardToken, hazardActor: hazardToken.actor, scene, mover: moverOf(token), deps });
      }
    }
  } catch (err) {
    console.error(`${TAG} a Pick a Lock card could not fire its trap:`, err?.message ?? err);
  }
}
