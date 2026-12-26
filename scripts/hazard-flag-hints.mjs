/**
 * #3678: the registry of the flags a GM sets on a hazard, and the hint a hazard's GM card carries when one is missing. The registry is data
 * (key, scope, shape, example value, the hazards it applies to, its effect); the README table and the Flash Flood's kind hint are built from
 * it, so each is stated once. A true leaf: it imports only `hazard-room-state.mjs` (`readHazardFlag`), and is imported by `hazard-turn.mjs` and
 * `hazard-flood-exposure.mjs`. It does NOT import `hazard-routine-room.mjs` (that file reaches `hazard-turn.mjs` through `save-outcome-effects.mjs`,
 * `trap-combat.mjs` and others, so the import would close a cycle through this file): `validChannel` and `channelsOf` below are copies, and
 * tests/hazard-flag-hints.test.mjs holds them to the originals. Never imports `dungeon-combat.mjs` (#2388).
 *
 * Live shapes: an actor flag lives on the hazard TOKEN's own actor (an unlinked hazard has a per-token synthetic actor), so the paste-able line goes
 * through `canvas.scene.tokens.get(<tokenId>).actor`; a token flag (`hazardPartDisabled`, hazard-parts.mjs) lives on the TokenDocument. Both are read
 * with `getFlag(scope, key)` else the plain `flags` object. Every reader here swallows its own errors (a hint must never stall a hazard's turn).
 */
import { readHazardFlag } from "./hazard-room-state.mjs";

const MODULE_ID = "pf2e-dungeon-crawl";
export const MIN_CHANNELS = 4;
/** The five Perilous Flash Flood kinds (#3606); hazard-flood-exposure.mjs re-exports it. */
export const FLOOD_KINDS = Object.freeze(["acidicRunoff", "batteringWaves", "repulsiveRefuse", "sharpDebris", "stickyGoo"]);
export const README_BEGIN = "<!-- hazard-gm-flags -->";
export const README_END = "<!-- /hazard-gm-flags -->";

export const HAZARD_FLAGS = Object.freeze([
  Object.freeze({
    key: "channels", scope: "actor", hazards: Object.freeze(["Lava Flume Tube"]),
    shape: "four points { x, y } in scene pixels; a point may carry disabled: true",
    example: "[{ x: 0, y: 0 }, { x: 0, y: 0 }, { x: 0, y: 0 }, { x: 0, y: 0 }]",
    effect: "where the four lava channels are; without four valid points the hazard's turn stays a GM card, with them each action spews one channel",
  }),
  Object.freeze({
    key: "disabledParts", scope: "actor", hazards: Object.freeze(["Lava Flume Tube", "Drowning Pit"]),
    shape: "a number, 0 or more",
    example: "1",
    effect: "how many spouts or channels are blocked; each costs the hazard one action",
  }),
  Object.freeze({
    key: "floodKind", scope: "actor", hazards: Object.freeze(["Perilous Flash Flood"]),
    shape: `one of ${FLOOD_KINDS.join(", ")}`,
    values: FLOOD_KINDS,
    example: `"${FLOOD_KINDS[3]}"`,
    effect: "names the flood on the card; Repulsive Refuse adds the filth fever button",
  }),
  Object.freeze({
    key: "hazardPartDisabled", scope: "token", hazards: Object.freeze(["Malevolent Mannequins", "Telekinetic Swarm Trap"]),
    shape: "true or false",
    example: "true",
    effect: "marks one part (one token) disabled: it loses its actions",
  }),
]);

// Copies of hazard-routine-room.mjs's `validChannel` / `channelsOf` (parity-tested there): the importing would close a cycle.
const validChannel = (c) => c !== null && typeof c === "object" && !Array.isArray(c) && Number.isFinite(c.x) && Number.isFinite(c.y);
const channelsOf = (actor) => { const raw = readHazardFlag(actor, "channels"); return Array.isArray(raw) ? raw : []; };

const entryOf = (key) => HAZARD_FLAGS.find((e) => e.key === key) ?? null;
const esc = (v) => globalThis.foundry?.utils?.escapeHTML?.(String(v)) ?? String(v).replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

/** The one line a GM pastes into the console: an actor flag on the hazard token's own actor, a token flag on the token. Plain text (escape before HTML). */
export function consoleLineFor(entry, tokenId) {
  const owner = `canvas.scene.tokens.get(${JSON.stringify(String(tokenId))})${entry.scope === "token" ? "" : ".actor"}`;
  return `${owner}.setFlag("${MODULE_ID}", "${entry.key}", ${entry.example})`;
}

/** How many of the four channel points are valid: `{ valid, total: 4, readable }`; unreadable gives `{ valid: 0, total: 4, readable: false }`. */
export function channelsState(actor) {
  try {
    return { valid: channelsOf(actor).filter(validChannel).length, total: MIN_CHANNELS, readable: true };
  } catch {
    return { valid: 0, total: MIN_CHANNELS, readable: false };
  }
}

export function stateText(entry, actor) { // exported for #3759 (the hazard sheet block reads the same state)
  try {
    if (entry.key === "channels") {
      const s = channelsState(actor);
      return s.readable ? `${s.valid} of ${s.total} valid` : "not readable";
    }
    if (entry.key === "disabledParts") {
      const raw = readHazardFlag(actor, "disabledParts");
      if (raw === undefined || raw === null) return "not set (0)";
      return typeof raw === "number" && Number.isFinite(raw) && raw >= 0 ? `currently ${raw}` : "not readable";
    }
    if (entry.key === "floodKind") {
      const raw = readHazardFlag(actor, "floodKind");
      return raw === undefined || raw === null ? "not set" : FLOOD_KINDS.includes(raw) ? `currently ${raw}` : "not readable";
    }
  } catch { return "not readable"; }
  return "";
}

/** The hint block for one GM flag: name, shape, current state and the paste-able line, all escaped. "" for an unknown key. `{ tokenId, actor, hazardName }`. */
export function flagHintHtml(key, { tokenId, actor, hazardName } = {}) {
  const entry = entryOf(key);
  if (!entry) return "";
  const state = entry.scope === "actor" ? stateText(entry, actor) : "";
  return `<p><em>GM flag <code>${esc(entry.key)}</code> on ${esc(hazardName ?? "this hazard")}:</em> ${esc(entry.shape)} (${esc(entry.effect)}).${state ? ` <strong>${esc(state)}</strong>.` : ""}</p>`
    + `<p>Paste into the console: <code>${esc(consoleLineFor(entry, tokenId))}</code></p>`;
}

/** The Perilous Flash Flood's "set the kind" hint (#3606), the exact words it has always had, from the registry entry. */
export function floodKindHint() {
  const e = entryOf("floodKind");
  return `<p><em>Set this flood's kind with the actor flag ${MODULE_ID}.${e.key} (${e.values.join(", ")}) so the card can name it and offer its effects.</em></p>`;
}

/** The README table (markdown), one row per registry entry. A test holds the README to this text. */
export function readmeTable() {
  const cell = (s) => String(s).replace(/\|/g, "\\|");
  const where = (e) => (e.scope === "token" ? "the hazard part's token (`token.setFlag`)" : "the hazard token's own actor (`token.actor.setFlag`)");
  return [
    "| Flag | Set on | Shape | Effect |",
    "| --- | --- | --- | --- |",
    ...HAZARD_FLAGS.map((e) => `| \`${e.key}\` | ${where(e)} | ${cell(e.shape)} | ${cell(e.effect)} (${e.hazards.join(", ")}) |`),
  ].join("\n");
}

/**
 * The flag hints a hazard's GM card carries (#3678): `channels` when `problems` (from `roomStepsProblems`, which the caller runs) names it, and
 * `disabledParts` (its current number) for a room routine (a row with a `room`) of a hazard the registry lists. "" when there is no reviewed row
 * or nothing to say. Never throws.
 */
export function cardHintsHtml(found, problems, actor, { tokenId, hazardName } = {}) {
  if (!found) return "";
  const ctx = { tokenId, actor, hazardName: hazardName ?? actor?.name };
  let out = "";
  try {
    if (Array.isArray(problems) && problems.includes("channels")) out += flagHintHtml("channels", ctx);
    if (found.room && entryOf("disabledParts").hazards.includes(actor?.name)) out += flagHintHtml("disabledParts", ctx);
  } catch { /* a hint is never worth a stalled turn */ }
  return out;
}
