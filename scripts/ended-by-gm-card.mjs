/**
 * #2382: the GM's whispered Interact card for a PLAYER victim of an ended-by effect. The module cannot observe a player taking an Interact action,
 * so when an effect carrying an Interact count lands on a player-controlled creature it posts a card to the GM with a button "Interact done
 * (n of N)": each click counts one Interact (npc-ended-by-execute.mjs `countInteract`), rolls the follow-up save at the stated bonus on the last one
 * and ends the effect. The button never counts past the needed number, and only the GM's client binds it (the card is whispered to the GM).
 *
 * Wired like the curse card (curse.mjs `bindCurseCard`): module.mjs's renderChatMessageHTML hook binds the buttons; the effect is found again by
 * uuid at click time, so a card for an effect that has since ended just says so.
 */
import { endedByOf } from "./npc-ended-by.mjs";
import { countInteract } from "./npc-ended-by-execute.mjs";

const MODULE_ID = "pf2e-dungeon-crawl";
const esc = (v) => globalThis.foundry?.utils?.escapeHTML?.(String(v)) ?? String(v).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);

/** The card's HTML: the effect, who is held, and the button with the running count. */
export function buildInteractCard({ name, victimName, done, needed, uuid }) {
  return (
    `<p><strong>${esc(victimName)}</strong> is held by ${esc(name)}. It ends after ${esc(needed)} Interact action${needed === 1 ? "" : "s"} (${esc(done)} so far). ` +
    `Click when ${needed === 1 ? "they take it" : "they, or a creature adjacent to them, take one"}.</p>` +
    `<button type="button" data-ended-by-interact="${esc(uuid)}">Interact done (${esc(done + 1)} of ${esc(needed)})</button>`
  );
}

/** Posts the whispered card for `effect` on `target`. Never throws; false when the effect has no Interact count. */
export async function postInteractCard(effect, target) {
  try {
    const record = endedByOf(effect);
    if (!record?.interact) return false;
    const victimName = target?.name ?? target?.actor?.name ?? "The creature";
    await globalThis.ChatMessage.create({
      content: buildInteractCard({ name: record.sourceAbility, victimName, done: record.interact.done ?? 0, needed: record.interact.needed, uuid: effect.uuid ?? effect.id }),
      whisper: (globalThis.ChatMessage.getWhisperRecipients?.("GM") ?? []).map((u) => u.id),
      flags: { [MODULE_ID]: { endedByCard: { effectUuid: effect.uuid ?? effect.id, actorUuid: target?.actor?.uuid ?? null } } },
    });
    return true;
  } catch (err) {
    console.error(`${MODULE_ID} | #2382: posting the Interact card failed:`, err?.message ?? err);
    return false;
  }
}

/**
 * One click of the card's button: counts an Interact on the effect. `deps`: `isGm()`, `fromUuid(uuid) -> effect | null`,
 * `combatFor(actor) -> { combat, holder } | null` (the creature's combat and combatant), `core` (the collaborators `countInteract` rolls its
 * follow-up save through), `post(text)` (a public line), `notify(text)`. A click from a client that is not the GM does nothing. Returns the
 * line it posted, or null.
 */
export async function onInteractButton(message, deps) {
  try {
    if (deps.isGm?.() !== true) return null;
    const card = message?.flags?.[MODULE_ID]?.endedByCard;
    if (!card) return null;
    const effect = await deps.fromUuid(card.effectUuid);
    if (!effect || !endedByOf(effect)) {
      deps.notify?.("That effect has already ended.");
      return null;
    }
    const actor = effect.parent ?? effect.actor;
    const found = deps.combatFor?.(actor);
    if (!found?.holder) {
      deps.notify?.("The held creature is not in a combat.");
      return null;
    }
    const text = await countInteract(found.combat, found.holder, effect, deps.core);
    if (text === null) {
      deps.notify?.("That effect has no Interact left to count.");
      return null;
    }
    await deps.post?.(`<p>${esc(text)}</p>`);
    // the card shows the running count; once the effect is gone it says so and drops the button
    const after = await deps.fromUuid(card.effectUuid);
    const record = after ? endedByOf(after) : null;
    const victimName = found.holder.name ?? actor?.name ?? "The creature";
    const content = record?.interact
      ? buildInteractCard({ name: record.sourceAbility, victimName, done: record.interact.done ?? 0, needed: record.interact.needed, uuid: card.effectUuid })
      : `<p><strong>${esc(victimName)}</strong>: ${esc(endedByOf(effect)?.sourceAbility ?? "the effect")} has ended.</p>`;
    await message.update?.({ content });
    return text;
  } catch (err) {
    console.error(`${MODULE_ID} | #2382: the Interact button failed:`, err?.message ?? err);
    return null;
  }
}

/** renderChatMessageHTML: binds the card's button (GM client only). `deps` as `onInteractButton`'s. */
export function bindInteractCard(message, html, deps) {
  const card = message?.flags?.[MODULE_ID]?.endedByCard;
  if (!card) return;
  const root = html?.querySelector ? html : html?.[0];
  if (!root?.querySelector) return;
  const button = root.querySelector("[data-ended-by-interact]");
  if (!button) return;
  if (deps.isGm?.() !== true) {
    button.remove?.();
    return;
  }
  button.addEventListener("click", async (event) => {
    event.preventDefault();
    await onInteractButton(message, deps); // the message update re-renders the card with the new count
  });
}
