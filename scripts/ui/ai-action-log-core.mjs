import {
  advanceRoundState,
  buildAiLogView,
  logCombatantLabel,
  parseRoundKey,
  roundCounts,
} from "./ai-action-log-view.mjs";

export const MODULE_ID = "pf2e-dungeon-crawl";

/** #950: whether `el` (the scrollable row list) is at its bottom within
 * `tolerance` px -- decides whether a re-render should auto-scroll, so a
 * user who scrolled up to read an earlier row is never yanked down. */
export function isScrolledToBottom(el, tolerance = 20) {
  if (!el) return true;
  return el.scrollHeight - el.scrollTop - el.clientHeight <= tolerance;
}

/** #950: the combat whose log is shown -- the viewed combat, when it is one
 * of this module's managed combats (same test as dungeon-combat.mjs's
 * isModuleCombat; only those ever get an agentLog). */
export function aiLogCombat(combat) {
  if (!combat?.getFlag) return null;
  const managed =
    combat.getFlag(MODULE_ID, "dungeonSlot") != null || combat.getFlag(MODULE_ID, "encounterId") != null;
  return managed ? combat : null;
}

/** #950: selects the acting token and pans to it. A silent no-op (false)
 * for a missing id, a token not on the viewed scene (deleted, or another
 * scene), or one the current user cannot see. */
export function panToLogToken(tokenId, cv = globalThis.canvas) {
  try {
    if (!tokenId) return false;
    const token = cv?.tokens?.get?.(tokenId);
    if (!token || !token.visible) return false;
    token.control?.({ releaseOthers: true });
    const center = token.center;
    if (center) cv.animatePan?.({ x: center.x, y: center.y });
    return true;
  } catch (err) {
    console.error(`${MODULE_ID} | #950: panning to the token failed:`, err?.message);
    return false;
  }
}

/** #950: `{[combatantId]: {name, img}}` for the combat's combatants, names
 * as this viewer may see them. A combatant removed mid-combat falls through
 * to buildAiLogView's own "Unknown". */
export function combatantInfo(combat, isGM) {
  const hideNames = game.pf2e?.settings?.tokens?.nameVisibility === true;
  const out = {};
  for (const c of combat?.combatants ?? []) {
    out[c.id] = {
      name: logCombatantLabel(c, { isGM, hideNames }) ?? "Unknown",
      img: c.img ?? c.token?.texture?.src ?? c.actor?.img ?? null,
    };
  }
  return out;
}

/** #1004: the template context for the log view. `state` is
 * `{combatId, combatantId, round, roundState}`; returns `{context, state}`
 * with the next state. Filters belong to the combat they were chosen in. */
export function buildAiLogContext({ combat, state, isGM, info }) {
  if (!combat) {
    return {
      context: { hasCombat: false, canPan: true, rows: [], groups: [], combatants: [], rounds: [], roundOptions: [] },
      state,
    };
  }
  let { combatId, combatantId, round, roundState } = state;
  if (combatId !== combat.id) {
    if (combatId !== null) {
      combatantId = null;
      round = null;
      roundState = null;
    }
    combatId = combat.id;
  }
  const log = combat.getFlag(MODULE_ID, "agentLog");
  roundState = advanceRoundState(roundState, roundCounts(log, isGM));
  const view = buildAiLogView(log, info, {
    combatantId,
    round,
    isGM,
    expandedRounds: roundState.expanded,
    unreadByRound: roundState.unread,
  });
  return {
    context: { hasCombat: true, canPan: true, isGM, ...view },
    state: { combatId, combatantId, round, roundState },
  };
}

function onToggleRound(event, target) {
  if (this.toggleRound(target?.dataset?.round)) this.render();
}

function onSelectRow(event, target) {
  // #952: opening/closing a row's Details disclosure isn't a row select.
  if (event?.target?.closest?.(".pf2edc-ai-details")) return;
  panToLogToken(target?.dataset?.tokenId);
}

/** #1004: the log view shared by the AiActionLogApp window and the sidebar
 * tab. `Base` must already be Handlebars-capable. */
export function AiActionLogViewMixin(Base) {
  return class AiActionLogView extends Base {
    static DEFAULT_OPTIONS = {
      actions: { selectRow: onSelectRow, toggleRound: onToggleRound },
    };

    static PARTS = {
      main: { template: `modules/${MODULE_ID}/templates/ai-action-log.hbs` },
    };

    #state = { combatId: null, combatantId: null, round: null, roundState: null };
    #wasAtBottom = true;

    /** #1003: flips a round group's expansion (key from `data-round`) and
     * clears its unread badge. False for an unknown/unparseable round. */
    toggleRound(key) {
      const round = parseRoundKey(key);
      const rs = this.#state.roundState;
      if (round === undefined || !rs?.seen.has(round)) return false;
      const expanded = new Set(rs.expanded);
      if (expanded.has(round)) expanded.delete(round);
      else expanded.add(round);
      const unread = new Map(rs.unread);
      unread.delete(round);
      this.#state = { ...this.#state, roundState: { ...rs, expanded, unread } };
      return true;
    }

    /** Sets the filters: `undefined` keeps one, null/"" clears it. Doesn't
     * render; callers render once afterwards. */
    setFilters({ combatantId, round } = {}) {
      const next = { ...this.#state };
      if (combatantId !== undefined) next.combatantId = combatantId || null;
      if (round !== undefined) next.round = round === "" || round === null ? null : Number(round);
      this.#state = next;
    }

    get filters() {
      return { combatantId: this.#state.combatantId, round: this.#state.round };
    }

    async _prepareContext() {
      const combat = aiLogCombat(game.combat);
      const isGM = game.user?.isGM === true;
      const { context, state } = buildAiLogContext({
        combat,
        state: this.#state,
        isGM,
        info: combat ? combatantInfo(combat, isGM) : {},
      });
      this.#state = state;
      return context;
    }

    /** #1013: a subclass showing a static snapshot (History) returns false. */
    _shouldAutoScroll() {
      return true;
    }

    async _preRender(context, options) {
      await super._preRender?.(context, options);
      const list = this.element?.querySelector?.(".pf2edc-ai-action-log-groups");
      this.#wasAtBottom = list ? isScrolledToBottom(list) : true;
    }

    async _onRender(context, options) {
      await super._onRender?.(context, options);
      const root = this.element;
      const list = root?.querySelector?.(".pf2edc-ai-action-log-groups");
      if (list && this.#wasAtBottom && this._shouldAutoScroll()) list.scrollTop = list.scrollHeight;
      root?.querySelector?.('select[data-pf2edc-filter="combatant"]')?.addEventListener("change", (event) => {
        this.setFilters({ combatantId: event.currentTarget.value });
        this.render();
      });
      root?.querySelector?.('select[data-pf2edc-filter="round"]')?.addEventListener("change", (event) => {
        this.setFilters({ round: event.currentTarget.value });
        this.render();
      });
    }
  };
}
