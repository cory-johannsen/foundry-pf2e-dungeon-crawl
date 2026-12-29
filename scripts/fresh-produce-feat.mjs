/**
 * #2170: Fresh Produce on an agent-controlled kineticist -- the grow vocabulary entries (one per creature in the kinetic aura), the grow
 * executor, the "Eat produce" candidate any AI creature holding a piece is offered, withering, and a player's own use of the piece. The
 * rules are in fresh-produce.mjs (pure); this is the Foundry layer. Never imports dungeon-combat.mjs.
 *
 * The produce is a module-built light-Bulk consumable placed in the chosen creature's inventory (the module does not model hands or the
 * ground). Eating it heals the grower-level dice through the module's own heal path (vitality healing, capped at max HP by the system's
 * applyDamage), applies the system's Effect: Fresh Produce (10 minutes of WORLD time: not agent-tagged, never swept at combat end) with
 * the grower as its origin so the effect's own rule scales the void resistance by the kineticist's level, and deletes the piece.
 */
import { parseTargetedFeat } from "./feat-action-shapes.mjs";
import { findFeatItem, kineticImpulseRequirementsHold, applyNpcSelfHeal } from "./combat-primitives.mjs";
import { featGatingTraits, targetedActionUsable } from "./combat-leaves.mjs";
import { resolveAreaHealRecipients } from "./combat-leaves-2.mjs";
import {
  FRESH_PRODUCE_SLUG, FRESH_PRODUCE_EFFECT_UUID, FRESH_PRODUCE_EFFECT_SLUG, PRODUCE_CARD_FLAG, DEFAULT_AURA_FEET,
  produceHeal, resistanceFor, produceSource, produceNote, isProduce, produceFlag, isWithered, producedInCombat,
} from "./fresh-produce.mjs";

const MODULE_ID = "pf2e-dungeon-crawl";
const TAG = `${MODULE_ID} | #2170:`;
const EAT_SLUG = "eat-produce";
const KINETIC_AURA_EFFECT_SLUG = "effect-kinetic-aura";
/** The most grow entries offered a turn (the most hurt creatures first). */
export const RECIPIENT_CAP = 8;

/** The actor's items of `type`: the live `itemTypes` Array, else the `items` Collection filtered. */
function itemsOfType(actor, type) {
  const typed = actor?.itemTypes?.[type];
  if (Array.isArray(typed)) return typed;
  try {
    return [...(actor?.items ?? [])].filter((i) => i?.type === type);
  } catch {
    return [];
  }
}

/** The pieces of Fresh Produce `actor` holds. */
export function heldProduce(actor) {
  return itemsOfType(actor, "consumable").filter(isProduce);
}

/** True when `actor` carries the system's Effect: Fresh Produce ("feels full": no other piece). */
export function isFull(actor) {
  return itemsOfType(actor, "effect").some((e) => e?.slug === FRESH_PRODUCE_EFFECT_SLUG);
}

/** A creature healed by void (an undead, pf2e's `hp.negativeHealing`): vitality hurts it. The AI is not OFFERED produce for one (a tactics
 * choice, not a rule); the executors never refuse it, and eating applies vitality damage. A Set (live) or an Array. */
function isVoidHealed(actor) {
  try {
    return [...(actor?.traits ?? []), ...(actor?.system?.traits?.value ?? [])].includes("undead");
  } catch {
    return false;
  }
}

/** The size of `actor`'s kinetic aura in feet: the chosen `auraRadius` on its Effect: Kinetic Aura (the ChoiceSet's selection, which the
 * Aura rule's radius reads), else the actor's own kineticist flag, else 10. */
export function auraRadiusFeetOf(actor) {
  const effect = itemsOfType(actor, "effect").find((e) => e?.slug === KINETIC_AURA_EFFECT_SLUG);
  const picks = [
    effect?.flags?.pf2e?.rulesSelections?.auraRadius, effect?.flags?.system?.rulesSelections?.auraRadius,
    actor?.flags?.pf2e?.kineticist?.auraRadius, actor?.flags?.system?.kineticist?.auraRadius,
  ];
  for (const pick of picks) {
    const n = typeof pick === "number" ? pick : typeof pick === "string" && pick.trim() !== "" ? Number(pick) : Number.NaN;
    if (Number.isFinite(n) && n > 0) return n;
  }
  return DEFAULT_AURA_FEET;
}

const missingHp = (actor) => {
  const hp = actor?.system?.attributes?.hp;
  return Number.isFinite(hp?.max) && Number.isFinite(hp?.value) ? Math.max(0, hp.max - hp.value) : 0;
};

/** `{ descriptor }` when `item` is the reviewed, usable Fresh Produce for `actor` now, else null. Never throws. */
function freshProduceNow(actor, item, turnState) {
  try {
    if (item?.slug !== FRESH_PRODUCE_SLUG) return null;
    const descriptor = parseTargetedFeat(item);
    if (descriptor?.shape !== "producePlant" || !targetedActionUsable(actor, item, descriptor, turnState)) return null;
    if (!kineticImpulseRequirementsHold(actor, descriptor)) return null;
    return { descriptor };
  } catch {
    return null;
  }
}

/** The creatures in `combatant`'s kinetic aura (itself included) that could be handed a piece now, hurt ones first, allies before foes.
 * `forOffer` (the AI's vocabulary) offers self and allies only (a foe would be healed: bad tactics, not a rule), leaves out void-healed
 * creatures and keeps at most RECIPIENT_CAP; the executor re-derives with `forOffer: false`, so a legal recipient the offer left out (a
 * foe in the aura, an undead, the ninth creature) still works. */
function eligibleRecipients(combat, combatant, { forOffer = true } = {}) {
  const { allies, enemies } = resolveAreaHealRecipients(combat, combatant, auraRadiusFeetOf(combatant.actor));
  const ok = (c) => c?.actor && !c.isDefeated && (!forOffer || !isVoidHealed(c.actor)) && !isFull(c.actor) && heldProduce(c.actor).length === 0;
  const byNeed = (a, b) => missingHp(b.actor) - missingHp(a.actor);
  const all = [...[combatant, ...allies].filter(ok).sort(byNeed), ...(forOffer ? [] : enemies.filter(ok).sort(byNeed))];
  return forOffer ? all.slice(0, RECIPIENT_CAP) : all;
}

const sideOf = (combatant, c, enemies) => (c.id === combatant.id ? "yourself" : enemies.has(c.id) ? "foe" : "ally");

/** The grow vocabulary entries (one per eligible creature) for `combatant`: a character kineticist with the reviewed feat. */
export function computeFreshProduceEntries(combat, combatant, turnState) {
  try {
    const actor = combatant?.actor;
    if (!combat || actor?.type !== "character") return [];
    const items = [...(actor.itemTypes?.action ?? []), ...(actor.itemTypes?.feat ?? [])];
    const usable = items.map((item) => ({ item, now: freshProduceNow(actor, item, turnState) })).filter((x) => x.now);
    if (!usable.length) return [];
    const recipients = eligibleRecipients(combat, combatant);
    const { enemies } = resolveAreaHealRecipients(combat, combatant, auraRadiusFeetOf(actor));
    const foeIds = new Set(enemies.map((c) => c.id));
    const heal = produceHeal(actor.level);
    return usable.flatMap(({ item, now }) => recipients.map((c) => ({
      itemId: item.id, slug: item.slug, name: item.name, cost: now.descriptor.cost, traits: featGatingTraits(item),
      recipientId: c.id, recipientName: c.name,
      effectSummary: `grow a piece of produce for ${c.name} (${sideOf(combatant, c, foeIds)}, ${missingHp(c.actor)} HP missing): eaten with an Interact it heals ${heal.formula}, then void resistance for 10 minutes`,
    })));
  } catch (err) {
    console.warn(`${TAG} offering Fresh Produce failed:`, err?.message ?? err);
    return [];
  }
}

/** Creates the produce on the chosen creature first (a failure spends no action). `{ performed, attacks: 0, text, tone }`. */
export async function executeFreshProduceFeat(combat, combatant, candidate) {
  const noop = { performed: false };
  try {
    const actor = combatant?.actor;
    const item = findFeatItem(actor, candidate?.itemId);
    if (!item || !freshProduceNow(actor, item, { actionsRemaining: Infinity })) return noop;
    const target = eligibleRecipients(combat, combatant, { forOffer: false }).find((c) => c.id === candidate?.targetId);
    if (!target) return noop;
    const source = produceSource({ level: actor.level, sourceActorId: actor.id, sourceActorUuid: actor.uuid ?? null, sourceCombatId: combat.id ?? null, round: combat.round ?? null });
    try {
      await target.actor.createEmbeddedDocuments("Item", [source]);
    } catch (err) {
      console.error(`${TAG} growing the produce failed:`, err?.message ?? err);
      return noop;
    }
    const heal = produceHeal(actor.level);
    return { performed: true, attacks: 0, text: `${item.name}: a piece of produce grows for ${target.name} (eat it with an Interact action: ${heal.formula} healing). ${produceNote(actor.level)}`, tone: "success" };
  } catch (err) {
    console.warn(`${TAG} Fresh Produce failed:`, err?.message ?? err);
    return noop;
  }
}

/** The Eat produce vocabulary entry (0 or 1) for `actor`: it holds a piece, is not full, is not healed by void, and has the action. */
export function computeEatProduceEntries(actor, turnState) {
  try {
    if (!actor || isFull(actor) || isVoidHealed(actor) || (turnState?.actionsRemaining ?? 0) < 1) return [];
    const [piece] = heldProduce(actor);
    if (!piece) return [];
    const heal = produceHeal(produceFlag(piece)?.level);
    return [{
      itemId: piece.id, slug: EAT_SLUG, name: "Eat Fresh Produce", cost: 1, traits: ["manipulate"],
      effectSummary: `Interact: eat the produce you hold to regain ${heal.formula} HP (vitality healing); you feel full for 10 minutes (void resistance, no other produce)`,
    }];
  } catch (err) {
    console.warn(`${TAG} offering Eat produce failed:`, err?.message ?? err);
    return [];
  }
}

/** The Effect: Fresh Produce creation data on `actor`: the system's own effect with the grower as origin (its Resistance rule scales from the
 * origin's level), counted in world time from now. Not agent-tagged: nothing sweeps it at combat end. Null when the pack effect is missing. */
async function fullEffectSource(actor, flag, { fromUuid = globalThis.fromUuid } = {}) {
  const doc = await fromUuid(FRESH_PRODUCE_EFFECT_UUID);
  if (typeof doc?.toObject !== "function") return null;
  const growerUuid = flag?.sourceActorUuid ? ((await fromUuid(flag.sourceActorUuid)) ? flag.sourceActorUuid : null) : null;
  const obj = doc.toObject();
  return {
    ...obj,
    _id: null,
    system: {
      ...obj.system,
      start: { value: globalThis.game?.time?.worldTime ?? 0, initiative: null },
      context: {
        origin: { actor: growerUuid ?? actor.uuid, token: null, item: null, spellcasting: null, rollOptions: [] },
        target: { actor: actor.uuid, token: null },
        roll: null,
      },
    },
    flags: { ...obj.flags, [MODULE_ID]: { ...obj.flags?.[MODULE_ID], freshProduceEffect: { sourceActorId: flag?.sourceActorId ?? null, level: flag?.level ?? null } } },
  };
}

const post = (html) => {
  try {
    return globalThis.ChatMessage?.create?.({ content: html, flags: { [MODULE_ID]: { [PRODUCE_CARD_FLAG]: true } } });
  } catch (err) {
    console.warn(`${TAG} posting the card failed:`, err?.message ?? err);
    return null;
  }
};
const esc = (s) => String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

/** Vitality damage for a void-healed eater: pf2e treats vitality as damage to a creature with negative healing, applied (as the module's other
 * damage paths do) as a typed DamageRoll so the system's own IWR decides how it lands. `{ performed, damage }`; a missing DamageRoll class throws. */
async function applyVitalityDamage(combatant, piece, formula, { defeat } = {}) {
  const DamageRollClass = globalThis.CONFIG?.Dice?.rolls?.find((c) => c.name === "DamageRoll");
  if (!DamageRollClass) throw new Error("DamageRoll is unavailable");
  const roll = new DamageRollClass(`(${formula})[vitality]`);
  await roll.evaluate();
  try {
    await roll.toMessage?.({ speaker: globalThis.ChatMessage?.getSpeaker?.({ actor: combatant.actor, token: combatant.token }), flavor: `${piece.name}: vitality damage (void-healed)` });
  } catch (err) {
    console.warn(`${TAG} posting the vitality roll failed:`, err?.message ?? err);
  }
  const hp = () => combatant.actor?.system?.attributes?.hp?.value;
  const before = hp();
  await combatant.actor.applyDamage({ damage: roll, token: combatant.token }); // dmg-reaction: counter a feat rider
  const after = hp();
  await defeat?.(combatant);
  const dealt = Number.isFinite(before) && Number.isFinite(after) ? Math.max(0, before - after) : Math.max(0, Number(roll.total) || 0);
  return { performed: true, damage: dealt };
}

/** Eats a piece: the effect first, then the heal (vitality damage for a void-healed eater; rolled back if it fails), then the piece is
 * deleted. `deps`: fromUuid, heal, defeat (the module's defeat seam, run after vitality damage). */
export async function executeEatProduce(combat, combatant, candidate, deps = {}) {
  const noop = { performed: false };
  try {
    const actor = combatant?.actor;
    const piece = heldProduce(actor).find((i) => i.id === candidate?.itemId);
    if (!piece || isFull(actor)) return noop; // an undead may eat it (vitality hurts it): only the AI's offer filters it
    const flag = produceFlag(piece);
    const fromUuid = deps.fromUuid ?? globalThis.fromUuid;
    const source = await fullEffectSource(actor, flag, { fromUuid });
    if (!source) return noop;
    let created;
    try {
      created = await actor.createEmbeddedDocuments("Item", [source]);
    } catch (err) {
      console.error(`${TAG} applying Effect: Fresh Produce failed:`, err?.message ?? err);
      return noop;
    }
    const heal = produceHeal(flag.level);
    const hurt = isVoidHealed(actor);
    let result;
    try {
      result = hurt
        ? await applyVitalityDamage(combatant, piece, heal.formula, { defeat: deps.defeat })
        : await (deps.heal ?? applyNpcSelfHeal)(combatant, piece, { params: { formula: heal.formula } }, { target: combatant });
    } catch (err) {
      console.error(`${TAG} the vitality effect on ${combatant.name} failed:`, err?.message ?? err);
      result = { performed: false };
    }
    if (!result?.performed) {
      try {
        const ids = (created ?? []).map((d) => d?.id).filter(Boolean);
        if (ids.length) await actor.deleteEmbeddedDocuments("Item", ids);
      } catch (err) {
        console.warn(`${TAG} could not take back the effect after a failed heal:`, err?.message ?? err);
      }
      return noop;
    }
    let kept = "";
    try {
      await actor.deleteEmbeddedDocuments("Item", [piece.id]);
    } catch (err) {
      console.warn(`${TAG} could not delete the eaten produce:`, err?.message ?? err);
      kept = " (the produce item could not be removed: delete it by hand)";
    }
    const full = `full for 10 minutes: resistance ${resistanceFor(flag.level)} to void damage, no other produce${kept}`;
    const text = hurt
      ? `Fresh Produce: ${combatant.name} (void-healed) eats the produce and takes ${result.damage ?? 0} vitality damage; ${full}.`
      : `Fresh Produce: ${combatant.name} eats the produce and regains ${result.healed ?? 0} HP (vitality healing); ${full}.`;
    post(`<p>${esc(text)}</p>`);
    return { performed: true, attacks: 0, text, tone: hurt ? "neutral" : result.healed > 0 ? "success" : "neutral" };
  } catch (err) {
    console.warn(`${TAG} eating the produce failed:`, err?.message ?? err);
    return noop;
  }
}

/** Deletes the produce that has withered: the grower's older-round pieces (`growerId` + `round`), and/or every piece grown in `combatId`.
 * Returns how many were deleted. Never throws. The caller gates on the active GM. */
export async function witherProduce(combat, { growerId = null, round = null, combatId = null } = {}) {
  let count = 0;
  try {
    const seen = new Set();
    const names = [];
    for (const c of Array.from(combat?.combatants ?? [])) {
      const actor = c?.actor;
      if (!actor || seen.has(actor)) continue;
      seen.add(actor);
      const gone = itemsOfType(actor, "consumable").filter((i) => (growerId && isWithered(i, { growerId, round })) || (combatId && producedInCombat(i, combatId)));
      if (!gone.length) continue;
      try {
        await actor.deleteEmbeddedDocuments("Item", gone.map((i) => i.id));
        count += gone.length;
        names.push(actor.name ?? c.name ?? "a creature");
      } catch (err) {
        console.error(`${TAG} withering the produce on ${actor.name ?? "a creature"} failed:`, err?.message ?? err);
      }
    }
    if (count) post(`<p>Fresh Produce withers away (${esc(names.join(", "))}).</p>`);
  } catch (err) {
    console.error(`${TAG} withering failed:`, err?.message ?? err);
  }
  return count;
}

/** createChatMessage (active GM only): the system's use card of a flagged piece a player ate from the sheet applies Effect: Fresh Produce to
 * the speaker's actor unless it already has one. Best effort: the card must name the item (`flags.pf2e.origin.uuid`). Never throws. */
export async function handleProduceUse(message, deps = {}) {
  try {
    if (!deps.isActiveGM?.()) return;
    if (message?.flags?.[MODULE_ID]?.[PRODUCE_CARD_FLAG]) return;
    const uuid = message?.flags?.pf2e?.origin?.uuid;
    if (typeof uuid !== "string" || !uuid) return;
    const actor = deps.actorOf?.(message);
    if (!actor || isFull(actor)) return;
    const piece = await (deps.fromUuid ?? globalThis.fromUuid)(uuid);
    if (!isProduce(piece)) return;
    const source = await fullEffectSource(actor, produceFlag(piece));
    if (!source) return;
    await actor.createEmbeddedDocuments("Item", [source]);
  } catch (err) {
    console.warn(`${TAG} applying Effect: Fresh Produce for a player's use failed:`, err?.message ?? err);
  }
}

/** Registers the hooks (called from module.mjs's safeRegister): the grower's turn start and the combat's end wither produce; the use card is read. */
export function registerFreshProduceHooks(Hooks, deps) {
  Hooks.on("pf2e.startTurn", async function freshProduceStartTurn(combatant) {
    if (!deps.isActiveGM?.()) return;
    const combat = combatant?.encounter ?? combatant?.combat ?? combatant?.parent ?? null;
    const growerId = combatant?.actor?.id;
    if (!combat || !growerId) return;
    await witherProduce(combat, { growerId, round: combat.round });
  });
  Hooks.on("deleteCombat", async function freshProduceCombatEnd(combat) {
    if (!deps.isActiveGM?.() || !combat?.id) return;
    // RAW the produce withers at the start of its grower's next turn. Out of combat there are no turns, only the world clock (a round is 6
    // seconds), so by the time a combat has ended any produce left uneaten has withered by the clock: deleting it here is the same outcome
    // as the text, not an extra rule.
    await witherProduce(combat, { combatId: combat.id });
  });
  Hooks.on("createChatMessage", function freshProduceUse(message) {
    return handleProduceUse(message, deps);
  });
}

