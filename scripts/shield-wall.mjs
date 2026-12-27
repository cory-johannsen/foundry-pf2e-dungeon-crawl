/**
 * #3983: Shield Wall (Champion or Fighter class feat 6, reaction; pf2e 8.7.2, no rule elements): "Trigger Your shield is raised and an adjacent
 * ally Raises a Shield. ... Both you and the triggering creature have Standard Cover as long as you remain adjacent to each other and you both
 * have your shields raised; when this is no longer the case, the effect ends. You and your ally can't use this cover to Hide ... but ... can
 * use it to Take Cover."
 *
 * A sibling of devoted-guardian.mjs (#2586), which it imports a helper from but never edits. The trigger is the creation of pf2e's own
 * "Effect: Raise a Shield" on an adjacent ally, seen by `createItem` on the active GM client. The reaction goes through `resolveReactions`
 * (trigger kind `allyRaisesShield`), so an AI reactor decides by policy and a player is prompted. The cover is a module-built effect on BOTH
 * creatures with its own slug and flag and no duration: it is taken away by `recheckShieldWalls` when the pair stop being adjacent, either
 * shield is lowered, a token or combatant leaves, or the combat ends. A feat whose text no longer matches the pinned hash
 * (data/shield-wall-pin.json, written by tools/gen-shield-wall-pin.mjs) is ignored and the GM is told once.
 *
 * Never imports dungeon-combat.mjs (#2388). Reads no `game` or socket at load.
 */
import { descriptionHash } from "./npc-prose-table.mjs";
import { tokensAdjacentDocs } from "./devoted-guardian.mjs";
import { isPositionChange } from "./placement.mjs";
import { clearArrivals, forgetArrival, movementDestination, recordArrival, withArrivals } from "./token-destination.mjs";
import { sameSideAs } from "./combat-primitives.mjs";
import { combatantTokenIds } from "./troop-combatants.mjs";
import { RAISE_SHIELD_EFFECT_UUID } from "./defensive-advance-logic.mjs";
import { getReactionUsed, markReactionUsed, livePlayerReactionOwners, isModuleCombat } from "./combat-leaves.mjs";
import { resolveReactions } from "./combat-leaves-3.mjs";

const MODULE_ID = "pf2e-dungeon-crawl";
const TAG = `${MODULE_ID} | #3983:`;
const LANG = "PF2EDC.Dungeon.Combat.ShieldWall";

export const TRIGGER = "allyRaisesShield";
export const EFFECT_SLUG = "effect-shield-wall";
export const FLAG = "shieldWall";
const PIN_URL = `modules/${MODULE_ID}/data/shield-wall-pin.json`;

/** The reaction def the resolver takes (the feat is a character feat the NPC registry cannot classify, so the def is built here). */
export const SHIELD_WALL_DEF = Object.freeze({
  id: "shield-wall", label: "Shield Wall", triggers: Object.freeze([TRIGGER]), kind: "shieldWall", priority: 10, policy: () => true,
});

// --- the pinned feat -----------------------------------------------------------------------------------------------------------------------

let PIN_CACHE = null;

/** The pinned Shield Wall data (`{ name, itemId, descriptionHash }`), or null. Never rejects; a failure is not cached. */
export async function loadShieldWallPin() {
  if (PIN_CACHE) return PIN_CACHE;
  try {
    const res = await fetch(PIN_URL);
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const raw = await res.json();
    if (typeof raw?.descriptionHash !== "string" || typeof raw?.name !== "string") throw new Error("malformed pin");
    PIN_CACHE = raw;
    return raw;
  } catch (err) {
    console.error(`${TAG} the Shield Wall pin is unavailable:`, err?.message ?? err);
    return null;
  }
}
/** Test seam: replaces (or clears, with null) the cached pin. */
export function setShieldWallPin(pin) {
  PIN_CACHE = pin;
}

/** True for the real Shield Wall text (name and description hash against the pin); a drifted text, or no pin, is false. */
export function isShieldWall(item, pin = PIN_CACHE) {
  if (!item || !pin || item.name !== pin.name) return false;
  return descriptionHash(item.system?.description?.value) === pin.descriptionHash;
}

// --- reading the world ---------------------------------------------------------------------------------------------------------------------

const itemsOf = (actor) => Array.from(actor?.items ?? []);
const listOf = (c) => { try { return Array.from(c?.contents ?? c ?? []); } catch { return []; } };
const flagOf = (item) => item?.flags?.[MODULE_ID]?.[FLAG] ?? null;
const isWallEffect = (item) => item?.type === "effect" && !!flagOf(item);
const slugOfItem = (item) => item?.slug ?? item?.system?.slug ?? null;
const esc = (s) => String(s ?? "").replace(/[&<>]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;" })[c]);
const defaultPost = (html) => globalThis.ChatMessage?.create?.({ content: html });
const combatantById = (combat, id) => combat?.combatants?.get?.(id) ?? listOf(combat?.combatants).find((c) => c?.id === id) ?? null;

/**
 * True for pf2e's "Effect: Raise a Shield". The pack item has no `system.slug`; pf2e itself finds it by its compendium source, so that is
 * the primary test (`sourceId`, a getter on the live item, or `_stats.compendiumSource`), with the live slug "effect-raise-a-shield" (and
 * "raise-a-shield") as the fallback.
 */
export function isRaiseAShieldEffect(item) {
  if (!item || item.type !== "effect") return false;
  const source = item.sourceId ?? item._stats?.compendiumSource ?? item.flags?.core?.sourceId;
  if (source === RAISE_SHIELD_EFFECT_UUID) return true;
  const slug = slugOfItem(item);
  return slug === "effect-raise-a-shield" || slug === "raise-a-shield";
}

const raisedShield = (actor) => {
  const shield = actor?.heldShield;
  return shield && shield.isRaised && !shield.isBroken && !shield.isDestroyed ? shield : null;
};

/** The standard cover a creature has from a Shield Wall: "standard", or null. (Take Cover steps it up: #3339 reads this.) */
export function shieldWallCoverLevel(actor) {
  return itemsOf(actor).some(isWallEffect) ? "standard" : null;
}

// --- the effect ------------------------------------------------------------------------------------------------------------------------------

/**
 * One creature's side of the wall: standard cover as the system's "Effect: Cover" gives it (+2 circumstance to AC, to Reflex against area
 * effects, and to Stealth to Sneak or avoid detection) minus Hide, which the feat rules out, with the standard-cover roll options. No duration;
 * `self` and `other` are `{ name, tokenId, actorId }`, `pairId` ties the two effects together.
 */
export function buildShieldWallEffect({ self, other, pairId }) {
  const label = "Shield Wall";
  return {
    name: `Effect: Shield Wall (${other?.name ?? "an ally"})`,
    type: "effect",
    img: "icons/equipment/shield/heater-steel-boss-blue.webp",
    system: {
      slug: EFFECT_SLUG,
      description: { value: `<p>Shield Wall: ${esc(self?.name ?? "this creature")} and ${esc(other?.name ?? "an ally")} have standard cover while they stay adjacent with their shields raised. It cannot be used to Hide.</p>` },
      rules: [
        { key: "RollOption", option: "self:cover-bonus:2" },
        { key: "RollOption", option: "self:cover-level:standard" },
        { key: "FlatModifier", selector: "ac", type: "circumstance", value: 2, label },
        { key: "FlatModifier", selector: "reflex", type: "circumstance", value: 2, predicate: ["area-effect"], label },
        { key: "FlatModifier", selector: "stealth", type: "circumstance", value: 2, predicate: [{ or: ["action:sneak", "avoid-detection"] }], label },
        { key: "FlatModifier", selector: "initiative", type: "circumstance", value: 2, predicate: ["action:avoid-notice"], label },
      ],
      duration: { value: -1, unit: "unlimited", expiry: null, sustained: false },
    },
    flags: {
      [MODULE_ID]: {
        [FLAG]: { pairId: pairId ?? null, tokenIds: [self?.tokenId ?? null, other?.tokenId ?? null], actorIds: [self?.actorId ?? null, other?.actorId ?? null] },
      },
    },
  };
}

/** The Shield Wall effects on the actors of `scene`'s tokens plus `worldActors` (a linked creature whose token left is still found). */
export function shieldWallEffectsOf(scene, worldActors = null) {
  const seen = new Set();
  const out = [];
  for (const actor of [...listOf(scene?.tokens).map((t) => t?.actor), ...listOf(worldActors)]) {
    if (!actor || seen.has(actor)) continue;
    seen.add(actor);
    for (const item of itemsOf(actor)) if (isWallEffect(item)) out.push(item);
  }
  return out;
}

async function deleteEffects(effects) {
  const byActor = new Map();
  for (const e of effects) {
    const actor = e.parent;
    if (actor) byActor.set(actor, [...(byActor.get(actor) ?? []), e.id]);
  }
  for (const [actor, ids] of byActor) await actor.deleteEmbeddedDocuments("Item", ids);
}

// --- the trigger -----------------------------------------------------------------------------------------------------------------------------

const warnedDrift = new Set();
/** Whispers the GM once per world session that the pinned text no longer matches (the feat stays ignored). */
function defaultWarnDrift(item) {
  const key = `${item?.id}:${descriptionHash(item?.system?.description?.value)}`;
  if (warnedDrift.has(key)) return;
  warnedDrift.add(key);
  const text = globalThis.game?.i18n?.localize?.(`${LANG}.Drift`) ?? "Shield Wall: the text changed.";
  globalThis.ChatMessage?.create?.({ content: `<p>${esc(text)}</p>`, whisper: globalThis.ChatMessage.getWhisperRecipients?.("GM")?.map((u) => u.id) });
}

const defaultCombats = () => listOf(globalThis.game?.combats).filter((c) => isModuleCombat(c) && (c.started ?? c.round > 0));

function defaultDeps() {
  return {
    isGm: () => !!globalThis.game?.users?.activeGM?.isSelf,
    defer: (fn) => new Promise((resolve) => setTimeout(() => resolve(fn()), 0)),
    combats: defaultCombats,
    post: defaultPost,
    warnDrift: defaultWarnDrift,
    loadPin: loadShieldWallPin,
    resolve: resolveReactions,
    owners: livePlayerReactionOwners,
    markUsed: markReactionUsed,
    randomId: () => globalThis.foundry?.utils?.randomID?.() ?? Math.random().toString(36).slice(2, 12),
    worldActors: undefined,
  };
}

const featOf = (actor, pin) => itemsOf(actor).find((i) => (i?.type === "feat" || i?.type === "action") && i.name === pin.name) ?? null;
const eligibleType = (actor) => actor?.type === "character" || actor?.type === "npc";
const sameActorObject = (a, b) => !!a && !!b && (a === b || (!a.isToken && !b.isToken && a.id != null && a.id === b.id));

/** `reactor` and `ally` already share a wall (an effect on the reactor naming the ally's token). */
const walledWith = (reactor, ally) => itemsOf(reactor.actor).some((i) => isWallEffect(i) && flagOf(i).tokenIds?.includes(ally.token?.id));

/**
 * The reaction options `[{ reactor, def, ctx }]` for `ally` (a combatant) having just Raised a Shield: standing creatures on the ally's side that
 * hold the pinned feat, have a raised shield and an unused reaction, and are adjacent. Hazards and non-token creatures are left out. Never throws.
 */
export function shieldWallOptions(combat, ally, pin, deps = {}) {
  const options = [];
  try {
    if (!pin || !ally?.token || ally.isDefeated || !eligibleType(ally.actor) || !raisedShield(ally.actor)) return options;
    const warn = deps.warnDrift ?? defaultWarnDrift;
    const gridSize = combat?.scene?.grid?.size ?? 100;
    for (const reactor of listOf(combat?.combatants)) {
      try {
        if (!reactor || reactor.id === ally.id || reactor.isDefeated || !reactor.token || !eligibleType(reactor.actor)) continue;
        if (!sameSideAs(combat, reactor, ally)) continue;
        const feat = featOf(reactor.actor, pin);
        if (!feat) continue;
        if (!isShieldWall(feat, pin)) { warn(feat); continue; }
        if (!raisedShield(reactor.actor) || getReactionUsed(combat, reactor.id, combat.round)) continue;
        if (!tokensAdjacentDocs(reactor.token, ally.token, gridSize) || walledWith(reactor, ally)) continue;
        options.push({ reactor, def: SHIELD_WALL_DEF, ctx: { item: feat, ally, summary: `${reactor.name}: Shield Wall with ${ally.name} (standard cover for both while adjacent with shields raised)` } });
      } catch (err) {
        console.warn(`${TAG} skipping ${reactor?.name} as a Shield Wall reactor:`, err?.message ?? err);
      }
    }
  } catch (err) {
    console.warn(`${TAG} collecting Shield Wall reactions failed:`, err?.message ?? err);
  }
  return options;
}

const infoOf = (c) => ({ name: c.name ?? c.actor?.name, tokenId: c.token?.id ?? c.tokenId ?? null, actorId: c.actor?.id ?? null });

/**
 * Runs one Shield Wall: re-reads the board (the answer may have taken a while), spends the reaction, then puts the two sides of the effect on the
 * two actors (the first is taken back if the second cannot be made). `{ performed }`; never throws.
 */
export async function executeShieldWall({ combat, reactor, ally }, deps = {}) {
  const d = { ...defaultDeps(), ...deps };
  try {
    const gridSize = combat?.scene?.grid?.size ?? 100;
    if (!raisedShield(reactor.actor) || !raisedShield(ally.actor) || !tokensAdjacentDocs(reactor.token, ally.token, gridSize)) return { performed: false };
    await d.markUsed(combat, reactor.id, combat.round);
    const pairId = d.randomId();
    const mine = infoOf(reactor);
    const theirs = infoOf(ally);
    const [first] = await reactor.actor.createEmbeddedDocuments("Item", [buildShieldWallEffect({ self: mine, other: theirs, pairId })]);
    try {
      await ally.actor.createEmbeddedDocuments("Item", [buildShieldWallEffect({ self: theirs, other: mine, pairId })]);
    } catch (err) {
      console.error(`${TAG} the ally's side of the wall failed; taking the first back:`, err?.message ?? err);
      if (first?.id) await reactor.actor.deleteEmbeddedDocuments("Item", [first.id]);
      return { performed: true, wall: false };
    }
    await d.post(`<p><strong>Shield Wall:</strong> ${esc(mine.name)} and ${esc(theirs.name)} lock shields and have standard cover while they stay adjacent with their shields raised.</p>`);
    return { performed: true, wall: true, pairId };
  } catch (err) {
    console.error(`${TAG} Shield Wall failed:`, err?.message ?? err);
    return { performed: false };
  }
}

/** The ally's combat and combatant for `actor`: the first running combat that has a combatant for it. */
function locateAlly(actor, combats) {
  for (const combat of combats) {
    const found = listOf(combat?.combatants).find((c) => c?.actor && sameActorObject(c.actor, actor));
    if (found) return { combat, ally: found };
  }
  return null;
}

/**
 * createItem: an effect was created. When it is pf2e's Raise a Shield on an ally in a running module combat, offers Shield Wall to the adjacent
 * allies that hold the feat. Active GM client only, one tick later (pf2e has prepared the actor by then); never throws.
 */
export async function onRaiseShield(item, _info = {}, deps = {}) {
  const d = { ...defaultDeps(), ...deps };
  try {
    if (!d.isGm() || !isRaiseAShieldEffect(item) || !item.parent) return;
    await d.defer(async () => {
      try {
        const pin = (await d.loadPin()) ?? PIN_CACHE;
        const where = locateAlly(item.parent, d.combats());
        if (!pin || !where) return;
        const { combat, ally } = where;
        const options = shieldWallOptions(combat, ally, pin, d);
        if (!options.length) return;
        const execute = (chosen) => executeShieldWall({ combat, reactor: chosen.reactor, ally: chosen.ctx.ally }, d);
        await d.resolve(combat, { trigger: TRIGGER, mover: ally, subject: ally, options }, execute, {
          ownersFor: (reactor) => d.owners(reactor, { sourceIsAi: true }), // the raising ally is usually a player, not an AI: the prompt still goes to the reactor's owners
          ...(d.requestPlayerDecisionFor ? { requestPlayerDecisionFor: d.requestPlayerDecisionFor } : {}),
        });
      } catch (err) {
        console.error(`${TAG} offering Shield Wall failed:`, err?.message ?? err);
      }
    });
  } catch (err) {
    console.error(`${TAG} the Shield Wall createItem hook failed:`, err?.message ?? err);
  }
}

// --- keeping it in step ----------------------------------------------------------------------------------------------------------------------

const tokensOf = (scene) => listOf(scene?.tokens);

/** Why a wall has to go (`group`: its effects), or null when it holds. `ctx`: scene, tokens, combats, goneCombatantIds. */
function endReason(group, ctx) {
  if (group.length < 2) return "one side of the wall is gone";
  const [tokenA, tokenB] = flagOf(group[0]).tokenIds.map((id) => ctx.tokens.find((t) => t.id === id));
  if (!tokenA || !tokenB) return "a token left the scene";
  const gone = new Set(ctx.goneCombatantIds);
  const inCombat = ctx.combats.some((c) => {
    const members = listOf(c?.combatants).filter((m) => !gone.has(m.id));
    return [tokenA, tokenB].every((t) => members.some((m) => combatantTokenIds(m).includes(t.id)));
  });
  if (!inCombat) return "the combat ended or they left it";
  if (!raisedShield(tokenA.actor) || !raisedShield(tokenB.actor)) return "a shield is no longer raised";
  if (!tokensAdjacentDocs(tokenA, tokenB, ctx.scene?.grid?.size ?? 100)) return "they are no longer adjacent";
  return null;
}

const defaultCombatsOn = (scene) => listOf(globalThis.game?.combats).filter((c) => c?.scene?.id === scene?.id);

/** Removes the wall `pairId` from both creatures and posts one card naming `reason`. Idempotent; returns the number removed; never throws. */
export async function removeShieldWall(pairId, reason, deps = {}) {
  try {
    const effects = shieldWallEffectsOf(deps.scene, deps.worldActors).filter((e) => flagOf(e).pairId === pairId);
    if (!effects.length) return 0;
    const names = effects.map((e) => e.parent?.name).filter(Boolean);
    await deleteEffects(effects);
    await (deps.post ?? defaultPost)(`<p><strong>Shield Wall</strong> ends${names.length ? ` for ${esc(names.join(", "))}` : ""}: ${esc(reason)}.</p>`);
    return effects.length;
  } catch (err) {
    console.error(`${TAG} removing Shield Wall failed:`, err?.message ?? err);
    return 0;
  }
}

/**
 * Removes every wall on `scene` whose conditions no longer hold, one card per wall. Idempotent and never throws. `deps`: post, combats(scene),
 * worldActors, arrivals, excludeCombatId (a combat being deleted), goneCombatantIds (combatants being deleted: the hook may fire before the
 * collection drops them).
 */
export async function recheckShieldWalls(scene, deps = {}) {
  try {
    const worldActors = deps.worldActors ?? globalThis.game?.actors;
    const effects = shieldWallEffectsOf(scene, worldActors);
    if (!effects.length) return;
    const ctx = {
      scene, tokens: withArrivals(tokensOf(scene), deps.arrivals),
      combats: (deps.combats ?? defaultCombatsOn)(scene).filter((c) => c?.id !== deps.excludeCombatId),
      goneCombatantIds: deps.goneCombatantIds ?? [],
    };
    const groups = new Map();
    for (const e of effects) groups.set(flagOf(e).pairId, [...(groups.get(flagOf(e).pairId) ?? []), e]);
    for (const [pairId, group] of groups) {
      const reason = endReason(group, ctx);
      if (reason) await removeShieldWall(pairId, reason, { scene, post: deps.post, worldActors });
    }
  } catch (err) {
    console.error(`${TAG} re-checking the Shield Walls failed:`, err?.message ?? err);
  }
}

const hookDeps = (deps) => ({
  isGm: () => !!globalThis.game?.users?.activeGM?.isSelf,
  defer: (fn) => setTimeout(fn, 0),
  recheck: (scene, opts) => recheckShieldWalls(scene, opts),
  scenesWithWalls: () => listOf(globalThis.game?.scenes).filter((s) => shieldWallEffectsOf(s, globalThis.game?.actors).length),
  ...deps,
});

/** True for what can change a wall's standing: a shield, pf2e's Raise a Shield effect, or a wall effect itself. */
const relevantItem = (item) => item?.type === "shield" || (item?.type === "effect" && (isRaiseAShieldEffect(item) || isWallEffect(item)));

export async function onShieldWallItemChange(item, _info = {}, deps = {}) {
  const d = hookDeps(deps);
  try {
    if (!d.isGm() || !relevantItem(item)) return;
    for (const scene of d.scenesWithWalls()) d.defer(() => d.recheck(scene, {}));
  } catch (err) {
    console.error(`${TAG} the Shield Wall item hook failed:`, err?.message ?? err);
  }
}

const movedOrResized = (changes) => isPositionChange(changes) || ["elevation", "width", "height"].some((k) => k in changes);

/** updateToken (after the update, unlike moveToken, which fires before the document holds the new position). */
export async function onShieldWallTokenUpdated(tokenDoc, changes, deps = {}) {
  const d = hookDeps(deps);
  try {
    if (!d.isGm() || !changes || !movedOrResized(changes)) return;
    recordArrival(tokenDoc?.id, movementDestination(changes));
    if (tokenDoc?.parent) d.defer(() => d.recheck(tokenDoc.parent, {}));
  } catch (err) {
    console.error(`${TAG} the Shield Wall token hook failed:`, err?.message ?? err);
  }
}

export async function onShieldWallTokenDeleted(tokenDoc, deps = {}) {
  const d = hookDeps(deps);
  try {
    if (!d.isGm()) return;
    forgetArrival(tokenDoc?.id);
    if (tokenDoc?.parent) d.defer(() => d.recheck(tokenDoc.parent, {}));
  } catch (err) {
    console.error(`${TAG} the Shield Wall token-deleted hook failed:`, err?.message ?? err);
  }
}

export async function onShieldWallCombatantDeleted(combatant, deps = {}) {
  const d = hookDeps(deps);
  try {
    const scene = combatant?.combat?.scene ?? combatant?.parent?.scene;
    if (!d.isGm() || !scene) return;
    d.defer(() => d.recheck(scene, { goneCombatantIds: [combatant.id] }));
  } catch (err) {
    console.error(`${TAG} the Shield Wall combatant hook failed:`, err?.message ?? err);
  }
}

export async function onShieldWallCombatDeleted(combat, deps = {}) {
  const d = hookDeps(deps);
  try {
    if (!d.isGm() || !combat?.scene) return;
    d.defer(() => d.recheck(combat.scene, { excludeCombatId: combat.id }));
  } catch (err) {
    console.error(`${TAG} the Shield Wall combat hook failed:`, err?.message ?? err);
  }
}

/** Forgets every pending destination (tests): the shared bookkeeping of token-destination.mjs. */
export const clearShieldWallArrivals = clearArrivals;

/**
 * Registers the trigger and the re-check hooks. Handlers are wrapped so Foundry's extra hook arguments never become `deps`; `opts.deps` is
 * a test seam. No `game` or socket is read here (module load, #1568).
 */
export function registerShieldWallHooks(hooks = globalThis.Hooks, { deps = {} } = {}) {
  hooks.on("createItem", (item) => onRaiseShield(item, {}, deps));
  hooks.on("updateItem", (item, changes) => onShieldWallItemChange(item, { changes }));
  hooks.on("deleteItem", (item) => onShieldWallItemChange(item, { deleted: true }));
  hooks.on("updateToken", (tokenDoc, changes) => onShieldWallTokenUpdated(tokenDoc, changes));
  hooks.on("deleteToken", (tokenDoc) => onShieldWallTokenDeleted(tokenDoc));
  hooks.on("deleteCombatant", (combatant) => onShieldWallCombatantDeleted(combatant));
  hooks.on("deleteCombat", (combat) => onShieldWallCombatDeleted(combat));
}
