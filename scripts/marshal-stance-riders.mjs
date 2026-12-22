/**
 * #3326: the two Marshal stance riders pf2e leaves as text (pf2e 8.7.2, Marshal's Aura stances).
 *
 * Devrin's Cunning Stance: "... when you or an ally in your aura hits an off-guard creature with a Strike, that creature can't use
 * reactions until the start of its next turn." This module reads the attack card's own `target:condition:off-guard` roll option and
 * locks the victim's reaction for the round (`markReactionUsed`).
 *
 * Strategist Stance: "When you or an ally in your aura succeeds at a check to Recall Knowledge about an enemy, that enemy is off-guard to the
 * next attack by you or an ally in your aura" (once per turn). The module builds one per-attacker Off-Guard effect (the `executeTargetEffectFeat`
 * shape, #947: a TokenMark plus an EphemeralEffect predicated on the mark) on the marshal and on each ally whose aura copy came from the marshal,
 * and deletes them all on the first attack against that enemy by a holder, when the marshal leaves the stance, or at combat end.
 *
 * Never imports dungeon-combat.mjs (#2388). Both riders run on the active GM client only, once per chat message id.
 */
import { isStrikeAttackContext, isActiveGmClient, combatantAllies, RECALL_TARGET_OPTION } from "./combat-primitives.mjs";
import { markReactionUsed, isModuleCombat, combatantOpponents } from "./combat-leaves.mjs";
import { isRecallKnowledgeCard } from "./monster-hunter.mjs";
import { OFF_GUARD_CONDITION_UUID } from "./feat-action-shapes.mjs";
import { findCombatantForSpeaker } from "./save-speaker-combatant.mjs";
import { combatantForTokenId } from "./troop-combatants.mjs";

export const MODULE_ID = "pf2e-dungeon-crawl";

export { RECALL_TARGET_OPTION };
export const STRATEGIST = Object.freeze({ effectSlug: "effect-strategist-stance", effectName: "Effect: Strategist Stance", stanceName: "Stance: Strategist Stance" });
export const STRATEGIST_FLAG = "marshalStrategist";
export const DEVRINS = Object.freeze({ effectSlug: "effect-devrins-cunning-stance", effectName: "Effect: Devrin's Cunning Stance", stanceName: "Stance: Devrin's Cunning Stance" });

const esc = (s) => String(s ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
const itemsOfType = (actor, type) => (Array.isArray(actor?.itemTypes?.[type]) ? actor.itemTypes[type] : Array.from(actor?.items ?? []).filter((i) => i?.type === type));
const slugOf = (item) => item?.system?.slug ?? item?.slug ?? String(item?.name ?? "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");

/** The marshal's aura item is named `Stance: <name> (Critical Success)` live (the degree rides in the name), so the stance item is matched by prefix. */
const isStanceItem = (item, stanceName) => typeof item?.name === "string" && (item.name === stanceName || item.name.startsWith(`${stanceName} (`));

/** True when `actor` carries the Devrin's Cunning Stance effect (an aura-granted copy) or holds the stance itself. Slug or name; the pack JSON has no `system.slug`. */
export function holdsDevrins(actor) {
  const effect = itemsOfType(actor, "effect").some((e) => slugOf(e) === DEVRINS.effectSlug || e?.name === DEVRINS.effectName);
  if (effect) return true;
  return Array.from(actor?.items ?? []).some((i) => isStanceItem(i, DEVRINS.stanceName));
}

/** `{ victimTokenId }` for a Strike that hit (success or critical success) a target the card saw Off-Guard, else null. The options are an Array on a created message. */
export function devrinsTrigger(message) {
  const context = message?.flags?.pf2e?.context;
  if (context?.type !== "attack-roll" || !isStrikeAttackContext(context)) return null;
  if (context.outcome !== "success" && context.outcome !== "criticalSuccess") return null;
  const options = context.options;
  const has = Array.isArray(options) ? options.includes("target:condition:off-guard") : options instanceof Set && options.has("target:condition:off-guard");
  if (!has) return null;
  const victimTokenId = String(context.target?.token ?? "").split(".").pop();
  return victimTokenId ? { victimTokenId } : null;
}

const processed = new Set();
/** Marks `id` processed; false when it already was (a message is handled once). */
const firstTime = (id) => {
  if (!id) return true;
  if (processed.has(id)) return false;
  processed.add(id);
  return true;
};

function defaultDeps() {
  return {
  isGm: () => isActiveGmClient(),
  markReactionUsed,
  post: (content) => globalThis.ChatMessage?.create?.({ content }),
  whisperGm: (content) => globalThis.ChatMessage?.create?.({ content, whisper: globalThis.ChatMessage.getWhisperRecipients?.("GM")?.map((u) => u.id) }),
  combats: () => Array.from(globalThis.game?.combats?.contents ?? []),
  authorTargets: (message) => Array.from(message?.author?.targets ?? []).map((t) => t?.document?.uuid).filter(Boolean),
  // the actor that rolled: the token's actor (unlinked NPCs), else the world actor
  speakerActor: (speaker) => globalThis.game?.scenes?.get?.(speaker?.scene)?.tokens?.get?.(speaker?.token)?.actor ?? globalThis.game?.actors?.get?.(speaker?.actor) ?? null,
  };
}

/** Devrin's rider. True when a reaction was locked. Never throws. */
export async function onDevrinsAttack(message, deps = {}) {
  try {
    const d = { ...defaultDeps(), ...deps };
    if (!d.isGm()) return false;
    const trigger = devrinsTrigger(message);
    if (!trigger) return false;
    const sceneId = message.speaker?.scene;
    const combat = d.combats().find((c) => c.scene?.id === sceneId && isModuleCombat(c));
    if (!combat) return false;
    const attacker = findCombatantForSpeaker(message.speaker, [combat])?.combatant ?? null; // #3154: no speaker.token for an unlinked NPC
    if (!attacker || !holdsDevrins(attacker.actor)) return false;
    if (!firstTime(message.id)) return false;
    const victim = combatantForTokenId(combat, trigger.victimTokenId);
    if (!victim || victim.isDefeated) return false;
    const name = esc(victim.name ?? victim.actor?.name ?? "The enemy");
    if (victim.actor?.type === "character") {
      await d.whisperGm(`<p>${name} was struck while Off-Guard (Devrin's Cunning Stance): it cannot use reactions until the start of its next turn.</p>`);
      return false;
    }
    await d.markReactionUsed(combat, victim.id, combat.round);
    await d.post(`<p>${name} struck while Off-Guard: no reactions until the start of its next turn (Devrin's Cunning Stance).</p>`);
    return true;
  } catch (err) {
    console.error(`${MODULE_ID} | #3326: Devrin's Cunning Stance rider failed:`, err?.message);
    return false;
  }
}

const isAuraCopy = (item) => !!item?.flags?.pf2e?.aura;
const effectsOf = (actor) => itemsOfType(actor, "effect");
const isStrategistEffect = (e) => slugOf(e) === STRATEGIST.effectSlug || e?.name === STRATEGIST.effectName;

/** True when `actor` is a marshal in Strategist Stance: the stance item itself, or its own (not aura-granted) stance effect. An ally's aura copy does not make it a marshal. */
export function holdsStrategist(actor) {
  if (Array.from(actor?.items ?? []).some((i) => isStanceItem(i, STRATEGIST.stanceName))) return true;
  // live: the marshal also holds the effect through its own aura (flags.pf2e.aura.origin = its own uuid); an ally's copy has the marshal's uuid
  return effectsOf(actor).some((e) => isStrategistEffect(e) && (!isAuraCopy(e) || e.flags.pf2e.aura.origin === actor?.uuid));
}

/** `"<round>:<turn>"`: the once-per-turn key of the combat's current turn. */
export const turnKey = (combat) => `${combat?.round ?? 0}:${combat?.turn ?? 0}`;

/**
 * The token uuid a Recall Knowledge card was about. Live (v0.134.343) `context.target` is null, so in order: the context target; the
 * `RECALL_TARGET_OPTION` suffix the module's own check carries; the author's current targets when exactly one is hostile (`deps.authorTargets(message)`
 * returns token uuids, `deps.isHostile(uuid)` filters). Null when none of them says.
 */
export function recallTarget(message, deps = {}) {
  const context = message?.flags?.pf2e?.context;
  if (context?.target?.token) return String(context.target.token);
  const prefix = `${RECALL_TARGET_OPTION}:`;
  const marker = Array.from(context?.options ?? []).find((o) => typeof o === "string" && o.startsWith(prefix));
  if (marker) return marker.slice(prefix.length);
  const targets = (deps.authorTargets?.(message) ?? []).filter((u) => (deps.isHostile ? deps.isHostile(u) : true));
  return targets.length === 1 ? targets[0] : null;
}

const markSlug = (targetTokenUuid) => `strategist-${String(targetTokenUuid).split(".").pop()}`;

/** The effect source of one recipient's mark: Off-Guard to that actor's attack rolls against the target while the TokenMark holds. */
export function strategistSource({ marshal, targetTokenUuid, targetName, recipientName }) {
  const slug = markSlug(targetTokenUuid);
  const marshalActor = marshal.actor;
  return {
    name: `Strategist Stance: ${targetName} Off-Guard`,
    type: "effect",
    img: "icons/svg/downgrade.svg",
    system: {
      slug: `effect-${slug}`,
      description: { value: `<p>${esc(targetName)} is off-guard to ${esc(recipientName)}'s next attack (Strategist Stance, ${esc(marshalActor?.name)}).</p>` },
      duration: { value: -1, unit: "unlimited", expiry: null, sustained: false },
      level: { value: marshalActor?.level ?? 0 },
      rules: [
        { key: "TokenMark", slug, uuid: targetTokenUuid },
        { key: "EphemeralEffect", affects: "target", selectors: ["attack-roll"], uuid: OFF_GUARD_CONDITION_UUID, predicate: [`self:mark:${slug}`] },
      ],
      tokenIcon: { show: true },
      traits: { value: [] },
      context: { origin: { actor: marshalActor?.uuid ?? null, token: marshal.token?.uuid ?? null, item: null, spellcasting: null, rollOptions: [] }, target: { actor: marshalActor?.uuid ?? null, token: marshal.token?.uuid ?? null }, roll: null },
    },
    flags: { [MODULE_ID]: { [STRATEGIST_FLAG]: { marshalCombatantId: marshal.id, marshalActorUuid: marshalActor?.uuid ?? null, targetTokenUuid }, endsWithCombat: true } },
  };
}

/** Every Strategist mark effect on the combat's actors: `{ actor, effect, record }`. */
function allMarks(combat) {
  const out = [];
  for (const c of Array.from(combat?.combatants ?? [])) {
    for (const effect of effectsOf(c.actor)) {
      const record = effect?.flags?.[MODULE_ID]?.[STRATEGIST_FLAG];
      if (record) out.push({ actor: c.actor, effect, record });
    }
  }
  return out;
}

async function deleteMarks(marks) {
  for (const { actor, effect } of marks) {
    try {
      if (effect?.id) await actor.deleteEmbeddedDocuments("Item", [effect.id]);
    } catch (err) {
      console.warn(`${MODULE_ID} | #3326: removing a Strategist mark failed:`, err?.message);
    }
  }
}

/**
 * The first attack against `victimTokenUuid` by the marshal or by an ally holding a mark against it spends the marks: every mark on that
 * target is deleted. An attack by a stranger, or against another creature, deletes nothing. Returns the number deleted.
 */
export async function consumeStrategist(combat, attackerCombatantId, victimTokenUuid) {
  if (!attackerCombatantId || !victimTokenUuid) return 0;
  const attacker = Array.from(combat?.combatants ?? []).find((c) => c.id === attackerCombatantId);
  if (!attacker) return 0;
  const marks = allMarks(combat).filter((m) => m.record.targetTokenUuid === victimTokenUuid);
  if (!marks.some((m) => m.actor === attacker.actor || m.actor?.uuid === attacker.actor?.uuid)) return 0;
  await deleteMarks(marks);
  return marks.length;
}

/** Strategist's recall rider. True when marks were created. Never throws. */
export async function onStrategistRecall(message, deps = {}) {
  try {
    const d = { ...defaultDeps(), ...deps };
    if (!d.isGm()) return false;
    if (!isRecallKnowledgeCard(message)) return false;
    const outcome = message.flags.pf2e.context.outcome;
    if (outcome !== "success" && outcome !== "criticalSuccess") return false;
    const combat = d.combats().find((c) => c.scene?.id === message.speaker?.scene && isModuleCombat(c));
    const marshal = combat ? (findCombatantForSpeaker(message.speaker, [combat])?.combatant ?? null) : null;
    if (!marshal || !holdsStrategist(marshal.actor)) {
      // The roller is in Strategist Stance but the rider cannot run: say why (once per card), so a live miss is not silent. Anyone else's card stays quiet.
      const roller = d.speakerActor?.(message.speaker);
      if (roller && holdsStrategist(roller) && firstTime(`strategist-why:${message.id}`)) {
        const why = !combat ? "there is no module combat on this scene" : !marshal ? "the roller is not a combatant of that combat" : "the combatant's actor does not hold the stance";
        await d.whisperGm(`<p>Strategist Stance: the Recall Knowledge success made no mark because ${esc(why)}.</p>`);
      }
      return false;
    }
    if (!firstTime(`strategist:${message.id}`)) return false;
    const opponents = combatantOpponents(combat, marshal);
    const targetUuid = recallTarget(message, { authorTargets: d.authorTargets, isHostile: (u) => opponents.some((o) => o.token?.uuid === u) });
    if (!targetUuid) {
      await d.whisperGm("<p>Strategist Stance: no single Recall Knowledge target, mark it by hand.</p>");
      return false;
    }
    const target = opponents.find((o) => o.token?.uuid === targetUuid);
    if (!target) return false;
    const counters = combat.getFlag(MODULE_ID, STRATEGIST_FLAG) ?? {};
    const key = turnKey(combat);
    if (counters[marshal.id] === key) return false;
    await combat.setFlag(MODULE_ID, STRATEGIST_FLAG, { ...counters, [marshal.id]: key });
    const marshalUuid = marshal.actor?.uuid;
    const covered = combatantAllies(combat, marshal).filter((a) => effectsOf(a.actor).some((e) => isStrategistEffect(e) && e.flags?.pf2e?.aura?.origin === marshalUuid));
    const targetName = target.name ?? target.actor?.name ?? "The enemy";
    let created = 0;
    for (const recipient of [marshal, ...covered]) {
      const source = strategistSource({ marshal, targetTokenUuid: targetUuid, targetName, recipientName: recipient.name ?? recipient.actor?.name ?? "an ally" });
      const made = await recipient.actor.createEmbeddedDocuments("Item", [source]);
      if (made?.length) created++;
    }
    if (!created) return false;
    await d.post(`<p>${esc(targetName)} is Off-Guard to the next attack by ${esc(marshal.name ?? marshal.actor?.name)} or an ally in the aura (Strategist Stance); an ally who is outside the aura now, or enters it later, is not covered.</p>`);
    return true;
  } catch (err) {
    console.error(`${MODULE_ID} | #3326: Strategist Stance rider failed:`, err?.message);
    return false;
  }
}

/** Any attack-roll card: the first attack on a marked enemy by a holder spends the marks. Never throws. */
export async function onAttackSpendsStrategist(message, deps = {}) {
  try {
    const d = { ...defaultDeps(), ...deps };
    if (!d.isGm()) return false;
    const context = message?.flags?.pf2e?.context;
    if (context?.type !== "attack-roll" || !context.target?.token) return false;
    const combat = d.combats().find((c) => c.scene?.id === message.speaker?.scene && isModuleCombat(c));
    if (!combat) return false;
    const attacker = findCombatantForSpeaker(message.speaker, [combat])?.combatant ?? null;
    if (!attacker) return false;
    return (await consumeStrategist(combat, attacker.id, String(context.target.token))) > 0;
  } catch (err) {
    console.error(`${MODULE_ID} | #3326: spending Strategist marks failed:`, err?.message);
    return false;
  }
}

/** The marshal left the stance (its stance item or effect was deleted): every mark it made goes. Never throws. */
export async function onStanceItemDeleted(item, deps = {}) {
  try {
    const d = { ...defaultDeps(), ...deps };
    if (!d.isGm()) return false;
    if (!(isStanceItem(item, STRATEGIST.stanceName) || item?.name === STRATEGIST.effectName)) return false;
    const actor = item.parent ?? item.actor;
    if (!actor || holdsStrategist(actor)) return false;
    const combat = d.combats().find((c) => isModuleCombat(c) && Array.from(c.combatants ?? []).some((x) => x.actor === actor || x.actor?.uuid === actor.uuid));
    if (!combat) return false;
    const marks = allMarks(combat).filter((m) => m.record.marshalActorUuid === actor.uuid);
    await deleteMarks(marks);
    return marks.length > 0;
  } catch (err) {
    console.error(`${MODULE_ID} | #3326: ending Strategist marks failed:`, err?.message);
    return false;
  }
}

export function registerMarshalStanceHooks() {
  Hooks.on("createChatMessage", async (message) => {
    await onDevrinsAttack(message);
    await onStrategistRecall(message);
    await onAttackSpendsStrategist(message);
  });
  Hooks.on("deleteItem", (item) => onStanceItemDeleted(item));
}
