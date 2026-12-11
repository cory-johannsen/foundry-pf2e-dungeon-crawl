/**
 * #1858: the Warshard Warrior's warshard weapon -- the pure half.
 *
 * A weapon is "the warshard weapon" through the module flag
 * `flags.pf2e-dungeon-crawl.warshardWeapon` on the weapon item:
 *  - `true`: a GM choice (the Token HUD action). Never overwritten by a default.
 *  - `"default"`: the marker for a computed default. It is not authoritative:
 *    the default is recomputed from the sheet each time (a weapon swap never
 *    leaves a stale default), so only `true` counts by itself.
 * An AI-controlled character with the Warshard Warrior Dedication and no
 * GM-chosen weapon defaults to its primary wielded weapon at expert
 * proficiency or better.
 */
import { wieldedWeapons } from "./firearm-state.mjs";

export const MODULE_ID = "pf2e-dungeon-crawl";
export const WARSHARD_FLAG = "warshardWeapon";
export const WARSHARD_DEDICATION_SLUG = "warshard-warrior-dedication";
export const WARSHARD_DEFAULT = "default";

const flagOf = (item) => item?.getFlag?.(MODULE_ID, WARSHARD_FLAG) ?? item?.flags?.[MODULE_ID]?.[WARSHARD_FLAG];

const EXPERT = 2;

/**
 * The actor's proficiency rank with `weapon`, by pf2e's own formula (getWeaponProficiencyRank):
 * the highest of the category, weapon-group and base-item attack proficiencies. Not mirrored: the
 * `definition` regex proficiencies and CONFIG.PF2E.equivalentWeapons. With no actor proficiency data
 * (a bare fake / unowned item) it falls back to a numeric `weapon.proficiencyRank`.
 */
export function rankOf(weapon, actor = null) {
  const attacks = (weapon?.actor ?? actor)?.system?.proficiencies?.attacks;
  if (!attacks) return Number(weapon?.proficiencyRank ?? 0) || 0;
  const s = weapon?.system ?? {};
  const ranks = [s.category, s.group && `weapon-group-${s.group}`, s.baseItem && `weapon-base-${s.baseItem}`]
    .filter(Boolean)
    .map((k) => Number(attacks[k]?.rank ?? 0) || 0);
  return Math.max(0, ...ranks);
}

const actorWeaponItems = (actor) => Array.from(actor?.itemTypes?.weapon ?? actor?.items ?? []).filter((i) => i?.type === "weapon");
const hasDedication = (actor) => (actor?.itemTypes?.feat ?? []).some((f) => f?.slug === WARSHARD_DEDICATION_SLUG);

/** The actor's computed default warshard weapon: its first wielded weapon at expert or better, or null
 * (no Dedication, a GM-chosen weapon exists, or nothing qualifies). */
export function defaultWarshardWeapon(actor) {
  if (!hasDedication(actor)) return null;
  const weapons = actorWeaponItems(actor);
  if (weapons.some((w) => flagOf(w) === true)) return null;
  return wieldedWeapons(actor).find((w) => rankOf(w, actor) >= EXPERT) ?? null;
}

/** Whether `item` is the actor's warshard weapon: a GM choice, or (for an AI-controlled actor) the default. */
export function isWarshardWeapon(item, { actor, isAi = false } = {}) {
  if (!item) return false;
  if (flagOf(item) === true) return true;
  return !!isAi && defaultWarshardWeapon(actor) === item;
}

// --- glue half: the GM's Token HUD choice -------------------------------------------------------

const HUD_ACTION = "pf2edc-set-warshard-weapon";
const HUD_SELECTOR = `button[data-action="${HUD_ACTION}"]`;

/** Make `weapon` the actor's warshard weapon (flag `true`) and clear the flag, a stale "default"
 * included, from every other weapon. A failure restores the previous flags, logs, and never throws. */
export async function setWarshardWeapon(actor, weapon) {
  const weapons = actorWeaponItems(actor);
  const previous = new Map(weapons.map((w) => [w, flagOf(w)]));
  try {
    await weapon.setFlag(MODULE_ID, WARSHARD_FLAG, true);
    for (const w of weapons) if (w !== weapon && flagOf(w) !== undefined) await w.unsetFlag(MODULE_ID, WARSHARD_FLAG);
  } catch (err) {
    console.error(`${MODULE_ID} | #1858: setting the warshard weapon failed:`, err?.message ?? err);
    for (const [w, was] of previous) {
      try {
        if (flagOf(w) === was) continue;
        if (was === undefined) await w.unsetFlag(MODULE_ID, WARSHARD_FLAG);
        else await w.setFlag(MODULE_ID, WARSHARD_FLAG, was);
      } catch (restoreErr) {
        console.error(`${MODULE_ID} | #1858: restoring a warshard flag failed:`, restoreErr?.message ?? restoreErr);
      }
    }
  }
}

/** Weapons the actor may choose: expert proficiency or better. */
export const warshardCandidates = (actor) => actorWeaponItems(actor).filter((w) => rankOf(w, actor) >= EXPERT);

async function chooseAndSetWarshardWeapon(actor) {
  const loc = (k) => game.i18n.localize(k);
  const candidates = warshardCandidates(actor);
  const picked = await foundry.applications.api.DialogV2.wait({
    window: { title: loc("PF2EDC.Warshard.DialogTitle") },
    content: `<p>${loc("PF2EDC.Warshard.DialogPrompt")}</p>`,
    buttons: candidates.map((w) => ({ action: w.id, label: w.name, callback: () => w.id })),
    rejectClose: false,
  });
  const weapon = candidates.find((w) => w.id === picked);
  if (!weapon) return;
  await setWarshardWeapon(actor, weapon);
  await ChatMessage.create({
    content: `<p>${game.i18n.format("PF2EDC.Warshard.ChatNote", { name: actor.name, weapon: weapon.name })}</p>`,
    whisper: ChatMessage.getWhisperRecipients("GM").map((u) => u.id),
  });
}

/** `renderTokenHUD` handler: the GM-only "Set warshard weapon" button, for a Warshard Warrior
 * Dedication holder with an expert weapon. `overrides.run` is a test seam. */
export function handleWarshardHud(app, element, overrides = {}) {
  try {
    const root = typeof element?.querySelector === "function" ? element : element?.[0];
    if (!root) return;
    root.querySelector(HUD_SELECTOR)?.remove();
    const actor = app?.object?.document?.actor ?? null;
    if (!actor || !game.user?.isGM || !hasDedication(actor) || warshardCandidates(actor).length === 0) return;
    const label = game.i18n.localize("PF2EDC.Warshard.HudButton");
    const button = document.createElement("button");
    button.type = "button";
    button.className = "control-icon";
    button.dataset.action = HUD_ACTION;
    button.setAttribute("title", label);
    button.setAttribute("aria-label", label);
    button.innerHTML = '<i class="fa-solid fa-gem"></i>';
    const run = overrides.run ?? (() => chooseAndSetWarshardWeapon(actor));
    button.addEventListener("click", (event) => {
      event.preventDefault();
      void Promise.resolve(run()).catch((err) => console.error(`${MODULE_ID} | #1858: warshard dialog failed:`, err?.message ?? err));
    });
    (root.querySelector(".col.right") ?? root).append(button);
  } catch (err) {
    console.error(`${MODULE_ID} | #1858: warshard HUD button failed:`, err?.message ?? err);
  }
}
