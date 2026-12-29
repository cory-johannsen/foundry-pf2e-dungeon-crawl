/**
 * #4214: a hosted (GM-less) dungeon run entry whose scene no longer exists is a leftover: `findActiveHostedRun` and the Agent seat read it world-wide (a second player cannot host
 * a run; toasts on the seat are swallowed). It does NOT change any combat's reactions: `isGmLessCombat` reads only the combat's own scene's entry. At ready the active GM is told
 * once about each leftover (a whisper and a toast naming the scene id and host); nothing is deleted. Imports nothing (no combat module, #2388).
 */

/** Hosted, uncompleted entries of `runs` (`{ [sceneId]: state }`) whose scene `hasScene(sceneId)` says is gone: `[{ sceneId, hostUserId }]`. */
export function staleHostedRuns(runs, hasScene) {
  if (!runs || typeof runs !== "object" || typeof hasScene !== "function") return [];
  return Object.entries(runs)
    .filter(([sceneId, run]) => !!run?.hostUserId && !run.completed && !hasScene(sceneId))
    .map(([sceneId, run]) => ({ sceneId, hostUserId: run.hostUserId }));
}

/** The once-per-session warner; returns a function that returns true when it warned. `t(key, data)` localizes `PF2EDC.Dungeon.<key>`. */
export function createStaleRunWarner({ getRuns, hasScene, isActiveGm, post, notify, t }) {
  let done = false;
  return function warnStaleRunEntries() {
    if (done) return false;
    try {
      if (!isActiveGm()) return false;
      const stale = staleHostedRuns(getRuns(), hasScene);
      if (!stale.length) return false;
      done = true;
      const esc = (s) => globalThis.foundry?.utils?.escapeHTML?.(String(s)) ?? String(s);
      const list = stale.map((s) => `${s.sceneId} (host ${s.hostUserId})`).join(", ");
      Promise.resolve(post(`<p><em>${esc(t("StaleRunWarn", { runs: list }))}</em></p>`)).catch(() => {});
      notify(t("StaleRunToast", { count: stale.length }));
      return true;
    } catch {
      return false;
    }
  };
}

let live = null;
/** Live glue for module.mjs's ready hook. Never throws. */
export function warnStaleRunEntriesLive() {
  try {
    live ??= createStaleRunWarner({
      getRuns: () => game.settings.get("pf2e-dungeon-crawl", "dungeonRuns") ?? {},
      hasScene: (id) => !!game.scenes?.get?.(id),
      isActiveGm: () => !!game.users?.activeGM?.isSelf,
      post: (html) => ChatMessage.create({ content: html, whisper: ChatMessage.getWhisperRecipients("GM").map((u) => u.id) }),
      notify: (m) => ui.notifications?.warn?.(m),
      t: (k, d) => game.i18n.format(`PF2EDC.Dungeon.${k}`, d),
    });
    return live();
  } catch {
    return false;
  }
}
