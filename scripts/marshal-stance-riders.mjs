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
  whisperGm: (content, flags) => globalThis.ChatMessage?.create?.({ content, ...(flags ? { flags } : {}), whisper: globalThis.ChatMessage.getWhisperRecipients?.("GM")?.map((u) => u.id) }),
  markCardSpent: async (message) => { await message?.update?.({ [`flags.${MODULE_ID}.${STRATEGIST_CARD_FLAG}.spent`]: true }); },
  notify: (text) => globalThis.ui?.notifications?.warn?.(text),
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

/**
 * The mark's slug. pf2e's TokenMark rule element runs its `slug` through a SlugField (lower-case, hyphenated) and, at item creation, throws
 * "Unexpected rule element passed" unless the cleaned slug equals the one in the rule source. A token id is mixed case, so the id must be
 * slugified here, the same way, or every mark creation fails (#3326, live).
 */
export const markSlug = (targetTokenUuid) => `strategist-${String(targetTokenUuid).split(".").pop()}`.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "");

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

/**
 * Marks `target` for the marshal and the allies its aura covers: the once-per-marshal-turn counter, one per-attacker Off-Guard effect each, and
 * the announcement. The one code path of the automatic rider and of the GM's button (#3326). Returns true when a mark was created, false when the
 * marshal already marked this turn or nothing could be created. Throws only what the document writes throw (callers catch).
 */
async function markStrategistTarget(combat, marshal, target, targetUuid, d) {
  const counters = combat.getFlag(MODULE_ID, STRATEGIST_FLAG) ?? {};
  const key = turnKey(combat);
  if (counters[marshal.id] === key) return false;
  const marshalUuid = marshal.actor?.uuid;
  const covered = combatantAllies(combat, marshal).filter((a) => effectsOf(a.actor).some((e) => isStrategistEffect(e) && e.flags?.pf2e?.aura?.origin === marshalUuid));
  const targetName = target.name ?? target.actor?.name ?? "The enemy";
  let created = 0;
  const madeDocs = [];
  try {
    for (const recipient of [marshal, ...covered]) {
      const source = strategistSource({ marshal, targetTokenUuid: targetUuid, targetName, recipientName: recipient.name ?? recipient.actor?.name ?? "an ally" });
      const made = await recipient.actor.createEmbeddedDocuments("Item", [source]);
      if (made?.length) {
        created++;
        madeDocs.push({ actor: recipient.actor, effect: made[0] });
      }
    }
  } catch (err) {
    // a failed creation takes back the marks already made and leaves the once-per-turn counter unspent, so the GM can retry (#3326)
    await deleteMarks(madeDocs);
    throw err;
  }
  if (!created) return false;
  // the once-per-turn counter is spent only now that a mark exists
  await combat.setFlag(MODULE_ID, STRATEGIST_FLAG, { ...(combat.getFlag(MODULE_ID, STRATEGIST_FLAG) ?? {}), [marshal.id]: key });
  await d.post(`<p>${esc(targetName)} is Off-Guard to the next attack by ${esc(marshal.name ?? marshal.actor?.name)} or an ally in the aura (Strategist Stance); an ally who is outside the aura now, or enters it later, is not covered.</p>`);
  return true;
}

const escAttr = (v) => esc(v).replace(/"/g, "&quot;");
export const STRATEGIST_CARD_FLAG = "strategistCard";

/**
 * A secret Recall Knowledge has no outcome and no target (the GM sets success): one GM-only card with a button per living hostile creature of the
 * combat, "Recall succeeded against <name>". The roll's own message id is the idempotency key (the caller's `firstTime`). True when posted.
 */
async function postRecallCard(message, combat, marshal, opponents, d) {
  const targets = opponents.filter((o) => o.token?.uuid).map((o) => ({ tokenUuid: o.token.uuid, name: o.name ?? o.actor?.name ?? "Enemy" }));
  if (!targets.length) {
    await d.whisperGm("<p>Strategist Stance: no hostile creature to mark for this Recall Knowledge.</p>");
    return false;
  }
  const marshalName = esc(marshal.name ?? marshal.actor?.name ?? "The marshal");
  const buttons = targets.map((t) => `<button type="button" data-strategist-target="${escAttr(t.tokenUuid)}">Recall succeeded against ${esc(t.name)}</button>`).join("");
  const content = `<p>${marshalName} rolled a secret Recall Knowledge in Strategist Stance. If it succeeded, choose the enemy it was about (once per turn):</p><div class="pf2e-dc-strategist-card">${buttons}</div>`;
  await d.whisperGm(content, { [MODULE_ID]: { [STRATEGIST_CARD_FLAG]: { combatId: combat.id, marshalCombatantId: marshal.id, sourceMessageId: message.id ?? null, targets, spent: false } } });
  return true;
}

const cardSpent = new Set();

/**
 * The GM's button: marks the chosen enemy through the same path as the automatic rider. Active GM only, once per card (the message flag and an
 * in-process set), re-reading the combat and the marshal at click time. Returns "marked" | "already" | "failed" | "refused". Never throws.
 */
export async function chooseStrategistTarget(message, tokenUuid, deps = {}) {
  const d = { ...defaultDeps(), ...deps };
  // #3326: a click that does nothing must say why (a live click once produced no sign at all), so every non-mark outcome tells the GM
  const say = (text) => { try { d.notify?.(text); } catch { /* a notification failure never hides the result */ } };
  let spentKey = null;
  try {
    if (!d.isGm()) {
      say("Strategist mark: only the active GM can choose the enemy.");
      return "refused";
    }
    const card = message?.flags?.[MODULE_ID]?.[STRATEGIST_CARD_FLAG];
    if (!card) {
      say("Strategist mark: this card carries no Strategist record (its flag is missing).");
      return "refused";
    }
    if (!card.targets?.some((t) => t.tokenUuid === tokenUuid)) {
      say("Strategist mark: that enemy is not one of this card's targets.");
      return "refused";
    }
    spentKey = message.id ?? `${card.combatId}:${card.sourceMessageId}`;
    if (card.spent || cardSpent.has(spentKey)) {
      say("Strategist mark: this card has already been used.");
      return "already";
    }
    cardSpent.add(spentKey);
    const combat = d.combats().find((c) => c.id === card.combatId);
    const marshal = combat ? Array.from(combat.combatants ?? []).find((c) => c.id === card.marshalCombatantId) : null;
    const target = combat && marshal ? combatantOpponents(combat, marshal).find((o) => o.token?.uuid === tokenUuid) : null;
    if (!combat || !marshal || !target || !holdsStrategist(marshal.actor)) {
      cardSpent.delete(spentKey);
      say(`Strategist mark: no mark made because ${!combat ? "the combat is gone" : !marshal ? "the marshal is not a combatant of it" : !target ? "that enemy is no longer a valid target" : "the marshal no longer holds Strategist Stance"}.`);
      return "failed";
    }
    const done = await markStrategistTarget(combat, marshal, target, tokenUuid, d);
    if (!done) {
      cardSpent.delete(spentKey);
      say("Strategist mark: no mark made (already marked this turn, or the stance's marks could not be created).");
      return "failed";
    }
    await d.markCardSpent?.(message, tokenUuid);
    return "marked";
  } catch (err) {
    console.error(`${MODULE_ID} | #3326: the Strategist Recall button failed:`, err?.message);
    if (spentKey && !message?.flags?.[MODULE_ID]?.[STRATEGIST_CARD_FLAG]?.spent) cardSpent.delete(spentKey); // a throw before the mark exists leaves the card usable
    say(`Strategist mark: the button failed (${err?.message ?? "see the console"}); nothing was spent, you can click again.`);
    return "failed";
  }
}

const BOUND = new WeakSet();

/**
 * renderChatMessageHTML: binds the card's buttons (GM only; a player never sees them). deps as `chooseStrategistTarget`.
 * The click is delegated from the message's root element (not bound on each button) so a re-render or a script that replaces the card's inner
 * markup after this hook cannot leave the buttons dead (#3326: a live click did nothing). Every outcome but a mark notifies the GM with its reason.
 */
export function bindStrategistCard(message, html, deps = {}) {
  const card = message?.flags?.[MODULE_ID]?.[STRATEGIST_CARD_FLAG];
  if (!card) return;
  const root = html?.querySelectorAll ? html : html?.[0];
  if (!root?.querySelectorAll) return;
  const buttons = () => Array.from(root.querySelectorAll("[data-strategist-target]"));
  const gm = (deps.isGm ?? isActiveGmClient)();
  if (!gm) {
    for (const b of buttons()) b.remove?.();
    return;
  }
  if (card.spent) for (const b of buttons()) b.disabled = true;
  if (BOUND.has(root)) return;
  BOUND.add(root);
  root.addEventListener("click", async (event) => {
    const button = event?.target?.closest?.("[data-strategist-target]");
    if (!button) return;
    event.preventDefault?.();
    if (button.disabled) return;
    const result = await chooseStrategistTarget(message, button.dataset?.strategistTarget ?? button.getAttribute?.("data-strategist-target"), { notify: defaultNotify, ...deps });
    if (result === "marked") for (const b of buttons()) b.disabled = true;
  });
}

const defaultNotify = (text) => globalThis.ui?.notifications?.warn?.(text);

/** Strategist's recall rider. True when marks were created. Never throws. */
export async function onStrategistRecall(message, deps = {}) {
  try {
    const d = { ...defaultDeps(), ...deps };
    if (!d.isGm()) return false;
    if (!isRecallKnowledgeCard(message)) return false;
    const outcome = message.flags.pf2e.context.outcome;
    // A secret check (the system's own Recall Knowledge is whispered to the GM) carries no outcome and no DC: the GM decides whether it succeeded (#3326).
    const secret = outcome == null;
    if (!secret && outcome !== "success" && outcome !== "criticalSuccess") return false;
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
    if (secret) return await postRecallCard(message, combat, marshal, opponents, d);
    const targetUuid = recallTarget(message, { authorTargets: d.authorTargets, isHostile: (u) => opponents.some((o) => o.token?.uuid === u) });
    if (!targetUuid) {
      await d.whisperGm("<p>Strategist Stance: no single Recall Knowledge target, mark it by hand.</p>");
      return false;
    }
    const target = opponents.find((o) => o.token?.uuid === targetUuid);
    if (!target) return false;
    return markStrategistTarget(combat, marshal, target, targetUuid, d);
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
  Hooks.on("renderChatMessageHTML", (message, html) => bindStrategistCard(message, html, defaultDeps()));
}
