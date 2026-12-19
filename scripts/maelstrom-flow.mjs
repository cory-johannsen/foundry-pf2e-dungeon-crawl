/**
 * #2242: Maelstrom Flow (Magus level 10, 1 action, once per hour): "The overloaded energy grants your improvised weapon the effect of the
 * astral, corrosive, extending, or frost rune for 1 minute, after which the item is destroyed." A weapon that is too hard (Hardness above the
 * Magus's level) or flagged `unbreakable` is not destroyed and the ability lasts only to the end of the Magus's turn.
 *
 * The rune is added by an effect on the Magus with a native `AdjustStrike` rule (`property-runes`, mode add) scoped to the weapon's item id, so
 * the weapon's own rune data is never touched and the rune does not count against its potency rune's property limit. The effect is not tagged
 * `agentSelfEffect`. The 1 minute destroy form is world time: the destroy happens at its natural expiry, by the `deleteItem` handler
 * below, and the combat-end sweep leaves it; the no-destroy form (until the end of the turn) is flagged `endsWithCombat` (#2905). The `improvised`/`unbreakable` flags and the Hardness rule are spellstrike.mjs's (#2227). Never imports dungeon-combat.mjs.
 */
import { findMagusFeat, isImprovisedWeapon, isUnbreakableWeapon, shatterOutcome } from "./spellstrike.mjs";
import { withModuleEndsWithCombat } from "./combat-scoped-effect.mjs"; // #2905

const MODULE_ID = "pf2e-dungeon-crawl";
export const MAELSTROM_RUNES = ["astral", "corrosive", "extending", "frost"];
const UNIT_SECONDS = { rounds: 6, minutes: 60, hours: 3600, days: 86400 };

/** The `maelstromFlow` state flag on an effect, or null. */
export function maelstromStateOf(effect) {
  const state = effect?.flags?.[MODULE_ID]?.maelstromFlow ?? effect?.getFlag?.(MODULE_ID, "maelstromFlow");
  return state && typeof state === "object" ? state : null;
}

const featItemOf = (actor, itemId) => [...(actor?.itemTypes?.feat ?? []), ...(actor?.itemTypes?.action ?? [])].find((i) => i?.id === itemId);

/** The held weapons Maelstrom Flow may be used on: flagged `improvised`, with no application on them yet. */
export function maelstromWeapons(actor) {
  const applied = new Set((actor?.itemTypes?.effect ?? []).map(maelstromStateOf).filter((s) => s && s.settled !== true).map((s) => s.weaponId));
  return (actor?.itemTypes?.weapon ?? []).filter((w) => w?.system?.equipped?.carryType === "held" && isImprovisedWeapon(w) && !applied.has(w.id));
}

/**
 * The effect source (a plain object for `createEmbeddedDocuments`). `destroy` true: one minute from the Magus's turn start; false: until the end
 * of the current turn. `start` carries the world time and the Magus's initiative (PF2e counts a turn expiry from it) when the initiative is known.
 */
export function buildMaelstromFlowEffect({ weapon, rune, destroy, worldTime = 0, initiative = null, origin = null }) {
  const name = `Effect: Maelstrom Flow (${rune})`;
  return withModuleEndsWithCombat({ // #2905: the no-destroy form (until the end of the turn) ends with the combat; the 1 minute destroy form is world time
    name,
    type: "effect",
    img: "icons/svg/aura.svg",
    system: {
      slug: `effect-maelstrom-flow-${rune}`,
      description: { value: `<p>${weapon?.name ?? "The weapon"} has the ${rune} rune${destroy ? " for 1 minute, after which it is destroyed" : " until the end of your turn (it is not destroyed)"}.</p>` },
      rules: [{ key: "AdjustStrike", mode: "add", property: "property-runes", value: rune, definition: [`item:id:${weapon.id}`] }],
      duration: destroy ? { value: 1, unit: "minutes", expiry: "turn-start", sustained: false } : { value: 0, unit: "rounds", expiry: "turn-end", sustained: false },
      ...(Number.isFinite(initiative) ? { start: { value: worldTime, initiative } } : {}),
      ...(origin ? { context: { origin: { actor: origin.actor, token: origin.token ?? null, item: origin.item, spellcasting: null, rollOptions: [] }, target: { actor: origin.actor, token: origin.token ?? null }, roll: null } } : {}),
    },
    flags: { [MODULE_ID]: { maelstromFlow: { weaponId: weapon.id, rune, destroy, settled: false } } },
  });
}

/**
 * Uses Maelstrom Flow: re-checks the feat, its once-per-hour use, the weapon (held, improvised, no application) and the rune, creates the effect on
 * the Magus, then spends the use (`deps.spendUse(item)` posts the card and decrements the frequency). Nothing is spent when it cannot be created.
 * Returns `{ performed, attacks: 0, text, tone }`.
 */
export async function executeMaelstromFlow(_combat, combatant, candidate, { spendUse, worldTime = globalThis.game?.time?.worldTime ?? 0 } = {}) {
  const noop = { performed: false };
  const actor = combatant?.actor;
  const item = featItemOf(actor, candidate?.itemId);
  if (!item || findMagusFeat(item)?.kind !== "maelstromFlow" || !(item.system?.frequency?.value > 0)) return noop;
  if (!MAELSTROM_RUNES.includes(candidate.rune)) return noop;
  const weapon = maelstromWeapons(actor).find((w) => w.id === candidate.weaponId);
  if (!weapon) return noop;
  const level = Number(actor.system?.details?.level?.value ?? actor.level);
  const { breaks, reason } = shatterOutcome({ hardness: weapon.system?.hardness, level, unbreakable: isUnbreakableWeapon(weapon) });
  const initiative = Number.isFinite(combatant.initiative) ? combatant.initiative : null;
  const source = buildMaelstromFlowEffect({
    weapon, rune: candidate.rune, destroy: breaks, worldTime, initiative,
    origin: { actor: actor.uuid, token: combatant.token?.uuid ?? null, item: item.uuid },
  });
  try {
    await actor.createEmbeddedDocuments("Item", [source]);
  } catch (err) {
    console.error(`${MODULE_ID} | #2242: creating the Maelstrom Flow effect failed:`, err?.message ?? err);
    return noop;
  }
  try {
    await spendUse?.(item);
  } catch (err) {
    console.error(`${MODULE_ID} | #2242: spending Maelstrom Flow's use failed:`, err?.message ?? err);
  }
  const text = breaks
    ? `${item.name}: ${weapon.name} gains the ${candidate.rune} rune, destroyed after 1 minute`
    : `${item.name}: ${weapon.name} gains the ${candidate.rune} rune, not destroyed: ${reason}, lasts to the end of the turn`;
  return { performed: true, attacks: 0, text, tone: "success" };
}

const settledEffectIds = new Set();

/** Whether the deleted effect ran out (PF2e's own `isExpired`, else its end time against the world clock) rather than being removed by hand. */
function ranOut(effect) {
  if (typeof effect.isExpired === "boolean") return effect.isExpired;
  const duration = effect.system?.duration;
  const start = Number(effect.system?.start?.value);
  const unit = UNIT_SECONDS[duration?.unit];
  if (!unit || !Number.isFinite(start)) return false;
  return (globalThis.game?.time?.worldTime ?? 0) >= start + Number(duration.value ?? 0) * unit;
}

const whisperGm = (html) => ChatMessage.create({ content: html, whisper: ChatMessage.getWhisperRecipients("GM").map((u) => u.id) });

/**
 * The `deleteItem` hook body (active GM only): a Maelstrom Flow effect that ran out destroys its weapon, once. An effect removed by hand, one
 * that was never to destroy and an actor being deleted do nothing. Never throws.
 */
export async function handleMaelstromFlowEffectDeleted(item, { whisper = whisperGm } = {}) {
  try {
    const state = item?.type === "effect" ? maelstromStateOf(item) : null;
    if (!state || !(globalThis.game?.users?.activeGM?.isSelf ?? false)) return;
    const parent = item.parent;
    if (!parent || parent._deleting === true || parent._deleted === true) return;
    if (settledEffectIds.has(item.id)) return;
    settledEffectIds.add(item.id);
    if (state.destroy !== true || !ranOut(item)) return;
    const weapon = parent.items?.get?.(state.weaponId);
    if (!weapon) return;
    const name = weapon.name;
    await weapon.delete();
    await whisper(`<p>${name} is destroyed: Maelstrom Flow's minute has passed.</p>`);
  } catch (err) {
    console.error(`${MODULE_ID} | #2242: destroying the Maelstrom Flow weapon failed:`, err?.message ?? err);
  }
}
