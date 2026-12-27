import { pairOf, pairUnited, unpair } from "./united-companions.mjs";

// #3985: the GM's control for the united companion (We Are One): a token HUD button that pairs the HUD's token with ANOTHER selected token (else a
// targeted one) and, on an already paired token, dissolves the pair. The auto-pair only acts when exactly one minion fits; the text makes the
// companion a choice, so this is how the GM chooses. Leaf (#2388): never touches dungeon-combat.mjs. Same shape as hazard-part-hud.mjs:
// `renderTokenHUD(app, element)` with `app.object.document` the token document and `element` an HTMLElement (or jQuery as `element[0]`).
const MODULE_ID = "pf2e-dungeon-crawl";
export const UNITED_HUD_ACTION = "pf2edc-united-companion";
const SELECTOR = `[data-action="${UNITED_HUD_ACTION}"]`;
const KEY = "PF2EDC.UnitedCompanion";
const t = (key) => game.i18n.localize(`${KEY}.${key}`);
const tf = (key, data) => game.i18n.format(`${KEY}.${key}`, data);
const listOf = (c) => Array.from(c?.contents ?? c ?? []);

/** The partner token document of `token`'s recorded pair, or null. */
export function partnerTokenOf(token) {
  const pair = pairOf(token?.actor);
  if (!pair) return null;
  return listOf(token.parent?.tokens).find((x) => (pair.tokenId ? x.id === pair.tokenId : x.actor?.id === pair.actorId)) ?? null;
}

/** The token document to pair with: another controlled token, else a targeted one (never the HUD's own token). */
export function pickPartnerToken(token, { controlled = globalThis.canvas?.tokens?.controlled, targets = globalThis.game?.user?.targets } = {}) {
  const docs = (list) => listOf(list).map((x) => x?.document ?? x).filter((d) => d && d.id !== token.id && d.actor);
  return docs(controlled)[0] ?? docs(targets)[0] ?? null;
}

/** Pairs or unpairs. Returns "paired" | "unpaired" | "none" (no partner to pair with) | "error". Never throws. */
export async function toggleUnitedCompanion(token, deps = {}) {
  try {
    if (pairOf(token.actor)) {
      await unpair(token.actor, partnerTokenOf(token)?.actor ?? null);
      return "unpaired";
    }
    const partner = pickPartnerToken(token, deps);
    if (!partner) {
      globalThis.ui?.notifications?.warn?.(t("NoPartner"));
      return "none";
    }
    if (!(await pairUnited(token, partner, deps))) return "error";
    globalThis.ui?.notifications?.info?.(tf("Paired", { a: token.name ?? token.id, b: partner.name ?? partner.id }));
    return "paired";
  } catch (err) {
    console.error(`${MODULE_ID} | #3985: the united-companion control failed:`, err?.message ?? err);
    return "error";
  }
}

/** `renderTokenHUD` handler: the GM-only button on a token that has an actor (any earlier button of ours is removed first). `overrides.run` is a test seam. Never throws. */
export function handleUnitedCompanionHud(app, element, overrides = {}) {
  try {
    const root = typeof element?.querySelector === "function" ? element : element?.[0];
    if (!root) return;
    root.querySelector(SELECTOR)?.remove();
    if (!game.user?.isGM) return;
    const token = app?.object?.document;
    if (!token?.actor) return;
    const paired = !!pairOf(token.actor);
    const title = paired ? t("Unpair") : t("Pair");
    const button = document.createElement("button");
    button.type = "button";
    button.className = `control-icon${paired ? " active" : ""}`;
    button.dataset.action = UNITED_HUD_ACTION;
    button.setAttribute("title", title);
    button.setAttribute("aria-label", title);
    button.innerHTML = '<i class="fa-solid fa-paw"></i>';
    const run = overrides.run ?? (() => toggleUnitedCompanion(token, overrides.deps));
    button.addEventListener("click", (event) => {
      event.preventDefault();
      void run();
    });
    (root.querySelector(".col.right") ?? root).append(button);
  } catch (err) {
    console.error(`${MODULE_ID} | #3985: united-companion HUD button failed:`, err?.message ?? err);
  }
}
