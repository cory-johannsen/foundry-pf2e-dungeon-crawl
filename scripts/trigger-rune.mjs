/**
 * #1611: Entangling Rune (Rune Dragon) -- a placed trapping rune that fires a
 * Reflex save when a creature other than its source enters it or ends its
 * turn in it, and holds one creature at a time.
 *
 * This file holds the pure state machine (decideTrigger, runeAdjacent and the
 * rune state shape). The rune lives in the zone flag of a Region built by
 * prose-zones.mjs; Foundry's native tokenEnter / tokenTurnEnd / tokenExit
 * events reach it through trigger-region-behavior.mjs.
 */

/** The Region behavior type that forwards native token events to the rune handler. */
export const TRIGGER_BEHAVIOR_TYPE = "pf2e-dungeon-crawl.trigger";

const finite = (n) => typeof n === "number" && Number.isFinite(n);

/** A freshly placed (armed) rune. `insideAtCreation` = token ids already in
 * the area when it was created (they trigger only by ending a turn there). */
export function armedRune({ dc, sourceTokenId, insideAtCreation = [] }) {
  return { state: "armed", holdingTokenId: null, dc, sourceTokenId, insideAtCreation: [...insideAtCreation] };
}

/** The rune after it entangles `tokenId` (pure; never mutates). */
export function holdRune(rune, tokenId) {
  return { ...rune, state: "holding", holdingTokenId: tokenId };
}

/** The rune after `tokenId` is seen leaving it: a creature that was inside at
 * creation is then an ordinary creature that enters again (pure). */
export function leaveRune(rune, tokenId) {
  if (!rune?.insideAtCreation?.includes(tokenId)) return rune;
  return { ...rune, insideAtCreation: rune.insideAtCreation.filter((id) => id !== tokenId) };
}

/**
 * Whether an event fires the rune: "trigger" or "ignore".
 * - never while holding (a single creature at a time);
 * - never for the dragon that placed it;
 * - a creature inside at creation is not triggered by entering, only by
 *   ending a turn in the area;
 * - everything else triggers on entering and on ending a turn.
 */
export function decideTrigger({ rune, event, tokenId }) {
  if (!rune || rune.state !== "armed" || !finite(rune.dc) || !rune.sourceTokenId || !tokenId) return "ignore";
  if (event !== "enter" && event !== "turnEnd") return "ignore";
  if (tokenId === rune.sourceTokenId) return "ignore";
  if (event === "enter" && rune.insideAtCreation?.includes(tokenId)) return "ignore";
  return "trigger";
}

/**
 * Whether a token is adjacent to the rune: inside it, or with its nearest
 * edge within one square (5 ft) of the circle's edge. Pure; non-finite input
 * is false.
 */
export function runeAdjacent({ tokenCenter, tokenSizePx, runeCenter, runeRadiusPx, gridSizePx } = {}) {
  if (![tokenCenter?.x, tokenCenter?.y, runeCenter?.x, runeCenter?.y, tokenSizePx, runeRadiusPx, gridSizePx].every(finite)) return false;
  const half = tokenSizePx / 2;
  const dx = Math.max(Math.abs(runeCenter.x - tokenCenter.x) - half, 0);
  const dy = Math.max(Math.abs(runeCenter.y - tokenCenter.y) - half, 0);
  return Math.hypot(dx, dy) - runeRadiusPx <= gridSizePx;
}
