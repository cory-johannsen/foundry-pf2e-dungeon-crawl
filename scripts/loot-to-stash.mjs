/**
 * #1067: a "Loot to Stash" button on a defeated-hostile corpse's native PF2e
 * loot sheet. The GM client moves every lootable item and coin to the party
 * stash (`moveLootToParty`, #1296) and empties the corpse; #902's cleanup
 * (corpse-cleanup.mjs, driven by the resulting deleteItem hooks) then removes
 * the emptied corpse. Non-GM players reach it through the GM relay as the
 * widened `lootToStash` dungeon action.
 */
import { moveLootToParty } from "./dungeon-combat.mjs";
import { readCorpseRecord } from "./corpses.mjs";
import { isLootEmpty } from "./corpse-cleanup.mjs";
import { LOOTABLE_ITEM_TYPES } from "./treasure.mjs";

const MODULE_ID = "pf2e-dungeon-crawl";

/** The scene token that makes `actor` a corpse: its own token, else one on the
 * viewed scene wrapping the same actor. */
function corpseToken(actor) {
  if (actor?.token) return actor.token;
  const scene = globalThis.game?.scenes?.viewed ?? globalThis.game?.canvas?.scene;
  return Array.from(scene?.tokens ?? []).find((t) => t.actor?.id === actor?.id) ?? null;
}

/** A loot actor whose token carries a non-PC corpse record (chests, #611
 * props and dead party characters do not qualify). */
export function isLootableCorpseActor(actor) {
  if (actor?.type !== "loot") return false;
  const record = readCorpseRecord(corpseToken(actor));
  return !!record && !record.pc;
}

/** Any lootable item or positive coin on the corpse. */
export function corpseHasLoot(actor) {
  return !isLootEmpty(actor);
}

const defaultPost = (payload) => globalThis.ChatMessage.create(payload);
const inFlight = new Set();

/**
 * GM side. Moves the corpse's loot to the party stash and empties the corpse.
 * Returns what moved, or null when the actor is not a lootable corpse, holds
 * nothing, has no party to pay, is already being looted, or the move failed.
 */
export async function lootCorpseToStash(
  actorUuid,
  { party = globalThis.game?.actors?.party, postChatCard = defaultPost, sceneId = null } = {},
) {
  if (!actorUuid || inFlight.has(actorUuid)) return null;
  inFlight.add(actorUuid);
  try {
    const actor = await globalThis.fromUuid(actorUuid);
    if (!isLootableCorpseActor(actor) || !corpseHasLoot(actor) || !party) return null;
    // A relayed request names the run scene it was authorized against.
    if (sceneId && corpseToken(actor)?.parent?.id !== sceneId) return null;
    // Ids to remove, read before the move: every lootable item (coins are
    // treasure items too, so deleting them zeroes the coin totals).
    const ids = Array.from(actor.items)
      .filter((i) => LOOTABLE_ITEM_TYPES.includes(i.type))
      .map((i) => i.id);
    let moved;
    try {
      moved = await moveLootToParty([{ actor }], party);
    } catch (err) {
      console.error(`${MODULE_ID} | #1067: loot to stash failed:`, err);
      globalThis.ui?.notifications?.warn(globalThis.game.i18n.localize("PF2EDC.Encounter.LootFailed"));
      return null;
    }
    if (!moved.items && !moved.coins) return null;
    try {
      if (ids.length) await actor.deleteEmbeddedDocuments("Item", ids);
    } catch (err) {
      console.error(`${MODULE_ID} | #1067: emptying the corpse after the move failed:`, err);
    }
    const data = { items: moved.items, coins: moved.coinText || "0" };
    globalThis.ui?.notifications?.info(globalThis.game.i18n.format("PF2EDC.Encounter.LootToStashDone", data));
    try {
      await postChatCard({ content: globalThis.game.i18n.format("PF2EDC.Encounter.LootToParty", data) });
    } catch (err) {
      console.error(`${MODULE_ID} | #1067: loot chat card failed:`, err);
    }
    return moved;
  } finally {
    inFlight.delete(actorUuid);
  }
}

/** Lazy so this module does not statically depend on the relay (dungeon-remote
 * imports it for the `lootToStash` action; a static import would be a cycle). */
async function relayDungeonAction(actionName, args) {
  const { requestDungeonAction } = await import("./dungeon-remote.mjs");
  return requestDungeonAction(actionName, args);
}

/** #4378: the same lazy import for the pre-click refusal notice (true = a notice was shown, do not relay). */
async function refuseDungeonAction(actionName, args) {
  const { refusalNotice } = await import("./dungeon-remote.mjs");
  return refusalNotice(actionName, args);
}

/**
 * Loot-sheet render hook (ApplicationV2 or v1 `html`): adds the button for a
 * qualifying corpse with loot. Returns whether a button was added.
 * `lootNow` / `relay` are injectable for tests.
 */
export function renderLootStashButton(
  sheet,
  html,
  { lootNow = lootCorpseToStash, relay = relayDungeonAction, refuse = refuseDungeonAction } = {},
) {
  const actor = sheet?.actor;
  if (!isLootableCorpseActor(actor) || !corpseHasLoot(actor)) return false;
  const root = html?.[0] ?? html ?? sheet?.element;
  if (!root?.querySelector || root.querySelector("[data-action='loot-to-stash']")) return false;
  const button = globalThis.document.createElement("button");
  button.type = "button";
  button.dataset.action = "loot-to-stash";
  button.textContent = globalThis.game.i18n.localize("PF2EDC.Encounter.LootToStashButton");
  button.addEventListener("click", async (event) => {
    event.preventDefault?.();
    if (button.disabled) return;
    button.disabled = true;
    try {
      if (globalThis.game.user?.isGM) await lootNow(actor.uuid);
      else {
        const token = corpseToken(actor);
        const args = { sceneId: token?.parent?.id ?? null, actorUuid: actor.uuid };
        if (!(await refuse("lootToStash", args))) await relay("lootToStash", args);
      }
    } catch (err) {
      console.error(`${MODULE_ID} | #1067: loot to stash press failed:`, err);
    }
    // The sheet re-renders when the corpse changes; re-enable if it stays open.
    button.disabled = false;
  });
  // PF2e 8.5's loot sheet is ApplicationV1; its header is `.sheet-header`.
  const host = root.querySelector(".sheet-header, .sheet-body, .window-content, form") ?? root;
  host.append(button);
  return true;
}
