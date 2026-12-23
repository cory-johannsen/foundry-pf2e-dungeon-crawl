/**
 * #3606: the Perilous Flash Flood's filth fever (pf2e 8.7.2, level 10 hazard): of its five flood kinds only Repulsive Refuse adds disease, "creatures who
 * come into contact with the flood waters are exposed to filth fever (Fortitude DC 20)". The module cannot see which creatures the water touched, so the
 * GM sets the kind (the actor flag `floodKind`) and, for Repulsive Refuse, the Flash Flood's GM card carries one button: it exposes the creatures the GM has
 * TARGETED through `applyExposure` (the hazard's own Filth Fever item picks the DC 20 row, #3562), skipping any immune to disease. Nothing else about the
 * flood is modelled (the Sickened save, damage, forced move and Swim rule stay the GM's; #3671).
 *
 * The button follows hazard-action-trigger.mjs: a `data-` attribute button, a message flag `floodCard` marking the card used, `renderChatMessageHTML`.
 * The afflictions deps arrive through this file's own seam (`setHazardFloodAfflictionCore`, module.mjs): importing hazard-action-trigger.mjs would close
 * a cycle with hazard-turn.mjs, which imports this file. Never imports dungeon-combat.mjs (#2388). Every entry point swallows its own errors.
 */
import { readHazardFlag } from "./hazard-room-state.mjs";
import { applyExposure, isImmuneToAffliction } from "./afflictions.mjs";
import { whisperGmContent } from "./combat-primitives.mjs";

const MODULE_ID = "pf2e-dungeon-crawl";
const CARD_FLAG = "floodCard";
const AFFLICTION = "Filth Fever";
export const FLASH_FLOOD_NAME = "Perilous Flash Flood";
export const FLOOD_KINDS = Object.freeze(["acidicRunoff", "batteringWaves", "repulsiveRefuse", "sharpDebris", "stickyGoo"]);
const KIND_NAMES = Object.freeze({ acidicRunoff: "Acidic Runoff", batteringWaves: "Battering Waves", repulsiveRefuse: "Repulsive Refuse", sharpDebris: "Sharp Debris", stickyGoo: "Sticky Goo" });
export const NOTHING_TARGETED = "No creatures are targeted: target the creatures the flood touched, then click again.";

const esc = (v) => globalThis.foundry?.utils?.escapeHTML?.(String(v)) ?? String(v).replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const listOf = (c) => Array.from(c?.contents ?? c ?? []);
const isGM = (deps) => (deps.isGM ?? (() => globalThis.game?.users?.activeGM?.isSelf ?? globalThis.game?.user?.isGM))();
const flagOf = (doc, key) => doc?.getFlag?.(MODULE_ID, key) ?? doc?.flags?.[MODULE_ID]?.[key];

let afflictionCore = null;
/** `(combat) => Promise<afflictions deps>` from the combat core (module.mjs); null clears it. */
export function setHazardFloodAfflictionCore(fn) {
  afflictionCore = typeof fn === "function" ? fn : null;
}

const isFlashFlood = (actor) => String(actor?.name ?? "").trim() === FLASH_FLOOD_NAME;

/** The GM-set flood kind of a Flash Flood actor, or null (unset, unknown, not a Flash Flood). */
export function floodKindOf(actor) {
  if (!isFlashFlood(actor)) return null;
  let raw = null;
  try { raw = readHazardFlag(actor, "floodKind"); } catch { raw = null; }
  return FLOOD_KINDS.includes(raw) ? raw : null;
}

/** The block the Flash Flood's GM card gains: the kind (or the hint to set it) and, for Repulsive Refuse only, the button. "" for any other hazard. */
export function floodCardHtml(actor) {
  if (!isFlashFlood(actor)) return "";
  const kind = floodKindOf(actor);
  if (!kind) return `<p><em>Set this flood's kind with the actor flag ${MODULE_ID}.floodKind (${FLOOD_KINDS.join(", ")}) so the card can name it and offer its effects.</em></p>`;
  const named = `<p><em>Flood kind:</em> <strong>${esc(KIND_NAMES[kind])}</strong>.</p>`;
  if (kind !== "repulsiveRefuse") return named;
  return `${named}<p>Creatures who come into contact with the flood waters are exposed to filth fever (Fortitude DC 20). You choose who was in contact: target them, then click.</p><button type="button" data-pf2edc-flood="1">Expose the targeted creatures to filth fever (DC 20)</button>`;
}

/** The message flags that bind a Flash Flood card to its hazard token and combat, or null when the card has no button. */
export function floodCardFlags(actor, { sceneId, hazardTokenId, combatId } = {}) {
  if (floodKindOf(actor) !== "repulsiveRefuse") return null;
  return { [MODULE_ID]: { [CARD_FLAG]: { sceneId: sceneId ?? null, hazardTokenId: hazardTokenId ?? null, combatId: combatId ?? null, used: false } } };
}

const tokenIdOf = (t) => t?.document?.id ?? t?.id ?? null;

/**
 * Exposes each targeted creature to the hazard's Filth Fever. `card` = `{ sceneId, hazardTokenId, combatId }`; `deps = { targets?, applyExposure?,
 * afflictions?, getScene?, getCombat? }` are test seams. Returns `{ exposed, skipped, failed, none }` (names; `none` true when nothing was targeted).
 * One creature's failure never stops the others.
 */
export async function exposeFloodTargets(card, deps = {}) {
  const out = { exposed: [], skipped: [], failed: [], none: false };
  const targets = Array.from(deps.targets ?? globalThis.game?.user?.targets ?? []);
  if (!targets.length) { out.none = true; return out; }
  const scene = (deps.getScene ?? ((id) => globalThis.game?.scenes?.get(id)))(card.sceneId);
  const combat = (deps.getCombat ?? ((id) => globalThis.game?.combats?.get(id)))(card.combatId);
  const hazardToken = scene?.tokens?.get?.(card.hazardTokenId) ?? null;
  const hazardActor = hazardToken?.actor ?? null;
  const item = listOf(hazardActor?.items).find((i) => i?.name === AFFLICTION) ?? null;
  const apply = deps.applyExposure ?? applyExposure;
  let afflictions = deps.afflictions ?? null;
  for (const t of targets) {
    const name = t?.name ?? t?.document?.name ?? t?.actor?.name ?? "a creature";
    try {
      if (!hazardActor || !item) throw new Error("the hazard or its Filth Fever item is not readable");
      const victim = listOf(combat?.combatants).find((c) => c.tokenId === tokenIdOf(t)) ?? null;
      if (!victim) throw new Error("no combatant for the token");
      if (isImmuneToAffliction(t.actor ?? victim.actor, ["disease"])) { out.skipped.push(name); continue; }
      afflictions ??= typeof afflictionCore === "function" ? await afflictionCore(combat) : null;
      await apply({ combatant: { actor: hazardActor, token: hazardToken, name: hazardActor.name }, item, target: victim, afflictions }, { affliction: AFFLICTION });
      out.exposed.push(name);
    } catch (err) {
      console.warn(`${MODULE_ID} | #3606: exposing ${name} to filth fever failed:`, err?.message ?? err);
      out.failed.push(name);
    }
  }
  return out;
}

const summaryOf = (r) => [
  r.exposed.length ? `Exposed to filth fever (DC 20): ${r.exposed.map(esc).join(", ")}.` : "",
  r.skipped.length ? `Immune to disease, skipped: ${r.skipped.map(esc).join(", ")}.` : "",
  r.failed.length ? `Could not be exposed, apply by hand: ${r.failed.map(esc).join(", ")}.` : "",
].filter(Boolean).join(" ");

/** `renderChatMessageHTML`: wires the card's button (GM only); a click exposes the targeted creatures and, when anyone was exposed, marks the card used. Never throws. */
export function bindFloodButton(message, html, deps = {}) {
  try {
    const card = flagOf(message, CARD_FLAG);
    const root = html?.[0] ?? html;
    const button = root?.querySelector?.("[data-pf2edc-flood]");
    if (!card || !button) return;
    if (card.used || !isGM(deps)) { button.disabled = true; return; }
    const whisper = deps.whisper ?? whisperGmContent;
    button.addEventListener("click", async (ev) => {
      ev.preventDefault();
      if (button.disabled) return;
      button.disabled = true;
      try {
        const r = await exposeFloodTargets(card, deps);
        if (r.none) { button.disabled = false; await whisper(`<p>${NOTHING_TARGETED}</p>`); return; }
        if (r.exposed.length) await message.setFlag?.(MODULE_ID, CARD_FLAG, { ...card, used: true });
        else button.disabled = false;
        await whisper(`<p>${summaryOf(r)}</p>`);
      } catch (err) {
        button.disabled = false;
        console.error(`${MODULE_ID} | #3606: the filth fever button failed:`, err?.message ?? err);
      }
    });
  } catch (err) {
    console.error(`${MODULE_ID} | #3606: binding the filth fever button failed:`, err?.message ?? err);
  }
}

/** Registers the chat hook (module.mjs, once at load). */
export function installHazardFloodExposure(deps = {}) {
  const Hooks = deps.Hooks ?? globalThis.Hooks;
  Hooks.on("renderChatMessageHTML", (message, html) => bindFloodButton(message, html, deps.buttonDeps));
}
