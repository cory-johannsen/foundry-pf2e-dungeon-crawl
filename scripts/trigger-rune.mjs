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

// ---------------------------------------------------------------------------
// The executor half: placement, the trigger save, hold, removal
//
// Everything that touches Foundry or dungeon-combat.mjs's save/degree
// machinery is injected through `deps`, so this file imports nothing (the
// dependency runs dungeon-combat.mjs -> trigger-rune.mjs, never back).
// ---------------------------------------------------------------------------

const MODULE_ID = "pf2e-dungeon-crawl";

/** The token flag holding the held-by-rune record: `{ zoneRegionId, escapeDC, sourceId }`. */
export const RUNE_MARKER = "runeHold";

/**
 * Places the rune: a persistent, trigger-behavior Region burst at
 * `candidate.center` (pixels). A Region that cannot be created leaves the
 * action unspent and tells the GM. The creatures already inside are recorded
 * (they trigger only by ending a turn there). Returns { performed, results,
 * gmNote } (the npcAbility result shape the turn card reads).
 *
 * `deps`: findItem(combatant, itemId), parse(item), createZone(item, zone,
 * { center, rune }) -> { regionId } (throws), insideTokens(center, radiusFeet)
 * -> token ids, spendUse(item), postCard(item, { regionId }), whisper(html).
 */
export async function executeEntanglingRune(combat, combatant, candidate, deps) {
  const item = deps.findItem(combatant, candidate?.itemId);
  const descriptor = item ? deps.parse(item) : null;
  if (descriptor?.family !== "areaMove" || descriptor.areaMove?.kind !== "entanglingRune") return { performed: false };
  const center = candidate.center;
  if (!finite(center?.x) || !finite(center?.y)) return { performed: false };
  if (descriptor.frequency && !(descriptor.frequency.value > 0)) return { performed: false };
  const { zone } = descriptor.areaMove;

  const sourceTokenId = combatant.token?.id ?? combatant.tokenId ?? null;
  const rune = {
    ...armedRune({ dc: descriptor.dc, sourceTokenId, insideAtCreation: deps.insideTokens(center, zone.distanceFeet) ?? [] }),
    itemId: item.id,
    sourceCombatantId: combatant.id ?? null,
    sourceActorId: combatant.actor?.id ?? null,
  };
  let regionId;
  try {
    ({ regionId } = await deps.createZone(item, zone, { center, rune }));
  } catch (err) {
    console.error(`${MODULE_ID} | #1611: ${item.name} zone failed:`, err?.message ?? err);
    await deps.whisper(`<p>${item.name}: the rune's Region could not be created, so the action was not spent; resolve it by hand.</p>`);
    return { performed: false };
  }

  await deps.spendUse(item);
  try {
    await deps.postCard(item, { regionId });
  } catch (err) {
    console.error(`${MODULE_ID} | #1611: posting ${item.name} failed:`, err?.message ?? err);
  }
  const inside = rune.insideAtCreation.length;
  return {
    performed: true,
    results: [],
    gmNote: `${descriptor.save} DC ${descriptor.dc}; rune for ${zone.durationSeconds} s${inside ? `; ${inside} creature${inside === 1 ? "" : "s"} already inside (triggered only by ending a turn there)` : ""}`,
  };
}

/** Runes with a save currently rolling, by Region id (a second event is ignored). */
const inFlight = new Set();

/**
 * The handler for the trigger Region behavior's events (active GM client
 * only). `exit` of a creature that was inside at creation makes it an
 * ordinary creature; `enter` / `turnEnd` of an eligible creature (decideTrigger)
 * rolls its save at the rune's DC: a success removes the rune; a failure
 * Immobilizes it for 60 s, marks the hold and sets the rune to holding. Never
 * throws.
 *
 * `deps`: isActiveGM(), runeOf(region), writeRune(region, rune),
 * resolve({ region, rune, tokenDocument }) -> { combat, source, target, item,
 * descriptor } | null, rollSave(source, target, item, descriptor) -> degree
 * key | null, applyDegree(combat, source, item, target, degree, { dc }) -> text,
 * markTarget(target, marker), removeZone(region), whisper(html).
 */
export async function onRuneEvent({ event, region, tokenDocument }, deps) {
  try {
    if (!deps.isActiveGM()) return;
    const rune = deps.runeOf(region);
    if (!rune || !tokenDocument?.id) return;
    if (event === "exit") {
      const left = leaveRune(rune, tokenDocument.id);
      if (left !== rune) await deps.writeRune(region, left);
      return;
    }
    if (decideTrigger({ rune, event, tokenId: tokenDocument.id }) !== "trigger") return;
    if (inFlight.has(region.id)) return;
    inFlight.add(region.id);
    try {
      await resolveTrigger({ region, rune, tokenDocument }, deps);
    } finally {
      inFlight.delete(region.id);
    }
  } catch (err) {
    console.error(`${MODULE_ID} | #1611: the rune event failed:`, err?.message ?? err);
  }
}

async function resolveTrigger({ region, rune, tokenDocument }, deps) {
  const context = deps.resolve({ region, rune, tokenDocument });
  if (!context) {
    console.warn(`${MODULE_ID} | #1611: the rune could not resolve ${tokenDocument.id} to a combatant; skipped.`);
    return;
  }
  const { combat, source, target, item, descriptor } = context;
  const outcome = await deps.rollSave(source, target, item, descriptor);
  if (!outcome) {
    await deps.whisper(`<p>${item.name}: no save result for ${target?.name ?? tokenDocument.id}; the rune stays armed -- resolve it by hand.</p>`);
    return;
  }
  const degree = descriptor.degrees[outcome];
  if (!degree || degree.none) {
    await deps.removeZone(region); // a success against the rune: it vanishes
    return;
  }
  const applied = await deps.applyDegree(combat, source, item, target, degree, { dc: descriptor.dc });
  // Only a clean Immobilized is bound to the rune (a negated or already
  // present one must not be removed by the rune's endings).
  if (String(applied).split(", ").includes("immobilized")) {
    await deps.markTarget(target, { zoneRegionId: region.id, escapeDC: rune.dc, sourceId: source?.id ?? null });
    await deps.writeRune(region, holdRune(rune, tokenDocument.id));
  } else {
    await deps.whisper(`<p>${item.name}: ${target?.name ?? tokenDocument.id} was not held (${applied}); the rune stays armed.</p>`);
  }
}

/** Frees every token of `scene` marked as held by the rune `regionId` (the
 * rune was removed or expired). Returns how many were freed. `deps`:
 * markerOf(token), free(token, marker). */
export async function freeRuneHeld(scene, regionId, deps) {
  let n = 0;
  for (const token of Array.from(scene?.tokens?.contents ?? scene?.tokens ?? [])) {
    const marker = deps.markerOf(token);
    if (marker?.zoneRegionId !== regionId) continue;
    try {
      await deps.free(token, marker);
      n++;
    } catch (err) {
      console.error(`${MODULE_ID} | #1611: freeing ${token?.name ?? token?.id} from the rune failed:`, err?.message ?? err);
    }
  }
  return n;
}

/** Removes the rune: frees what it holds, then deletes its Region. `deps`:
 * markerOf, free, removeZone(regionId). */
export async function removeRune(scene, regionId, deps) {
  await freeRuneHeld(scene, regionId, deps);
  return deps.removeZone(regionId);
}

/**
 * "Remove rune (Interact)": an adjacent creature (runeAdjacent) removes the
 * rune and frees what it holds; the GM may remove it from anywhere (the
 * adjudication fallback). The user spends the Interact action by hand. `deps`:
 * regionOf(scene, regionId), geometry(region) -> { center, radiusPx },
 * gridSizePx, removeRune(regionId). Returns { ok, text }.
 */
export async function interactRemoveRune({ scene, regionId, token, isGM }, deps) {
  const region = deps.regionOf(scene, regionId);
  if (!region) return { ok: false, text: "The rune is already gone." };
  if (!isGM) {
    if (!token) return { ok: false, text: "Select your token first." };
    const { center, radiusPx } = deps.geometry(region);
    const adjacent = runeAdjacent({ tokenCenter: token.center, tokenSizePx: token.sizePx, runeCenter: center, runeRadiusPx: radiusPx, gridSizePx: deps.gridSizePx });
    if (!adjacent) return { ok: false, text: "Your token is not adjacent to the rune." };
  }
  await deps.removeRune(regionId);
  return { ok: true, text: "The rune is removed." };
}

/**
 * The GM-side handler of a player's relayed "remove rune" click
 * (`{ type: "rune-remove-request", sceneId, regionId, tokenId }` from
 * `senderId`): only the active GM client acts, and only with a token the
 * sender owns (or when the sender is a GM). `deps`: isActiveGM(),
 * sceneOf(sceneId), tokenOf(scene, tokenId) -> { center, sizePx } | null,
 * ownsToken(userId, scene, tokenId), isGMUser(userId), reply(userId, text),
 * plus interactRemoveRune's deps.
 */
export async function handleRuneRemoveRequest(msg, senderId, deps) {
  try {
    if (msg?.type !== "rune-remove-request" || !deps.isActiveGM()) return;
    const scene = deps.sceneOf(msg.sceneId);
    if (!scene) return;
    const isGM = deps.isGMUser(senderId) === true;
    const owned = !!msg.tokenId && deps.ownsToken(senderId, scene, msg.tokenId);
    const token = owned ? deps.tokenOf(scene, msg.tokenId) : null;
    const result = await interactRemoveRune({ scene, regionId: msg.regionId, token, isGM }, deps);
    if (!result.ok) deps.reply?.(senderId, result.text);
  } catch (err) {
    console.error(`${MODULE_ID} | #1611: a rune removal request failed:`, err?.message ?? err);
  }
}

const esc = (v) => String(v ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);

/** The rune's chat card: the Remove (Interact) button and how to Escape. */
export function runeCardHtml(name, { regionId, dc }) {
  return (
    `<p><strong>${esc(name)}</strong>: a trapping rune holds one creature at a time for 1 minute.</p>` +
    `<p>A creature adjacent to the rune can use an Interact action to remove it: spend that action yourself, then press the button (it checks that your selected token is adjacent). ` +
    `A held creature Escapes (DC ${esc(dc)}); on a success the GM presses the button to remove the rune.</p>` +
    `<button type="button" data-rune-remove="${esc(regionId)}">Remove rune (Interact)</button>`
  );
}

/** The chat-message flag the card carries (read by bindRuneCard). */
export const runeCardFlags = (regionId, sceneId) => ({ [MODULE_ID]: { runeCard: { regionId, sceneId } } });

/** renderChatMessageHTML: binds the card's button on every client.
 * `deps.request({ sceneId, regionId })` does the click's work (the GM client
 * acts directly; a player's client relays it to the GM). */
export function bindRuneCard(message, html, deps) {
  const card = message?.flags?.[MODULE_ID]?.runeCard;
  if (!card) return;
  const root = html?.querySelector ? html : html?.[0];
  const button = root?.querySelector?.("[data-rune-remove]");
  if (!button) return;
  button.addEventListener("click", async (event) => {
    event.preventDefault();
    try {
      await deps.request({ sceneId: card.sceneId, regionId: card.regionId });
    } catch (err) {
      console.error(`${MODULE_ID} | #1611: the rune card button failed:`, err?.message ?? err);
    }
  });
}
