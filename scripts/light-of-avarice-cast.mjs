/**
 * #2353: casting Light of Avarice: which items the beams reach, who gets the Reflex DC 34 save, and the glow flag.
 *
 * "Beams of unholy light shoot from the nalfeshnee toward four items within 60 feet. If someone is holding or wearing a targeted
 * item, they can keep it from being affected with a successful Reflex DC 34 save. For 1 minute, the affected items glow."
 * Rulings (dispatcher, RAW): "four items" is UP TO four (a spell cannot target items that are not there); each targeted item has
 * its own save (the text keeps "it" from being affected); a demon holder (or one temporarily immune) is unaffected but the item
 * still glows; an unattended item takes no save. Which items the AI picks is this module's call (owner review): items held or worn
 * by non-demon opponents first (the ones that sicken someone), then unattended items (the ones Claim Wealth, #1979, can take),
 * ties by item level (higher first) then name; never an item that already glows.
 *
 * The conditions are light-of-avarice-conditions.mjs's. Imports no combat code that imports this module (#2388).
 */
import { footprintGapSquares, sameSideAs } from "./combat-primitives.mjs";
import { GLOW_FLAG, LOA, MODULE_ID, asArray, glowFlag, immunityOn, isDemon, isGlowing, isHolding, isPhysical, readFlag } from "./light-of-avarice.mjs";
import { reconcileActor } from "./light-of-avarice-conditions.mjs";
import { combatantForToken } from "./troop-combatants.mjs"; // #3495

const TAG = `${MODULE_ID} | #2353:`;
const EPSILON = 1e-6;
const NON_HOLDERS = ["loot", "hazard", "vehicle"];

const worldNow = (deps) => (deps?.worldTime ? deps.worldTime() : globalThis.game?.time?.worldTime);

/** PF2e RAW distance in feet between two tokens (every second diagonal counts double), by the nearest edges. */
function feetBetween(a, b, gridSize, gridDistance) {
  const { dx, dy } = footprintGapSquares(a, b, gridSize);
  const diagonal = Math.min(dx, dy);
  const straight = Math.max(dx, dy) - diagonal;
  return (straight + diagonal + Math.floor(diagonal / 2)) * gridDistance;
}

/** A room feature or web, not a pile of loot (the scan Claim Wealth uses). */
const isPropToken = (token) => [token, token?.actor].some((doc) => readFlag(doc, "roomFeatureKind") || readFlag(doc, "webFeature"));

const levelOf = (item) => {
  const level = item?.level ?? item?.system?.level?.value;
  return Number.isFinite(level) ? level : 0;
};

/**
 * Every item the beams could reach from `demon`'s token: physical items held or worn by a combatant on the other side, and top-level
 * items on loot tokens, all within `rangeFeet`, none already glowing. Rows: `{ item, kind: "held" | "unattended", holder (a
 * combatant | null), lootTokenId | null, level, name }`. Never throws (an unreadable token is skipped).
 */
export function eligibleItems(combat, demon, { rangeFeet = 60, now = globalThis.game?.time?.worldTime } = {}) {
  const scene = combat?.scene;
  const origin = demon?.token;
  if (!scene || !origin) return [];
  const gridSize = scene.grid?.size ?? 100;
  const gridDistance = scene.grid?.distance ?? 5;
  const combatants = asArray(combat.combatants);
  const rows = [];
  for (const token of asArray(scene.tokens)) {
    try {
      if (token === origin || (token?.id != null && token.id === origin.id)) continue;
      const actor = token?.actor;
      if (!actor || !(feetBetween(origin, token, gridSize, gridDistance) <= rangeFeet + EPSILON)) continue;
      const items = asArray(actor.items).filter((i) => isPhysical(i) && !isGlowing(i, now));
      if (actor.type === "loot") {
        if (isPropToken(token)) continue;
        for (const item of items) {
          if (item.system?.containerId) continue; // a container's contents ride with the container
          rows.push({ item, kind: "unattended", holder: null, lootTokenId: token.id ?? null, level: levelOf(item), name: item.name ?? "" });
        }
        continue;
      }
      if (NON_HOLDERS.includes(actor.type)) continue;
      const holder = combatants.find((c) => c.token === token) ?? combatantForToken({ combatants }, token); // #3495
      if (!holder || holder.isDefeated || sameSideAs(combat, demon, holder)) continue;
      for (const item of items) {
        if (!isHolding(item)) continue;
        rows.push({ item, kind: "held", holder, lootTokenId: null, level: levelOf(item), name: item.name ?? "" });
      }
    } catch (err) {
      console.warn(`${TAG} reading a token for Light of Avarice failed:`, err?.message ?? err);
    }
  }
  return rows;
}

/**
 * Up to `max` rows: items held or worn by a non-demon, non-immune opponent first, then unattended items; ties by level (higher
 * first) then name. An item a demon or an immune creature holds is left out (nothing to gain from it).
 */
export function chooseItems(rows, { max = 4 } = {}) {
  const useful = Array.from(rows ?? []).filter((r) => !(r.holder && (isDemon(r.holder.actor) || r.holderImmune === true || immunityOn(r.holder.actor))));
  const rank = (r) => (r.kind === "held" ? 0 : 1);
  const level = (r) => (Number.isFinite(r.level) ? r.level : levelOf(r.item));
  const name = (r) => String(r.name ?? r.item?.name ?? "");
  return useful.sort((a, b) => rank(a) - rank(b) || level(b) - level(a) || name(a).localeCompare(name(b))).slice(0, Math.max(0, max));
}

/** The offer: the rows the next cast would take (empty when nothing is in range, so the ability is not offered). */
export function lightOfAvariceOffer(combat, combatant, step, deps) {
  return chooseItems(eligibleItems(combat, combatant, { rangeFeet: step.rangeFeet, now: worldNow(deps) }), { max: step.maxItems });
}

/** The offer's summary line. */
export function lightOfAvariceSummary(abilityName, rows) {
  return `${abilityName}: ${rows.length} ${rows.length === 1 ? "item" : "items"} glow (${rows.map((r) => r.item?.name ?? "an item").join(", ")})`;
}

async function writeGlow(item, flag) {
  if (typeof item.setFlag === "function") await item.setFlag(MODULE_ID, GLOW_FLAG, flag);
  else await item.update({ [`flags.${MODULE_ID}.${GLOW_FLAG}`]: flag });
}

const SAVED = new Set(["success", "criticalSuccess"]);

/**
 * Casts at `rows`: each item with a (non-demon, non-immune) holder gets that holder's Reflex save (`deps.rollSaveWithReactions`,
 * the module's own save path); a success keeps it unaffected. Every other item glows (the flag is awaited, so a later read sees it),
 * then each holder's effects are reconciled. Never throws; `{ affected: [{ itemName, holderName, saved, exempt }], failed, notes }`.
 */
export async function castItems(combat, demon, rows, step, deps) {
  const now = worldNow(deps);
  const out = { affected: [], failed: [], notes: [] };
  const holders = new Map();
  const flag = glowFlag({ tokenId: demon?.token?.id ?? demon?.tokenId ?? null, now, round: combat?.round, combatId: combat?.id, seconds: step.glowSeconds });
  for (const row of rows) {
    const name = row.item?.name ?? "an item";
    const holderName = row.holder ? (row.holder.name ?? row.holder.actor?.name ?? null) : null;
    try {
      let exempt = null;
      let saved = false;
      if (row.holder) {
        const actor = row.holder.actor;
        if (isDemon(actor)) exempt = "demon";
        else if (immunityOn(actor)) exempt = "immune";
        else {
          const outcome = await deps.rollSaveWithReactions(combat, demon, row.holder, "reflex", step.saveDc);
          if (outcome == null) out.notes.push(`${holderName ?? "the holder"} has no Reflex save to roll: ${name} is affected, resolve it by hand if that is wrong`);
          saved = SAVED.has(outcome);
        }
      }
      if (saved) {
        out.affected.push({ itemName: name, holderName, saved: true, exempt: null });
        continue;
      }
      await writeGlow(row.item, flag);
      out.affected.push({ itemName: name, holderName, saved: false, exempt });
      if (row.holder?.actor) holders.set(row.holder.actor, true);
    } catch (err) {
      console.error(`${TAG} lighting ${name} failed:`, err?.message ?? err);
      out.failed.push(name);
      out.notes.push(`could not make ${name} glow (${err?.message ?? err}); set its flag by hand`);
    }
  }
  for (const actor of holders.keys()) await reconcileActor(actor, now);
  return out;
}

/**
 * The prose step `lightOfAvarice`: re-reads the items live, casts, and reports. Nothing glowing and nothing kept throws (the action
 * stays unspent). The card tells the GM that players retch by hand.
 */
export async function runLightOfAvarice(step, ctx) {
  const { combat, combatant, item, deps, report } = ctx;
  const rows = lightOfAvariceOffer(combat, combatant, step, deps);
  if (!rows.length) throw new Error("no item within range for the beams");
  const result = await castItems(combat, combatant, rows, step, deps);
  for (const note of result.notes) report.notes.push(note);
  if (!result.affected.length) throw new Error(`no item could be made to glow (${result.failed.join(", ")})`);
  const glowing = result.affected.filter((a) => !a.saved);
  const kept = result.affected.filter((a) => a.saved);
  report.applied.push(`${glowing.length} glowing`);
  const parts = [];
  if (glowing.length) parts.push(`${glowing.length === 1 ? "an item glows" : `${glowing.length} items glow`}: ${glowing.map((a) => `${a.itemName}${a.holderName ? ` (${a.holderName}${a.exempt ? `, ${a.exempt}, unaffected` : ""})` : ""}`).join(", ")}`);
  if (kept.length) parts.push(`${kept.map((a) => `${a.holderName} keeps ${a.itemName} unaffected`).join(", ")}`);
  report.text = `${item.name}: ${parts.join("; ")}`;
  report.notes.push(`players retch by hand: spend a single action and roll Will DC ${LOA.retchDc} (a success reduces Sickened by 1, a critical success by 2; reaching Sickened 0 ends the Slowed and grants 24 hours of immunity)`);
}
