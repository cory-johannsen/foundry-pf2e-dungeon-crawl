/**
 * #3985: We Are One (Beast Lord, level 14): "You and your united companion can share each other's spaces. When you do so, both you and your
 * united companion provide Lesser Cover to one another. You and your united companion also count as being adjacent to one another when sharing
 * each other's spaces. A target is automatically Off-Guard against the first Strike each round each of you and your united companion make while
 * sharing one another's spaces; this benefit also applies if you are mounted on your united companion."
 *
 * Leaf: no dungeon-combat.mjs import. The pair record, `sharingSpace`, auto-pairing, the occupancy partner list, the cover flag and the Off-Guard
 * wrapper live here; the shared files carry one-line calls.
 *
 * Live shapes (pf2e 8.7.2, read from the system and the packs, not recalled):
 *  - pf2e has no `actor.companions`; an animal companion is an NPC actor with traits `[animal, minion]` (a plain Array). Beast Lord Dedication has
 *    `rules: []`, so "the united companion" is recorded nowhere by the system: this module records it.
 *  - the pair record is the actor flag `unitedCompanion = { actorId, tokenId }` on BOTH actors; unlinked duplicates share `actor.id`, so a reader
 *    prefers `tokenId` (`pointsAt`).
 *  - the feat carries a toggleable RollOption `we-are-one` (domain `strike-attack-roll`) and an EphemeralEffect Off-Guard predicated on it. The
 *    companion has no feat item, so it gets a module-owned effect (flag `unitedCompanionEffect`) with the same two rules, copied from the pack
 *    pin data/united-companion-we-are-one.json (tools/gen-we-are-one-pin.mjs writes it; a test checks it against the pack).
 *  - READING (recorded here and in the PR): the benefit is spent on the ATTEMPT, whatever the degree. The text says "the first Strike each round
 *    each of you ... make", with no hit condition (unlike Mark for Death's "first time ... hits"), so a miss spends it and #3352's hit-gated rows
 *    are untouched. A Strike made while NOT sharing space spends nothing.
 *  - flags on an unlinked token's synthetic actor are cleared with clearFlag, never unsetFlag (#3517).
 */
import { footprint, overlaps } from "./placement.mjs";
import { mountPartnerIds } from "./mount.mjs";
import { clearFlag } from "./clear-flag.mjs";
import { descriptionHash } from "./npc-prose-table.mjs";

export const MODULE_ID = "pf2e-dungeon-crawl";
export const UNITED_FLAG = "unitedCompanion";
export const EFFECT_FLAG = "unitedCompanionEffect";
export const USED_FLAG = "weAreOneUsed";
export const FEAT_SLUG = "we-are-one";
export const BEAST_LORD_SLUG = "beast-lord-dedication";
export const TOGGLE_DOMAIN = "strike-attack-roll";
export const TOGGLE_OPTION = "we-are-one";
export const EFFECT_NAME = "We Are One (united companion)";

const isStr = (v) => typeof v === "string" && v.length > 0;
const listOf = (c) => {
  try {
    return Array.from(c?.contents ?? c ?? []);
  } catch {
    return [];
  }
};
const flagOf = (doc, key) => {
  try {
    return doc?.getFlag?.(MODULE_ID, key) ?? doc?.flags?.[MODULE_ID]?.[key];
  } catch {
    return undefined;
  }
};

// --- the pinned feat data -----------------------------------------------------------------------------------------------------------------

let PIN_CACHE = null;

/** The pinned We Are One data (name, itemId, descriptionHash, rules), or null. Never rejects; a failure is not cached. */
export async function loadWeAreOnePin() {
  if (PIN_CACHE) return PIN_CACHE;
  try {
    const res = await fetch(`modules/${MODULE_ID}/data/united-companion-we-are-one.json`);
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const raw = await res.json();
    if (!isStr(raw?.descriptionHash) || !Array.isArray(raw?.rules) || !raw.rules.length) throw new Error("malformed pin");
    PIN_CACHE = raw;
    return raw;
  } catch (err) {
    console.error(`${MODULE_ID} | #3985: We Are One pin unavailable:`, err?.message ?? err);
    return null;
  }
}
/** Test seam: replaces (or clears, with null) the cached pin. */
export function setWeAreOnePin(pin) {
  PIN_CACHE = pin;
}

// --- the pair record ----------------------------------------------------------------------------------------------------------------------

/** The partner recorded on `actor`: `{ actorId, tokenId|null }`, or null. */
export function pairOf(actor) {
  const v = flagOf(actor, UNITED_FLAG);
  return isStr(v?.actorId) ? { actorId: v.actorId, tokenId: isStr(v.tokenId) ? v.tokenId : null } : null;
}

/** Whether `pair` names `token` (a token document or a combatant's token): the token id when recorded, else the actor id. */
function pointsAt(pair, token) {
  if (!pair || !token) return false;
  if (pair.tokenId) return token.id === pair.tokenId;
  return (token.actor?.id ?? null) === pair.actorId;
}

const tokenOfCombatant = (combat, c) => c?.token ?? listOf(combat?.scene?.tokens).find((t) => t.id === c?.tokenId) ?? null;

/** Both flags point at each other (a half-cleaned pair is not united). */
function united(combat, a, b) {
  const ta = tokenOfCombatant(combat, a);
  const tb = tokenOfCombatant(combat, b);
  return pointsAt(pairOf(a?.actor), tb) && pointsAt(pairOf(b?.actor), ta);
}

const hasFeat = (actor, slug) => listOf(actor?.items).some((i) => i?.type === "feat" && i.slug === slug);
export const hasWeAreOne = (actor) => hasFeat(actor, FEAT_SLUG);

/** The combatant ids a mover may share a space with because they are its united partner (empty when it has none). */
export function unitedPartnerIds(combat, combatant) {
  try {
    const pair = pairOf(combatant?.actor);
    if (!pair) return [];
    return listOf(combat?.combatants)
      .filter((c) => c.id !== combatant.id && united(combat, combatant, c))
      .map((c) => c.id);
  } catch {
    return [];
  }
}

/**
 * Whether the united pair `a`, `b` (combatants) share a space: united AND (their footprints overlap OR one is mounted on the other). A mounted
 * rider is resized to the mount's footprint by mount.mjs, so the mount partner test only names the case the text spells out ("mounted on your
 * united companion").
 */
export function sharingSpace(combat, a, b) {
  try {
    if (!a?.actor || !b?.actor || a.id === b.id || !united(combat, a, b)) return false;
    if (mountPartnerIds(a).includes(b.id) || mountPartnerIds(b).includes(a.id)) return true;
    const grid = combat?.scene?.grid?.size ?? 100;
    const ta = tokenOfCombatant(combat, a);
    const tb = tokenOfCombatant(combat, b);
    return !!ta && !!tb && overlaps(footprint(ta, grid), footprint(tb, grid));
  } catch {
    return false;
  }
}

/**
 * #4077: the united partner of `combatant` found through its TOKEN on the scene, for a companion that has no combatant. pf2e refuses a Combatant for a
 * minion-trait actor (createEmbeddedDocuments("Combatant") returns []), and an animal companion is a minion, so `combat.combatants` never lists it. A scene
 * token counts when both pair flags point at each other (`united`'s test, read on tokens), it has no combatant in `combat` (a combatant is the other path's
 * business, defeat included), its footprint overlaps the combatant's, and its actor is not at 0 HP or dead. Returns a combatant-shaped stand-in
 * `{ id: <token id>, token, actor, tokenOnly: true }` (every consumer reads `.id` or its truthiness), or null.
 */
export const standInOf = (t) => ({ id: t.id, token: t, actor: t.actor, name: t.name ?? t.actor?.name ?? null, isDefeated: false, tokenOnly: true });

/**
 * #4113: the lord's combatant and the stand-in for `token`, a united companion's scene token that has no combatant (a hit on it reaches the reaction seam through this).
 * Null when `token` has a real combatant in `combat` (that path wins), when no living combatant's pair flag names this token AND the token's actor's flag names the
 * combatant's token back (the recorded `tokenId` decides: two unlinked tokens of one base actor share `actor.id`), or when the companion is at 0 HP or dead. Never throws.
 */
export function companionStandInFor(combat, token) {
  try {
    if (!token?.id || !token.actor) return null;
    const members = listOf(combat?.combatants);
    if (members.some((c) => (c.tokenId ?? c.token?.id) === token.id)) return null;
    const lord = unitedLordOf(combat, token);
    return lord ? { combatant: lord, standIn: standInOf(token) } : null;
  } catch {
    return null;
  }
}

/**
 * #4089: the living combatant whose united companion `token` is (the pair flags point at each other by the recorded `tokenId`, so two unlinked tokens of one base
 * actor are told apart), whether or not the token has a combatant of its own; null when the companion is at 0 HP or dead, or on any doubt. Never throws.
 */
export function unitedLordOf(combat, token) {
  try {
    if (!token?.id || !token.actor) return null;
    const hp = token.actor.system?.attributes?.hp?.value;
    if ((typeof hp === "number" && hp <= 0) || token.actor.statuses?.has?.("dead")) return null;
    const back = pairOf(token.actor);
    if (!back) return null;
    for (const lord of listOf(combat?.combatants)) {
      if (lord.isDefeated) continue;
      const own = tokenOfCombatant(combat, lord);
      if (!own || own.id === token.id) continue;
      if (pointsAt(pairOf(lord.actor), token) && pointsAt(back, own)) return lord;
    }
    return null;
  } catch {
    return null;
  }
}

function tokenOnlyPartnerOf(combat, combatant) {
  const own = tokenOfCombatant(combat, combatant);
  const pair = pairOf(combatant?.actor);
  if (!own || !pair) return null;
  const grid = combat?.scene?.grid?.size ?? 100;
  const withCombatant = new Set(listOf(combat?.combatants).map((c) => c.tokenId ?? c.token?.id));
  for (const t of listOf(combat?.scene?.tokens)) {
    if (!t || t.id === own.id || withCombatant.has(t.id) || !t.actor) continue;
    if (!pointsAt(pair, t) || !pointsAt(pairOf(t.actor), own)) continue;
    if (!overlaps(footprint(own, grid), footprint(t, grid))) continue;
    const hp = t.actor.system?.attributes?.hp?.value;
    if ((typeof hp === "number" && hp <= 0) || t.actor.statuses?.has?.("dead")) continue;
    return standInOf(t);
  }
  return null;
}

// --- #4015: "your united companion" for a stance that names it -------------------------------------------------------------------------------

/** The scene token `pair` names on `scene`: `{ token }`, `{ none: true }` or `{ many: true }` (the recorded token id when there is one, else the actor id when exactly one token matches). */
function companionTokenOn(scene, pair) {
  const tokens = listOf(scene?.tokens);
  if (pair.tokenId) {
    const t = tokens.find((x) => x?.id === pair.tokenId);
    return t ? { token: t } : { none: true };
  }
  const found = tokens.filter((x) => (x?.actor?.id ?? null) === pair.actorId);
  return found.length === 1 ? { token: found[0] } : found.length ? { many: true } : { none: true };
}

/** pf2e's measure ("Measuring Distance": the first diagonal 5 ft, the second 10 ft, ...) edge to edge between two tokens, in feet (the same math as combat-leaves' pf2eDistanceFeet, kept here so this leaf stays out of the combat import graph). */
function edgeDistanceFeet(a, b, gridSize, gridDistanceFt = 5) {
  const axis = (aPos, aSize, bPos, bSize) => {
    const aMin = aPos / gridSize;
    const bMin = bPos / gridSize;
    return Math.max(aMin - (bMin + (Math.max(bSize ?? 1, 1) - 1)), bMin - (aMin + (Math.max(aSize ?? 1, 1) - 1)), 0);
  };
  const dx = axis(a.x, a.width, b.x, b.width);
  const dy = axis(a.y, a.height, b.y, b.height);
  const diagonal = Math.min(dx, dy);
  return (Math.max(dx, dy) + Math.floor(diagonal / 2)) * gridDistanceFt;
}

/**
 * #4015: the united companion of `actor` for a stance that names it (Unified Stance). Reads the pair flag and finds the companion's TOKEN (it may have
 * no combatant: #4077), by the recorded `tokenId` first (an unlinked token's actor id is the base actor's, shared by every duplicate), else by
 * `actorId` when exactly one scene token matches. Both flags must point at each other and the two tokens must be different actors; otherwise the answer
 * is unreadable. `opts`: `ownToken` (the actor's own token; else the one scene token of that actor), `scenes` (every scene, to say "another scene").
 * Returns `{ ok: true, token, feet }` (edge-to-edge distance, pf2e diagonals), `{ ok: false, why }` (no pair recorded, another scene, dead, unconscious
 * or at 0 HP) or `{ ok: null }` (check it by hand). Never throws.
 */
export function unitedCompanionOf(actor, scene, opts = {}) {
  try {
    const pair = pairOf(actor);
    if (!pair) return { ok: false, why: "no united companion is recorded" };
    const own = opts.ownToken ?? (() => {
      const mine = listOf(scene?.tokens).filter((t) => (t?.actor?.id ?? null) === actor?.id);
      return mine.length === 1 ? mine[0] : null;
    })();
    if (!own) return { ok: null };
    if (pair.actorId === actor?.id && !pair.tokenId) return { ok: null };
    const here = companionTokenOn(scene, pair);
    if (here.many) return { ok: null };
    let token = here.token ?? null;
    if (!token) {
      for (const other of listOf(opts.scenes)) {
        if (!other || other.id === scene?.id) continue;
        const there = companionTokenOn(other, pair);
        if (there.many) return { ok: null };
        if (there.token) return { ok: false, why: "your united companion is on another scene" };
      }
      return { ok: false, why: "your united companion is not on this scene" };
    }
    if (token.id === own.id || !token.actor) return { ok: null };
    if (!pointsAt(pairOf(token.actor), own) || !pointsAt(pair, token)) return { ok: null };
    const hp = token.actor.system?.attributes?.hp?.value;
    const statuses = token.actor.statuses;
    if (statuses?.has?.("dead") || (typeof hp === "number" && hp <= 0 && !statuses?.has?.("unconscious"))) return { ok: false, why: statuses?.has?.("dead") ? "your united companion is dead" : "your united companion is at 0 HP" };
    if (statuses?.has?.("unconscious")) return { ok: false, why: "your united companion is unconscious" };
    const grid = scene?.grid?.size ?? 100;
    return { ok: true, token, feet: edgeDistanceFeet(own, token, grid, scene?.grid?.distance ?? 5) };
  } catch {
    return { ok: null };
  }
}

/** The living united partner of `combatant` that shares its space, or null: a combatant first, else (#4077) a scene token with no combatant. */
export function sharingPartnerOf(combat, combatant) {
  try {
    if (!pairOf(combatant?.actor)) return null;
    return listOf(combat?.combatants).find((c) => !c.isDefeated && sharingSpace(combat, combatant, c)) ?? tokenOnlyPartnerOf(combat, combatant);
  } catch {
    return null;
  }
}

/** The value of the cover input's `sharedWith`: the partner's combatant id when `target`'s united partner shares its space (and is not the attacker), else null. */
export function coverSharedWith(combat, attacker, target) {
  const partner = sharingPartnerOf(combat, target);
  return partner && partner.id !== attacker?.id && (partner.token?.id ?? partner.id) !== (attacker?.token?.id ?? attacker?.tokenId) ? partner.id : null;
}

// --- the carrier ---------------------------------------------------------------------------------------------------------------------------

/** The module-owned effect on a companion (tagged `unitedCompanionEffect`). */
const companionEffects = (actor) => listOf(actor?.items).filter((i) => i?.type === "effect" && flagOf(i, EFFECT_FLAG) === true);

/**
 * The item carrying the `we-are-one` toggle for `actor`: the Beast Lord's own We Are One feat when its text hashes to the pin, else the
 * companion's tagged effect. Null when neither.
 */
export function carrierOf(actor, pin) {
  const feat = listOf(actor?.items).find((i) => i?.type === "feat" && i.slug === FEAT_SLUG);
  if (feat) return pin && descriptionHash(feat.system?.description?.value) === pin.descriptionHash ? feat : null;
  return companionEffects(actor)[0] ?? null;
}

/** The effect source for a united companion (no feat item): the two rules of the pinned feat, tagged so it is recognisable and removable. */
export function companionEffectSource(pin) {
  return {
    type: "effect",
    name: EFFECT_NAME,
    img: "systems/pf2e/icons/default-icons/effect.svg",
    system: {
      description: { value: `<p>${pin.name}: you and your united companion share spaces and each makes its first Strike each round with the target Off-Guard.</p>` },
      duration: { value: -1, unit: "unlimited", expiry: null, sustained: false },
      tokenIcon: { show: false },
      rules: structuredClone(pin.rules),
    },
    flags: { [MODULE_ID]: { [EFFECT_FLAG]: true } },
  };
}

// --- pairing and cleanup ----------------------------------------------------------------------------------------------------------------

/** Removes the actor's pair flag and tagged effects. The clean-up for ONE side; never throws. */
export async function unpairActor(actor) {
  if (!actor) return;
  for (const item of companionEffects(actor)) {
    try {
      await item.delete();
    } catch (err) {
      console.warn(`${MODULE_ID} | #3985: could not remove the companion effect:`, err?.message ?? err);
    }
  }
  try {
    await clearFlag(actor, MODULE_ID, UNITED_FLAG, null);
  } catch (err) {
    console.warn(`${MODULE_ID} | #3985: could not clear the pair flag:`, err?.message ?? err);
  }
}

/** Unpairs two actors (both sides). */
export async function unpair(actorA, actorB) {
  await unpairActor(actorA);
  await unpairActor(actorB);
}

/**
 * Pairs two tokens: writes `{ actorId, tokenId }` on both actors and gives the one without the We Are One feat item (an NPC companion) its tagged
 * effect. A token already paired elsewhere is unpaired first. Resolves true when both flags are written; false (and a rollback) on any failure.
 */
export async function pairUnited(tokenA, tokenB, deps = {}) {
  const a = tokenA?.actor;
  const b = tokenB?.actor;
  if (!a || !b || tokenA.id === tokenB.id) return false;
  try {
    for (const [actor, token, other] of [[a, tokenA, tokenB], [b, tokenB, tokenA]]) {
      const old = pairOf(actor);
      if (!old || pointsAt(old, other)) continue;
      const scene = token.parent;
      const oldToken = listOf(scene?.tokens).find((t) => pointsAt(old, t));
      await unpair(actor, oldToken?.actor ?? null);
    }
    const pin = deps.pin ?? (await loadWeAreOnePin());
    await a.setFlag(MODULE_ID, UNITED_FLAG, { actorId: b.id, tokenId: tokenB.id });
    await b.setFlag(MODULE_ID, UNITED_FLAG, { actorId: a.id, tokenId: tokenA.id });
    for (const actor of [a, b]) {
      if (actor.type !== "npc" || hasWeAreOne(actor) || companionEffects(actor).length || !pin) continue;
      await actor.createEmbeddedDocuments("Item", [companionEffectSource(pin)]);
    }
    return true;
  } catch (err) {
    console.error(`${MODULE_ID} | #3985: pairing failed:`, err?.message ?? err);
    await unpair(a, b);
    return false;
  }
}

/**
 * `deleteToken` clean-up: the deleted token's pair is dissolved on every side. Finds the partner by the deleted token's own record AND by any scene
 * token whose record names the deleted token, so a half-written pair is cleaned too; the deleted token's own actor is cleaned best effort (a linked
 * actor outlives its token and would otherwise keep a flag naming nothing). Never throws.
 */
export async function handleUnitedTokenDeleted(tokenDoc) {
  try {
    const scene = tokenDoc?.parent;
    const actors = new Set();
    const own = tokenDoc?.actor ?? null;
    const ownPair = pairOf(own);
    for (const t of listOf(scene?.tokens)) {
      if (t.id === tokenDoc.id || !t.actor) continue;
      if (pairOf(t.actor)?.tokenId === tokenDoc.id || (ownPair && pointsAt(ownPair, t))) actors.add(t.actor);
    }
    if (own) actors.add(own);
    for (const actor of actors) await unpairActor(actor);
  } catch (err) {
    console.warn(`${MODULE_ID} | #3985: deleted-token clean-up failed:`, err?.message ?? err);
  }
}

// --- auto-pairing ---------------------------------------------------------------------------------------------------------------------

const traitsOf = (actor) => Array.from(actor?.system?.traits?.value ?? []);

/**
 * Pairs a Beast Lord (a character with We Are One; the Beast Lord Dedication alone grants no sharing) with its companion ONLY when it is
 * unambiguous: the lord has one token on the scene and exactly one other scene token is a non-summoned (no combatant flag `minionOf`),
 * not-yet-paired NPC with the `minion` trait on the lord's own disposition. Anything else does nothing (the GM control pairs by choice: the text
 * makes the companion a choice). Resolves true when it paired.
 */
export async function autoPairBeastLord(actor, scene, deps = {}) {
  try {
    if (!actor || pairOf(actor) || !hasWeAreOne(actor)) return false;
    const tokens = listOf(scene?.tokens);
    const lords = tokens.filter((t) => t.actor?.id === actor.id);
    if (lords.length !== 1) return false;
    const lord = lords[0];
    const summoned = new Set(listOf(deps.combat?.combatants).filter((c) => isStr(c.getFlag?.(MODULE_ID, "minionOf"))).map((c) => c.tokenId ?? c.token?.id));
    const candidates = tokens.filter(
      (t) => t.id !== lord.id && t.actor?.type === "npc" && traitsOf(t.actor).includes("minion") && t.disposition === lord.disposition && !summoned.has(t.id) && !pairOf(t.actor),
    );
    if (candidates.length !== 1) return false;
    return await pairUnited(lord, candidates[0], deps);
  } catch (err) {
    console.warn(`${MODULE_ID} | #3985: auto-pair failed:`, err?.message ?? err);
    return false;
  }
}

/** Auto-pairs every unpaired We Are One character in `combat`. */
export async function autoPairCombat(combat, deps = {}) {
  for (const c of listOf(combat?.combatants)) {
    if (c.actor?.type === "character") await autoPairBeastLord(c.actor, combat.scene, { ...deps, combat });
  }
}

// --- the Off-Guard wrapper ------------------------------------------------------------------------------------------------------------

const usedThisRound = (carrier, combat) => {
  const u = flagOf(carrier, USED_FLAG);
  return !!u && typeof u === "object" && u.round === combat?.round && u.combatId === combat?.id;
};

/**
 * Flips the carrier's `we-are-one` toggle (domain strike-attack-roll) around ONE Strike when the striker is sharing space with its united partner
 * and has not spent the benefit this round, spends it on the attempt (see the file comment: no hit condition), and always clears the toggle in
 * `finally`. Any other action, an unpaired creature, a creature apart from its partner, and an already-spent round just run. A toggle that cannot
 * be set (`deps.gmNote`, default console.warn) lets the Strike run without it. Returns `run()`'s result unchanged.
 */
export async function withWeAreOneToggle(combat, combatant, target, action, run, deps = {}) {
  if (action !== "strike") return run();
  const actor = combatant?.actor;
  let carrier = null;
  try {
    if (pairOf(actor) && sharingPartnerOf(combat, combatant)) {
      const pin = deps.pin ?? (await loadWeAreOnePin());
      const found = pin ? carrierOf(actor, pin) : null;
      if (found && !usedThisRound(found, combat)) carrier = found;
    }
  } catch (err) {
    console.warn(`${MODULE_ID} | #3985: reading the pair failed:`, err?.message ?? err);
  }
  if (!carrier) return run();
  const gmNote = deps.gmNote ?? ((msg) => console.warn(`${MODULE_ID} | #3985: ${msg}`));
  try {
    if (typeof actor.toggleRollOption !== "function") throw new Error("actor.toggleRollOption is unavailable");
    await actor.toggleRollOption(TOGGLE_DOMAIN, TOGGLE_OPTION, carrier.id, true);
  } catch (err) {
    await gmNote(`We Are One: could not set toggle "${TOGGLE_OPTION}" (${err?.message}); the Strike proceeds without it.`);
    return run();
  }
  try {
    return await run();
  } finally {
    try {
      await carrier.setFlag(MODULE_ID, USED_FLAG, { combatId: combat?.id ?? null, round: combat?.round ?? null });
    } catch (err) {
      console.warn(`${MODULE_ID} | #3985: could not record the spent benefit:`, err?.message);
    }
    try {
      await actor.toggleRollOption(TOGGLE_DOMAIN, TOGGLE_OPTION, carrier.id, false);
    } catch (err) {
      console.warn(`${MODULE_ID} | #3985: could not clear toggle "${TOGGLE_OPTION}":`, err?.message);
    }
  }
}

// --- hooks ---------------------------------------------------------------------------------------------------------------------------------

const isActiveGm = () => globalThis.game?.users?.activeGM?.isSelf ?? globalThis.game?.user?.isGM ?? false;

/** Registers the auto-pair (combat start) and the deleted-token clean-up. GM-side only; `hooks` is the Foundry Hooks global (a test seam). */
export function registerUnitedCompanionHooks(hooks = globalThis.Hooks) {
  hooks.on("combatStart", (combat) => {
    if (isActiveGm()) void autoPairCombat(combat);
  });
  hooks.on("deleteToken", (tokenDoc) => {
    if (isActiveGm()) void handleUnitedTokenDeleted(tokenDoc);
  });
}
