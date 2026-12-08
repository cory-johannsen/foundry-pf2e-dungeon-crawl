import { collectCurseRows } from "../curse-panel.mjs";
import { curseOf, removeCurse } from "../curse.mjs";

const MODULE_ID = "pf2e-dungeon-crawl";
const APP_ID = "pf2edc-curse-panel-app";
const REFRESH_MS = 100;
const { ApplicationV2, HandlebarsApplicationMixin } = foundry.applications.api;

/**
 * #1209: removes the curse behind a panel row through curse.mjs's removeCurse
 * (which also clears the token filter and granted item). GM only; a Wish-only
 * curse asks for confirmation first. Never throws; returns
 * `{ removed, reason? }` with reason one of "not gm", "not found", "declined",
 * "failed".
 */
export async function removeFromPanel(row, { findEffect, confirmWish, removeCurse: remove, announce, whisper, isGm }) {
  try {
    if (!isGm()) return { removed: false, reason: "not gm" };
    const effect = await findEffect(row?.effectUuid);
    if (!effect) return { removed: false, reason: "not found" };
    if (row.wishOnly && !(await confirmWish(row))) return { removed: false, reason: "declined" };
    const ok = await remove(effect, { reason: "removed by GM" }, { announce, whisper });
    return ok ? { removed: true } : { removed: false, reason: "failed" };
  } catch (err) {
    console.error(`${MODULE_ID} | #1209: removing a curse from the panel failed:`, err?.message ?? err);
    return { removed: false, reason: "failed" };
  }
}

/** The scene-control tool that opens the panel; GM only. */
export function cursePanelSceneTool(localize, open = () => new CursePanelApp().render(true)) {
  const guarded = () => {
    if (game.user?.isGM) open();
  };
  return {
    name: "pf2edc-curse-panel",
    title: localize("PF2EDC.SceneControl.CursePanelLabel"),
    icon: "fa-solid fa-skull-crossbones",
    visible: game.user?.isGM === true,
    button: true,
    // v14 fires button tools through onChange (onClick was the v13 name).
    onChange: guarded,
    onClick: guarded,
  };
}

/**
 * Re-renders an open panel when a curse effect or a token changes: createItem /
 * updateItem / deleteItem of a curse effect, canvasReady, createToken and
 * deleteToken, debounced. Does nothing while the window is closed.
 */
export function registerCursePanelRefresh(
  instances = foundry.applications.instances,
  hooks = globalThis.Hooks,
  { setTimer = setTimeout, clearTimer = clearTimeout } = {},
) {
  let timer = null;
  const refresh = () => {
    if (timer != null) clearTimer(timer);
    timer = setTimer(() => {
      timer = null;
      instances?.get?.(APP_ID)?.render();
    }, REFRESH_MS);
  };
  const onItem = (item) => {
    if (curseOf(item)) refresh();
  };
  for (const name of ["createItem", "updateItem", "deleteItem"]) hooks.on(name, onItem);
  for (const name of ["canvasReady", "createToken", "deleteToken"]) hooks.on(name, () => refresh());
}

/**
 * #1209: the GM's curse window -- every active curse on the scene's tokens and
 * the party with its counteract level and DC, duration and status, a Remove
 * button and a link to the actor. Reads curse effects only.
 */
export class CursePanelApp extends HandlebarsApplicationMixin(ApplicationV2) {
  static DEFAULT_OPTIONS = {
    id: APP_ID,
    tag: "section",
    window: { title: "PF2EDC.CursePanel.Title", icon: "fa-solid fa-skull-crossbones" },
    position: { width: 640, height: "auto" },
    actions: {
      removeCurse: CursePanelApp.#onRemove,
      openActor: CursePanelApp.#onOpenActor,
    },
  };

  static PARTS = {
    main: { template: `modules/${MODULE_ID}/templates/curse-panel-app.hbs` },
  };

  #error = null;

  async _prepareContext() {
    const isGm = game.user?.isGM === true;
    const rows = isGm
      ? collectCurseRows({ tokens: canvas?.scene?.tokens ?? [], partyActors: game.actors?.party?.members ?? [] })
      : [];
    return { rows, isGm, canRemove: isGm, error: this.#error };
  }

  static async #onRemove(event, target) {
    const app = this;
    const effectUuid = target?.dataset?.effectUuid;
    const row = collectCurseRows({ tokens: canvas?.scene?.tokens ?? [], partyActors: game.actors?.party?.members ?? [] }).find(
      (r) => r.effectUuid === effectUuid,
    );
    if (!row) return;
    const GM_IDS = () => ChatMessage.getWhisperRecipients("GM").map((u) => u.id);
    const result = await removeFromPanel(row, {
      isGm: () => game.user?.isGM === true,
      findEffect: (uuid) => fromUuid(uuid),
      confirmWish: (r) =>
        foundry.applications.api.DialogV2.confirm({
          window: { title: game.i18n.localize("PF2EDC.CursePanel.Title") },
          content: `<p>${game.i18n.format("PF2EDC.CursePanel.ConfirmWish", { target: foundry.utils.escapeHTML(r.target), source: foundry.utils.escapeHTML(r.source) })}</p>`,
        }),
      removeCurse,
      announce: (html) => ChatMessage.create({ content: html }),
      whisper: (html) => ChatMessage.create({ content: html, whisper: GM_IDS() }),
    });
    app.#error = result.removed || result.reason === "declined" ? null : game.i18n.format("PF2EDC.CursePanel.RemoveFailed", { target: row.target, source: row.source });
    app.render();
  }

  static async #onOpenActor(event, target) {
    const actor = await fromUuid(target?.dataset?.actorUuid);
    actor?.sheet?.render(true);
  }
}
