/**
 * #3757: the Lava Flume Tube's GM card gains a button that fills its `channels` actor flag (#3678's hint named the console line; this is the click). The GM
 * selects exactly four tokens OR four drawings on the canvas, one at each lava channel; the click writes their centres in reading order (top to bottom, then
 * left to right; the module never uses the order, only the four points) with ONE `setFlag` on the hazard token's own actor (an unlinked hazard has a
 * per-token synthetic actor, so the card carries the scene and token ids). A full valid set asks first; a fresh write carries no `disabled` markers, so a
 * re-pick starts clean (a replace, never an unsetFlag: a v14 unsetFlag is a ForcedDeletion in update diffs, #3082). The hazard's own turn is not run by
 * the click. Leaf (#2388): imports `hazard-flag-hints.mjs` (the card's problem registry, `channelsState`) and `combat-primitives.mjs` (`whisperGmContent`),
 * never dungeon-combat.mjs. Every entry point swallows its own errors.
 *
 * Live shapes (Foundry v14; confirmed by the #3757 probe, see the PR): `canvas.tokens.controlled` placeables with `.document.{x,y,width,height}` (x/y the
 * top-left in scene pixels, width/height in grid squares); `canvas.drawings.controlled` placeables with `.document.{x,y}` and `.document.shape.{width,height}`
 * in pixels. The ONE place those shapes are read is `centreOf`. The probe read tokens and RECTANGLE drawings only (selection driven by script; a real marquee
 * selection is unverified); ellipses are read the same way from `shape.width/height` (UNVERIFIED-LIVE), polygons and freehand drawings are refused.
 */
import { channelsState, MIN_CHANNELS } from "./hazard-flag-hints.mjs";
import { whisperGmContent } from "./combat-primitives.mjs";

const MODULE_ID = "pf2e-dungeon-crawl";
const CARD_FLAG = "channelsCard";
export const CHANNELS_BUTTON_ATTR = "data-pf2edc-channels";
const KEY = "PF2EDC.Hazard.Channels";

const esc = (v) => globalThis.foundry?.utils?.escapeHTML?.(String(v)) ?? String(v).replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const isGM = (deps) => (deps.isGM ?? (() => globalThis.game?.users?.activeGM?.isSelf ?? globalThis.game?.user?.isGM))();
const flagOf = (doc, key) => doc?.getFlag?.(MODULE_ID, key) ?? doc?.flags?.[MODULE_ID]?.[key];
/** Localised text, falling back to the English words when the key is not loaded (a test, a missing translation). `{name}` placeholders are filled either way. */
function text(key, fallback, data = {}) {
  let out = fallback;
  try {
    const loc = globalThis.game?.i18n?.format?.(`${KEY}.${key}`, data);
    if (typeof loc === "string" && loc !== `${KEY}.${key}`) return loc;
  } catch { /* fall back */ }
  for (const [k, v] of Object.entries(data)) out = out.replaceAll(`{${k}}`, String(v));
  return out;
}

/** The centre, in scene pixels, of a controlled token or drawing placeable, or null when its geometry is unreadable. A token: `x + width * grid / 2` (width in
 * squares); a drawing: `x + shape.width / 2` (pixels; a rotation turns it about this centre). */
export function centreOf(placeable, gridSize) {
  const d = placeable?.document;
  if (!d) return null;
  const num = (v) => (typeof v === "number" && Number.isFinite(v) ? v : null);
  const x = num(d.x), y = num(d.y);
  if (x === null || y === null) return null;
  if (d.shape && typeof d.shape === "object") {
    if (Array.isArray(d.shape.points) && d.shape.points.length) return null; // a polygon or freehand: its box says nothing about where the channel is (refused, see pickChannels)
    const w = num(d.shape.width), h = num(d.shape.height);
    return w === null || h === null ? null : { x: Math.round(x + w / 2), y: Math.round(y + h / 2) };
  }
  const w = num(d.width), h = num(d.height), g = num(gridSize);
  return w === null || h === null || g === null ? null : { x: Math.round(x + (w * g) / 2), y: Math.round(y + (h * g) / 2) };
}

/**
 * `{ points }` (four `{ x, y }` in reading order) from `selection = { tokens, drawings }`, or `{ problem: "mixed" }` (both kinds selected) or
 * `{ problem: "count", n }` (not exactly four usable sources) or `{ problem: "shape", n }` (n polygon or freehand drawings: only rectangles, read live, and ellipses are read). The hazard's own token is ignored. Never throws.
 */
export function pickChannels(selection, { hazardTokenId, gridSize } = {}) {
  try {
    const tokens = Array.from(selection?.tokens ?? []).filter((t) => (t?.document?.id ?? t?.id) !== hazardTokenId);
    const drawings = Array.from(selection?.drawings ?? []);
    if (tokens.length && drawings.length) return { problem: "mixed" };
    const shaped = drawings.filter((p) => Array.isArray(p?.document?.shape?.points) && p.document.shape.points.length);
    if (shaped.length) return { problem: "shape", n: shaped.length };
    const points = [...tokens, ...drawings].map((p) => centreOf(p, gridSize)).filter(Boolean);
    if (points.length !== MIN_CHANNELS) return { problem: "count", n: points.length };
    return { points: points.sort((a, b) => a.y - b.y || a.x - b.x) };
  } catch {
    return { problem: "count", n: 0 };
  }
}

/** The card's button: "Set the channels ..." or, with a full valid set already, "Replace the channels (4 valid now)". Never throws. */
export function channelsButtonHtml(actor) {
  let valid = 0;
  try { valid = channelsState(actor).valid; } catch { /* the plain label */ }
  const label = valid >= MIN_CHANNELS
    ? text("Replace", "Replace the channels ({valid} valid now)", { valid })
    : text("Set", "Set the channels from the selected tokens or drawings");
  return `<p><button type="button" ${CHANNELS_BUTTON_ATTR}>${esc(label)}</button></p>`;
}

/** The message flags that bind a card to its hazard token (the click finds the actor through the scene). */
export function channelsCardFlags({ sceneId, hazardTokenId } = {}) {
  return { [MODULE_ID]: { [CARD_FLAG]: { sceneId: sceneId ?? null, hazardTokenId: hazardTokenId ?? null } } };
}

const liveSelection = () => ({ tokens: globalThis.canvas?.tokens?.controlled ?? [], drawings: globalThis.canvas?.drawings?.controlled ?? [] });

async function defaultConfirm() {
  const result = await globalThis.foundry.applications.api.DialogV2.confirm({
    window: { title: text("ConfirmTitle", "Replace the channels?") },
    content: `<p>${esc(text("ConfirmBody", "This hazard already has four valid channels. Replace them with the selected four? Any disabled markers are reset."))}</p>`,
  });
  return result === true;
}

/**
 * The click: picks the four points from the GM's selection, asks before replacing a full valid set, writes the flag, whispers the outcome. `card` =
 * `{ sceneId, hazardTokenId }`; `deps = { getScene?, selection?, gridSize?, whisper?, confirm? }`. Returns `{ set, replaced }`. Never throws.
 */
export async function applyChannels(card, deps = {}) {
  const whisper = deps.whisper ?? whisperGmContent;
  const say = async (body) => { try { await whisper(`<p>${body}</p>`); } catch (err) { console.warn(`${MODULE_ID} | #3757: whisper failed:`, err?.message ?? err); } };
  try {
    const scene = (deps.getScene ?? ((id) => globalThis.game?.scenes?.get(id)))(card?.sceneId);
    const actor = scene?.tokens?.get?.(card?.hazardTokenId)?.actor ?? null;
    if (!actor) { await say(esc(text("NoHazard", "The hazard's token could not be found: set the channels with the console line."))); return { set: false, replaced: false }; }
    const grid = (deps.gridSize ?? (() => globalThis.canvas?.grid?.size ?? scene?.grid?.size))();
    const picked = pickChannels((deps.selection ?? liveSelection)(), { hazardTokenId: card.hazardTokenId, gridSize: grid });
    if (picked.problem === "mixed") { await say(esc(text("Mixed", "Select tokens or drawings, not both."))); return { set: false, replaced: false }; }
    if (picked.problem === "shape") { await say(esc(text("Shape", "{n} selected drawing(s) are not a rectangle or ellipse (a polygon or freehand): use rectangles or ellipses, or tokens.", { n: picked.n }))); return { set: false, replaced: false }; }
    if (picked.problem) { await say(esc(text("Count", "{n} selected; the channels need exactly 4", { n: picked.n }))); return { set: false, replaced: false }; }
    const state = channelsState(actor);
    const hadAny = (() => { try { const raw = actor.getFlag?.(MODULE_ID, "channels") ?? actor.flags?.[MODULE_ID]?.channels; return Array.isArray(raw) && raw.length > 0; } catch { return false; } })();
    if (state.valid >= MIN_CHANNELS && !(await (deps.confirm ?? defaultConfirm)())) return { set: false, replaced: false };
    try {
      await actor.setFlag(MODULE_ID, "channels", picked.points);
    } catch (err) {
      console.error(`${MODULE_ID} | #3757: setting the channels failed:`, err?.message ?? err);
      await say(esc(text("Failed", "The channels could not be set: use the console line.")));
      return { set: false, replaced: false };
    }
    const list = picked.points.map((p) => `(${p.x}, ${p.y})`).join(" ");
    await say(`${esc(text("Done", "channels set"))}: ${esc(list)}${hadAny ? ` ${esc(text("Reset", "(old markers were reset)"))}` : ""}`);
    return { set: true, replaced: hadAny };
  } catch (err) {
    console.error(`${MODULE_ID} | #3757: the channels button failed:`, err?.message ?? err);
    return { set: false, replaced: false };
  }
}

/** `renderChatMessageHTML`: wires the card's button (GM only; a player's copy is disabled). Never throws. */
export function bindChannelsButton(message, html, deps = {}) {
  try {
    const card = flagOf(message, CARD_FLAG);
    const root = html?.[0] ?? html;
    const button = root?.querySelector?.(`[${CHANNELS_BUTTON_ATTR}]`);
    if (!card || !button) return;
    if (!isGM(deps)) { button.disabled = true; return; }
    button.addEventListener("click", async (ev) => {
      ev.preventDefault?.();
      if (button.disabled) return;
      button.disabled = true;
      try { await applyChannels(card, deps); } finally { button.disabled = false; }
    });
  } catch (err) {
    console.error(`${MODULE_ID} | #3757: binding the channels button failed:`, err?.message ?? err);
  }
}

/** Registers the chat hook (module.mjs, once at load). */
export function installHazardChannelsButton(deps = {}) {
  const Hooks = deps.Hooks ?? globalThis.Hooks;
  Hooks.on("renderChatMessageHTML", (message, html) => bindChannelsButton(message, html, deps.buttonDeps));
}
