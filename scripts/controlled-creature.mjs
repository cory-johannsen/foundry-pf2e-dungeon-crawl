/**
 * #2965: a generic "controlled creature" record (the Controlled condition: "The controller dictates how you act and can make you
 * use any of your actions ... usually doesn't have to spend their own actions"), first used by Spectral Corruption's spectral
 * thrall (Specter, Poisoning Room Specter). A LEAF: it imports no combat module, so the side helpers (sameSideAs, combatantAllies,
 * combatantOpponents, areHostile) can import it without a cycle. The record lives on the thrall's COMBATANT:
 * `flags[MODULE_ID].controlled = { controllerId, key, label, kind, startRound, startTurn, resave, conditionAdded, armed }`.
 * `kind` is "untilEndOfNextTurn", "unlimited" or "firstActionNextTurn" (#3290); `resave` is `{ save: "will", dc }` or null; `orderPrompt` (#3290,
 * Dominate's critical failure: no automatic re-save) makes each of the thrall's turn cards remind the GM of the "order against its nature" re-save; `conditionAdded` says the module itself
 * added the native Controlled condition (only such a condition is ever removed); `armed` is set when the thrall's first turn after
 * the record began starts, so "the end of the thrall's next turn" is the first turn end that follows it. Every function that
 * writes never throws.
 */
import { clearFlag } from "./clear-flag.mjs"; // #3517

export const MODULE_ID = "pf2e-dungeon-crawl";
import { troopHasCondition } from "./troop-segments.mjs"; // #3480
export const CONTROLLED_FLAG = "controlled";
/** `firstActionNextTurn` (#3290): controlled for the FIRST action of the thrall's next turn (Censorious Lash on a failure); it is armed at that turn's
 * start and `onActionSpent` releases it after the first action. */
export const KINDS = Object.freeze(["untilEndOfNextTurn", "unlimited", "firstActionNextTurn"]);
const TAG = `${MODULE_ID} | #2965:`;
const MAX_CHAIN = 3;

const isObj = (v) => v !== null && typeof v === "object" && !Array.isArray(v);

/** The record on `combatant`, or null. Read with getFlag (live) else the plain flags object; a ForcedDeletion operator object left
 * by a v14 unsetFlag in an update diff has no controllerId and is no record. */
export function controlledOf(combatant) {
  let raw;
  try {
    raw = combatant?.getFlag?.(MODULE_ID, CONTROLLED_FLAG);
  } catch {
    raw = undefined;
  }
  raw ??= combatant?.flags?.[MODULE_ID]?.[CONTROLLED_FLAG];
  return isObj(raw) && typeof raw.controllerId === "string" && raw.controllerId ? raw : null;
}

const combatantById = (combat, id) => {
  const list = combat?.combatants;
  if (!list) return null;
  if (typeof list.get === "function") return list.get(id) ?? null;
  return (list.contents ?? Array.from(list)).find((c) => c?.id === id) ?? null;
};

/** The controlling combatant, or null (no record, the controller is gone or defeated). */
export function controllerOf(combat, combatant) {
  const rec = controlledOf(combatant);
  if (!rec) return null;
  const controller = combatantById(combat, rec.controllerId);
  return controller && !controller.isDefeated && controller.id !== combatant.id ? controller : null;
}

/** The combatant whose side `combatant` is on: its controller (followed up to a few hops, a cycle ends at the start) or itself. */
export function sideCombatant(combat, combatant) {
  let current = combatant;
  const seen = new Set([combatant?.id]);
  for (let i = 0; i < MAX_CHAIN; i += 1) {
    const next = controllerOf(combat, current);
    if (!next) return current;
    if (seen.has(next.id)) return combatant;
    seen.add(next.id);
    current = next;
  }
  return current;
}

/** #3289: the disposition of the side the token `tokenId` fights on: its combatant's side combatant in `combat` (its controller's, when
 * controlled), else `fallback` (a token with no combatant, or no combat). A Collection or an Array of combatants. */
export function sideTokenDisposition(combat, tokenId, fallback = 0) {
  const list = combat?.combatants;
  const all = list ? (list.contents ?? Array.from(list)) : [];
  const found = all.find((c) => (c?.token?.id ?? c?.tokenId) === tokenId);
  if (!found) return fallback;
  return sideCombatant(combat, found)?.token?.disposition ?? fallback;
}

const hasCondition = (actor, slug) => troopHasCondition(actor, slug);

/**
 * Makes `thrall` controlled by `controller`: writes the record and adds the native Controlled condition once (only a condition the
 * module added is later removed). `{ key, kind, resave }`. A second call for the same record is idempotent; a later "unlimited"
 * upgrades an "untilEndOfNextTurn" record (never the reverse); a different controller replaces the record. True when the record
 * stands; false (and nothing half-written) on any failure.
 */
export async function startControl(combat, thrall, controller, { key, kind, resave = null, label = null, orderPrompt = false } = {}) {
  try {
    if (!thrall?.actor || !controller || !KINDS.includes(kind)) return false;
    const existing = controlledOf(thrall);
    const same = existing && existing.controllerId === controller.id && existing.key === key;
    let conditionAdded = existing ? existing.conditionAdded === true : false;
    let added = false;
    if (!existing) {
      if (hasCondition(thrall.actor, "controlled")) conditionAdded = false;
      else {
        await thrall.actor.increaseCondition("controlled");
        conditionAdded = true;
        added = true;
      }
    }
    const nextKind = same && existing.kind === "unlimited" ? "unlimited" : kind;
    const record = {
      controllerId: controller.id,
      key,
      label: label ?? (same ? existing.label : null) ?? key,
      kind: nextKind,
      startRound: same ? existing.startRound : combat?.round ?? 0,
      startTurn: same ? existing.startTurn : combat?.turn ?? 0,
      resave: nextKind === "unlimited" ? resave ?? (same ? existing.resave ?? null : null) : null,
      conditionAdded,
      armed: same ? existing.armed === true : false,
      orderPrompt: nextKind === "unlimited" && (orderPrompt === true || (same && existing.orderPrompt === true)),
    };
    try {
      await thrall.setFlag(MODULE_ID, CONTROLLED_FLAG, record);
    } catch (err) {
      console.error(`${TAG} recording the control failed:`, err?.message ?? err);
      if (added) {
        try {
          await thrall.actor.decreaseCondition("controlled", { forceRemove: true });
        } catch (err2) {
          console.error(`${TAG} removing the unflagged Controlled failed:`, err2?.message ?? err2);
        }
      }
      return false;
    }
    return true;
  } catch (err) {
    console.error(`${TAG} start control failed:`, err?.message ?? err);
    return false;
  }
}

/**
 * Ends `thrall`'s control: removes the record, the module's own Controlled condition (never one it did not add), and, with
 * `stupefied`, applies Stupefied 2 for 1 hour through `deps.applyStupefied(combat, thrall, controller)` (the controller is looked up
 * before the record goes). Sides are restored the moment the record goes. Does nothing when there is no record. `force` carries on
 * past a failed record write (a deleted combatant). Never throws.
 */
export async function endControl(combat, thrall, reason, { stupefied = false, force = false } = {}, deps = {}) {
  try {
    const rec = controlledOf(thrall);
    if (!rec) return;
    const controller = combatantById(combat, rec.controllerId);
    try {
      await clearFlag(thrall, MODULE_ID, CONTROLLED_FLAG);
    } catch (err) {
      console.error(`${TAG} clearing the control record failed (${reason}):`, err?.message ?? err);
      if (!force) return; // `force` (the combat is over) takes the condition back even when the combatant can no longer be written
    }
    if (rec.conditionAdded === true && hasCondition(thrall.actor, "controlled")) {
      try {
        await thrall.actor.decreaseCondition("controlled", { forceRemove: true });
      } catch (err) {
        console.error(`${TAG} removing Controlled failed:`, err?.message ?? err);
      }
    }
    if (stupefied) {
      try {
        await deps.applyStupefied?.(combat, thrall, controller, rec);
      } catch (err) {
        console.error(`${TAG} applying Stupefied failed:`, err?.message ?? err);
      }
    }
  } catch (err) {
    console.error(`${TAG} end control failed:`, err?.message ?? err);
  }
}

// --- who plays the turn --------------------------------------------------------

/**
 * How a controlled combatant's turn is played: null (no live record: the creature acts normally), "ai" (the module's AI chooses the
 * actions, with the swapped sides, for an NPC or a party character the module already plays) or "gm" (a player-driven creature: a
 * `character` or player-owned actor with no agentControlled flag; the module does not take a player's character away, the GM plays it).
 */
export function controlledTurnMode(combat, combatant) {
  if (!controllerOf(combat, combatant)) return null;
  if (combatant.getFlag?.(MODULE_ID, "agentControlled") === true) return "ai";
  const actor = combatant.actor;
  return actor?.type === "character" || actor?.hasPlayerOwner === true ? "gm" : "ai";
}

const escapeHtml = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
const announced = new Set();

/**
 * The start of a controlled creature's turn: posts one card per turn naming the controller ("controlled by X: the GM plays this turn"
 * for a player-driven creature, "controlled by X and acts for it this turn" for one the AI plays) and returns the mode (null for a
 * creature that is not controlled; the caller leaves a "gm" turn alone). `deps.post(html)`. Never throws.
 */
export async function announceControlledTurn(combat, combatant, deps = {}) {
  try {
    const mode = controlledTurnMode(combat, combatant);
    if (!mode) return null;
    const key = `${combat?.id}:${combat?.round}:${combat?.turn}:${combatant.id}`;
    if (announced.has(key)) return mode;
    announced.add(key);
    const controller = controllerOf(combat, combatant);
    const who = `<strong>${escapeHtml(combatant.name)}</strong>`;
    const by = escapeHtml(controller?.name);
    const base = mode === "gm" ? `${who} is controlled by ${by}: the GM plays this turn.` : `${who} is controlled by ${by} and acts for it this turn.`;
    // #3290: Dominate's critical failure has no automatic re-save: "a new save only if you give it a new order that is against its nature".
    const prompt = controlledOf(combatant)?.orderPrompt === true ? ` GM: ${who} re-saves only if ${by} gives it a new order that is against its nature, such as killing its allies.` : "";
    const text = `${base}${prompt}`;
    try {
      await deps.post?.(`<p>${text}</p>`);
    } catch (err) {
      console.warn(`${TAG} the controlled-turn card failed:`, err?.message ?? err);
    }
    return mode;
  } catch (err) {
    console.error(`${TAG} controlled turn announce failed:`, err?.message ?? err);
    return null;
  }
}

/** #3291: the candidate `type`s that move the creature (agent-candidates.mjs: a Stride, the take-off Stride, and an NPC movement ability). */
export const THRALL_MOVEMENT_TYPES = new Set(["stride", "npcMove"]);
/** #3291: the candidate `type`s that place an area on the board (a spell burst, a tiered area, an auto-hit area, a breath weapon). */
export const THRALL_AREA_TYPES = new Set(["castArea", "castAreaTier", "castAutoHitAreaTier", "breathWeapon"]);

/** A candidate that deals damage (area spells carry `damageTypes`, a breath weapon its `damageFormula`/`damage`); a buff does not. */
const dealsDamage = (c) => (Array.isArray(c?.damageTypes) && c.damageTypes.length > 0) || !!c?.damageFormula || !!c?.damage;

/**
 * "A spectral thrall does not obey obviously self-destructive orders": a thrall's candidate list loses (a) any movement candidate
 * (`THRALL_MOVEMENT_TYPES`) whose destination is hazard terrain, (b) a damaging area candidate (`THRALL_AREA_TYPES`) whose area covers
 * the thrall's own cell, and (c) any candidate aimed at the thrall itself. "Obviously" stays these clear cases (#2965, #3291): Seek, a
 * buff area, a strike and every area that misses the thrall are kept. `deps.destinationOf(candidate) -> cell | null`,
 * `deps.isHazardCell(cell)`, `deps.thrallCell(thrall) -> cell`, `deps.areaCoversCell(candidate, cell) -> boolean`. The list itself comes
 * back for a creature that is not a thrall; a dep that throws keeps the candidate. When the check dropped something and only End Turn
 * is left, the result is `[]`: the thrall does not act (the caller ends the turn with a refusal card, never a fallback action).
 */
export function thrallCandidateFilter(combat, thrall, candidates, deps = {}) {
  if (!Array.isArray(candidates) || !controllerOf(combat, thrall)) return candidates;
  const aimsAtSelf = (c) => c?.targetId === thrall.id || (Array.isArray(c?.targetIds) && c.targetIds.includes(thrall.id));
  const intoHazard = (c) => {
    if (!THRALL_MOVEMENT_TYPES.has(c?.type)) return false;
    try {
      const cell = deps.destinationOf?.(c);
      return !!cell && deps.isHazardCell?.(cell) === true;
    } catch {
      return false;
    }
  };
  const areaOnSelf = (c) => {
    if (!THRALL_AREA_TYPES.has(c?.type) || !dealsDamage(c) || typeof deps.areaCoversCell !== "function") return false;
    try {
      return deps.areaCoversCell(c, deps.thrallCell?.(thrall) ?? null) === true;
    } catch {
      return false;
    }
  };
  const kept = candidates.filter((c) => !aimsAtSelf(c) && !intoHazard(c) && !areaOnSelf(c));
  if (kept.length === candidates.length) return candidates;
  return kept.every((c) => c?.type === "endTurn") ? [] : kept;
}

/** #4284: the attribute on the refusal note's `<p>`, so a reader (the scratch heuristic-turn hook) tells the note from other chat without matching its prose. */
export const THRALL_REFUSED_MARKER = "data-pf2edc-thrall-refused";

const refused = new Set();

/**
 * #3291: a thrall whose every offer was refused (`thrallCandidateFilter` gave `[]`) does not act: one card per turn names the refusal and
 * the turn ends (`deps.post(html)`, `deps.endTurn(combat, thrall)`), never a fallback to another action. Returns true when `thrall` is a
 * thrall (the turn was ended), false for a creature that is not controlled. A failing card never keeps the turn from ending.
 */
export async function refuseThrallTurn(combat, thrall, deps = {}) {
  if (!controllerOf(combat, thrall)) return false;
  const key = `${combat?.id}:${combat?.round}:${combat?.turn}:${thrall.id}`;
  if (!refused.has(key)) {
    refused.add(key);
    try {
      await deps.post?.(`<p ${THRALL_REFUSED_MARKER}><strong>${escapeHtml(thrall.name)}</strong> refuses an obviously self-destructive order and does not act.</p>`);
    } catch (err) {
      console.warn(`${TAG} the refusal card failed:`, err?.message ?? err);
    }
  }
  try {
    await deps.endTurn?.(combat, thrall);
  } catch (err) {
    console.error(`${TAG} ending the refused turn failed:`, err?.message ?? err);
  }
  return true;
}

// --- the Spectral Corruption outcome -------------------------------------------

const sluggify = (name) => String(name ?? "").toLowerCase().replace(/['’]/g, "").replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "");

/**
 * A strike-save control outcome (`spec`: `{ kind, resave }` with the resave `{ save, dc, traits }`): makes `target` controlled by
 * `controller` through `item` and returns the line for the result card, or null when the record could not be written.
 */
export async function applyControlOutcome(combat, controller, target, item, spec) {
  const ok = await startControl(combat, target, controller, { key: spec?.key ?? sluggify(item?.name), label: item?.name, kind: spec?.kind, resave: spec?.resave ?? null, orderPrompt: spec?.orderPrompt === true });
  if (!ok) return null;
  const by = controller.name ?? controller.id;
  if (spec.kind === "unlimited") {
    if (spec.resave) return `controlled by ${by}; a new ${spec.resave.save} DC ${spec.resave.dc} save at the end of each of its turns`;
    return `controlled by ${by}${spec.orderPrompt === true ? "; a new save only if it is given an order against its nature (the GM rules it)" : ""}`;
  }
  return spec.kind === "firstActionNextTurn" ? `controlled by ${by} for the first action of its next turn` : `controlled by ${by} until the end of its next turn`;
}

// --- ending control ------------------------------------------------------------

const worldCombatants = (combat) => {
  const list = combat?.combatants;
  if (!list) return [];
  return list.contents ?? Array.from(list);
};

/** The start of `combatant`'s turn: a thrall's record is armed, so the first turn END after it is "the end of the thrall's next turn". */
export async function onTurnStart(combat, combatant) {
  try {
    const rec = controlledOf(combatant);
    if (!rec || rec.armed === true) return;
    await combatant.setFlag(MODULE_ID, CONTROLLED_FLAG, { ...rec, armed: true });
  } catch (err) {
    console.error(`${TAG} arming the control record failed:`, err?.message ?? err);
  }
}

/**
 * #3290: `combatant` just spent an action (a candidate was applied on its turn). A "firstActionNextTurn" thrall whose record is armed
 * (this is the turn that began after the record) is released after that first action, with Stupefied 2 for 1 hour like the other
 * kinds. Every other record, an unarmed one, and a creature with no record: nothing. A second call finds no record. `deps`: applyStupefied,
 * post. Never throws.
 */
export async function onActionSpent(combat, combatant, deps = {}) {
  try {
    const rec = controlledOf(combatant);
    if (!rec || rec.kind !== "firstActionNextTurn" || rec.armed !== true) return;
    const controller = controllerOf(combat, combatant);
    const who = `<strong>${escapeHtml(combatant.name)}</strong>`;
    const by = escapeHtml(controller?.name);
    // a controller that fell frees the thrall with no Stupefied (as in onTurnEnd)
    await endControl(combat, combatant, controller ? "first action" : "controller gone", { stupefied: !!controller }, deps);
    try {
      await deps.post?.(controller ? `<p>${who} is no longer controlled by ${by} and is Stupefied 2 for 1 hour.</p>` : `<p>${who} is no longer controlled: its controller is gone.</p>`);
    } catch (err) {
      console.warn(`${TAG} the control card failed:`, err?.message ?? err);
    }
  } catch (err) {
    console.error(`${TAG} first-action control check failed:`, err?.message ?? err);
  }
}

/** #3290: the armed "firstActionNextTurn" thrall whose action the module's turn state (`agentTurnState`, written by setAgentTurnState after
 * each applied candidate) says was just spent: the stored state is this exact turn's, names a combatant with a record, and has a
 * `lastAction`. Null otherwise (also for a ForcedDeletion operator object left by an unset flag). */
export function actedThrallOf(combat) {
  let state;
  try {
    state = combat?.getFlag?.(MODULE_ID, "agentTurnState");
  } catch {
    state = undefined;
  }
  state ??= combat?.flags?.[MODULE_ID]?.agentTurnState;
  if (!isObj(state) || typeof state.combatantId !== "string" || state.lastAction == null) return null;
  if (state.round !== combat.round || state.turn !== combat.turn) return null;
  const thrall = combatantById(combat, state.combatantId);
  const rec = controlledOf(thrall);
  return rec?.kind === "firstActionNextTurn" && rec.armed === true ? thrall : null;
}

const SAVED = new Set(["success", "criticalSuccess"]);

/**
 * The end of `ended`'s turn. A creature that is not a thrall: nothing. A thrall whose controller is gone: control ends, no Stupefied.
 * An "unlimited" thrall rolls its new save (`deps.rollSave(combat, thrall, spec)` -> outcome | null, spec `{ save, dc, traits }`):
 * a success ends control with Stupefied 2 for 1 hour. An "untilEndOfNextTurn" thrall whose record is armed (the turn that just ended
 * started after the record did) is released with Stupefied. `deps`: rollSave, applyStupefied, post. Never throws.
 */
export async function onTurnEnd(combat, ended, deps = {}) {
  try {
    const rec = controlledOf(ended);
    if (!rec) return;
    const controller = controllerOf(combat, ended);
    const who = `<strong>${escapeHtml(ended.name)}</strong>`;
    const say = async (html) => {
      try {
        await deps.post?.(`<p>${html}</p>`);
      } catch (err) {
        console.warn(`${TAG} the control card failed:`, err?.message ?? err);
      }
    };
    if (!controller) {
      await endControl(combat, ended, "controller gone", { stupefied: false }, deps);
      await say(`${who} is no longer controlled: its controller is gone.`);
      return;
    }
    const by = escapeHtml(controller.name);
    if (rec.kind === "unlimited") {
      if (!rec.resave) return;
      let outcome = null;
      try {
        outcome = await deps.rollSave?.(combat, ended, controller, rec.resave);
      } catch (err) {
        console.error(`${TAG} the thrall's new save failed:`, err?.message ?? err);
      }
      if (!outcome) {
        await say(`${who}: the new ${rec.resave.save} DC ${rec.resave.dc} save against ${by}'s control could not be rolled -- resolve it by hand.`);
        return;
      }
      if (SAVED.has(outcome)) {
        await endControl(combat, ended, "re-save", { stupefied: true }, deps);
        await say(`${who} shakes off ${by}'s control (new ${rec.resave.save} DC ${rec.resave.dc} save: ${outcome}) and is Stupefied 2 for 1 hour.`);
      } else {
        await say(`${who} fails the new ${rec.resave.save} DC ${rec.resave.dc} save (${outcome}) and stays controlled by ${by}.`);
      }
      return;
    }
    if (rec.armed === true) {
      await endControl(combat, ended, "turn end", { stupefied: true }, deps);
      await say(`${who} is no longer controlled by ${by} and is Stupefied 2 for 1 hour.`);
    }
  } catch (err) {
    console.error(`${TAG} turn-end control check failed:`, err?.message ?? err);
  }
}

/** `controllerId` is defeated or gone: every creature it controls is released, with no Stupefied (a defeated controller gives no
 * orders and the text is silent). Never throws. */
export async function onControllerGone(combat, controllerId, deps = {}, { force = false } = {}) {
  try {
    for (const c of worldCombatants(combat)) {
      if (controlledOf(c)?.controllerId === controllerId) await endControl(combat, c, "controller gone", { stupefied: false, force }, deps);
    }
  } catch (err) {
    console.error(`${TAG} releasing a defeated controller's thralls failed:`, err?.message ?? err);
  }
}

/** The combat is over: every thrall is released, no Stupefied, even when its combatant can no longer be written. */
export async function onCombatEnd(combat, deps = {}) {
  try {
    for (const c of worldCombatants(combat)) {
      if (controlledOf(c)) await endControl(combat, c, "combat ended", { stupefied: false, force: true }, deps);
    }
  } catch (err) {
    console.error(`${TAG} releasing the thralls at combat end failed:`, err?.message ?? err);
  }
}

/**
 * Registers the hooks: `pf2e.startTurn` (arms), `pf2e.endTurn` (the end / re-save), `updateCombat` (#3290: the first action of a
 * "firstActionNextTurn" thrall), `updateCombatant` (a defeated controller or thrall),
 * `deleteCombatant` (a removed controller or thrall) and `deleteCombat`. `ctx`: `{ isGm(), deps() }`; every handler runs on the active
 * GM only and never throws.
 */
export function registerControlledHooks(Hooks, { isGm, deps }) {
  const run = (label, fn) => async (...args) => {
    try {
      if (isGm()) await fn(...args);
    } catch (err) {
      console.error(`${TAG} ${label} hook failed:`, err?.message ?? err);
    }
  };
  const combatOf = (c, enc) => enc ?? c?.parent ?? c?.combat ?? null;
  Hooks.on("pf2e.startTurn", run("startTurn", (c, enc) => onTurnStart(combatOf(c, enc), c)));
  Hooks.on("pf2e.endTurn", run("endTurn", (c, enc) => onTurnEnd(combatOf(c, enc), c, deps())));
  // #3290: the action-spent seam is the combat flag `agentTurnState` that setAgentTurnState rewrites after each applied candidate
  // (combat-leaves-2.mjs); watching its update keeps the frozen dungeon-combat.mjs untouched (#2388).
  Hooks.on("updateCombat", run("updateCombat", async (combat, changes) => {
    if (!isObj(changes?.flags?.[MODULE_ID]) || changes.flags[MODULE_ID].agentTurnState === undefined) return;
    const thrall = actedThrallOf(combat);
    if (thrall) await onActionSpent(combat, thrall, deps());
  }));
  const gone = async (c, force) => {
    const combat = combatOf(c);
    await onControllerGone(combat, c.id, deps(), { force });
    if (controlledOf(c)) await endControl(combat, c, "thrall gone", { stupefied: false, force }, deps());
  };
  Hooks.on("updateCombatant", run("updateCombatant", async (c, changes) => {
    if (changes?.defeated === true || c?.isDefeated === true && changes?.defeated !== undefined) await gone(c, false);
  }));
  Hooks.on("deleteCombatant", run("deleteCombatant", (c) => gone(c, true)));
  Hooks.on("deleteCombat", run("deleteCombat", (combat) => onCombatEnd(combat, deps())));
}
