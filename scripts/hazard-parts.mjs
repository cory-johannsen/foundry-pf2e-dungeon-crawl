import { roomTileOf } from "./hazard-area.mjs";
import { readPartState, writePartState, growState, needsRebuild, rebuildPart, designateTargets, liveMembers, setObjectsDice, trapPointOf } from "./hazard-part-state.mjs"; // #3581

// #3451 capability H: several actors in one hazard (the Malevolent Mannequins). A reviewed row may carry `parts: { count, name }`: the hazard's
// tokens of ONE actor in the anchor's module room are its parts, each acting for 3 of the hazard's actions. Pure and leaf-level: the scene and
// tokens are data; nothing here touches Foundry or dungeon-combat.mjs (#2388). hazard-turn.mjs runs the `perPart` step through `runPerPart`.
// Live shapes: a part is an UNLINKED token (`actorLink` false) whose `token.actor` is a per-token synthetic actor of the same hazard actor
// (`actor.id` equal), so a part's Hit Points are `token.actor.system.attributes.hp.value`, never the base actor's; the module's own token flags are
// read with `getFlag`; the module room is the Tile hazard-area.mjs reads.
const MODULE_ID = "pf2e-dungeon-crawl";
export const PART_DISABLED_FLAG = "hazardPartDisabled";
export const ACTIONS_PER_PART = 3; // the pack text: "Each of the mannequins uses three of the haunt's actions on each turn"

const listOf = (c) => Array.from(c?.contents ?? c ?? []);
const hpOf = (token) => token?.actor?.system?.attributes?.hp?.value;
const isHazardCombatantOf = (c) => (c?.getFlag?.(MODULE_ID, "hazardCombatant") ?? c?.flags?.[MODULE_ID]?.hazardCombatant) === true;

/**
 * The parts of the hazard whose anchor token (the one that carries the combatant) is `anchorToken`: every token of the anchor's actor (same
 * `actor.id`) in the anchor's module room, the anchor first, the rest by token id (a stable order). Whole-or-nothing (#3251): null unless there are
 * exactly `count` of them, so a short table, an extra token (which would be a guess) or a scene without a module room at the anchor stays a GM card;
 * also null when a part's Hit Points cannot be read, and a token that is another hazard combatant's own token is not a part. A part at 0 HP or
 * disabled is still bound (it just costs its actions, `liveParts`); only a deleted token is missing.
 */
export function bindParts(scene, anchorToken, { count, combatants = [] } = {}) {
  if (!Number.isInteger(count) || count < 1 || !anchorToken?.actor) return null;
  const room = roomTileOf(scene, anchorToken);
  const actorId = anchorToken.actor.id;
  if (!room || actorId == null) return null;
  const owned = new Set(listOf(combatants).filter((c) => isHazardCombatantOf(c) && (c.tokenId ?? c.token?.id) !== anchorToken.id).map((c) => c.tokenId ?? c.token?.id));
  const others = listOf(scene?.tokens)
    .filter((t) => t && t.id !== anchorToken.id && t.actor?.id === actorId && !owned.has(t.id) && roomTileOf(scene, t) === room)
    .sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  const parts = [anchorToken, ...others];
  if (parts.length !== count) return null;
  if (!parts.every((t) => Number.isFinite(hpOf(t)))) return null;
  return parts;
}

/**
 * Whether a part still acts: above 0 Hit Points (its own token actor's) and not marked disabled by the GM (the `hazardPartDisabled` token flag).
 * With the row's `parts.lostWhen: "disabled"` (#3581, the Telekinetic Swarm Trap: a destroyed cloud is rebuilt) only the GM flag loses a part.
 */
export function isPartLive(token, { lostWhen } = {}) {
  const disabled = Boolean(token?.getFlag?.(MODULE_ID, PART_DISABLED_FLAG) ?? token?.flags?.[MODULE_ID]?.[PART_DISABLED_FLAG]);
  return (lostWhen === "disabled" || hpOf(token) > 0) && !disabled;
}

export const liveParts = (parts, opts) => listOf(parts).filter((t) => isPartLive(t, opts));

/** The hazard's actions this turn: 3 per live part (it loses three for every disabled or destroyed one; `opts` = the row's `{ lostWhen }`). */
export const actionBudget = (parts, perPart = ACTIONS_PER_PART, opts) => liveParts(parts, opts).length * perPart;

/** The Strike variant index of a part's `strikeNumber`th Strike this turn: 0, then 1, then 2 (the multiple attack penalty stops at -10). */
export function variantFor(strikeNumber) {
  if (!Number.isInteger(strikeNumber) || strikeNumber < 1) throw new Error(`a Strike number is a positive integer, got ${strikeNumber}`);
  return Math.min(strikeNumber - 1, 2);
}

// ---------------------------------------------------------------------------------------------------
// The `perPart` routine step and the row's `parts` field (hazard-turn.mjs dispatches to these).

const isObj = (v) => v !== null && typeof v === "object" && !Array.isArray(v);
const nonEmpty = (s) => typeof s === "string" && s.trim().length > 0;
/** The target kinds a part's nested `trigger` may name: the part's own reach (no module room or footprint is read for a part's Strike). */
export const PART_TRIGGER_TARGETS = Object.freeze(["adjacentCreatures", "nearestAdjacentCreature", "designated"]);

/** The problems with a row's `parts` field (empty when valid) and its pairing with a `perPart` step: each needs the other. */
export function partsRowProblems(row) {
  const p = [];
  const hasStep = Array.isArray(row?.steps) && row.steps.some((s) => isObj(s) && s.action === "perPart");
  if (row?.parts === undefined) {
    if (hasStep) p.push("a perPart step needs the row's parts field { count, name }");
    return p;
  }
  if (!isObj(row.parts)) return [...p, "parts must be { count, name }"];
  if (!(Number.isInteger(row.parts.count) && row.parts.count >= 1)) p.push("parts.count must be an integer of at least 1");
  if (!nonEmpty(row.parts.name)) p.push("parts.name required");
  if (row.parts.lostWhen !== undefined && row.parts.lostWhen !== "disabled") p.push('parts.lostWhen must be "disabled" when present');
  const usesExtra = Array.isArray(row?.steps) && row.steps.some((s) => isObj(s) && s.action === "perPart" && Array.isArray(s.steps) && s.steps.some((n) => isObj(n) && n.damageDice === "extra"));
  const d = row.parts.damage;
  if (d !== undefined || usesExtra) {
    if (!isObj(d)) p.push("parts.damage must be { base, option, suboptions, type, maxExtra } (a step uses damageDice \"extra\")");
    else {
      const dice = /^(\d+)d\d+(\+\d+)?$/.exec(String(d.base).replace(/\s/g, ""))?.[1];
      if (!dice) p.push("parts.damage.base must look like 2d12+10");
      if (!(nonEmpty(d.option) && /^[-a-z0-9]+$/.test(d.option))) p.push("parts.damage.option must be the pack's roll option slug (objects-damage)");
      if (!nonEmpty(d.type)) p.push("parts.damage.type required");
      if (!(Number.isInteger(d.maxExtra) && d.maxExtra >= 1)) p.push("parts.damage.maxExtra must be an integer of at least 1");
      else if (dice) { // the roll option's choices are exactly the dice numbers base..base+maxExtra: never a number the pack does not offer
        const want = Array.from({ length: d.maxExtra + 1 }, (_, k) => String(Number(dice) + k));
        if (!(Array.isArray(d.suboptions) && d.suboptions.length === want.length && want.every((w, i) => d.suboptions[i] === w))) p.push(`parts.damage.suboptions must be exactly ${JSON.stringify(want)}`);
      }
    }
  }
  if (!hasStep) p.push("parts needs a perPart step (a row with parts and no perPart step runs nothing per part)");
  return p;
}

/** The problems with a `{ action: "perPart", steps }` step. Nested steps are `move` (validated by validateMoveStep, no path save) or `trigger` at a part-reach target; no nested perPart. */
export function validatePerPartStep(step, validateMoveStep) {
  if (!isObj(step)) return ["step must be an object"];
  if (!Array.isArray(step.steps) || step.steps.length === 0) return ["perPart steps must be a non-empty array"];
  const p = [];
  step.steps.forEach((s, i) => {
    if (isObj(s) && s.action === "perPart") p.push(`steps[${i}]: a nested perPart is not allowed`);
    else if (isObj(s) && s.action === "move") {
      p.push(...validateMoveStep(s, { inPerPart: true }).map((m) => `steps[${i}]: ${m}`));
      if (s.saveOnPath !== undefined) p.push(`steps[${i}]: saveOnPath is not modelled inside a perPart step`);
    } else if (isObj(s) && s.action === "trigger") {
      if (!PART_TRIGGER_TARGETS.includes(s.targets)) p.push(`steps[${i}]: targets must be ${PART_TRIGGER_TARGETS.join(" | ")}`);
      if (s.damageDice !== undefined && s.damageDice !== "extra") p.push(`steps[${i}]: damageDice must be "extra" when present`); // #3581
    } else if (isObj(s) && (s.action === "rebuild" || s.action === "grow")) { // #3581: no fields; rebuild runs first
      if (Object.keys(s).length !== 1) p.push(`steps[${i}]: ${s.action} takes no fields`);
      if (s.action === "rebuild" && i !== 0) p.push(`steps[${i}]: rebuild must be the first step`);
    } else p.push(`steps[${i}]: a perPart step may only hold move or trigger steps`);
  });
  return p;
}

/** Whether `row` has a perPart step whose nested move has no token writer wired (the row then stays a GM card). */
export function partsUnwired(row, deps = {}) {
  return row.steps.some((s) => s.action === "perPart" && s.steps.some((n) => n.action === "move") && typeof deps.moveToken !== "function");
}

const esc = (v) => globalThis.foundry?.utils?.escapeHTML?.(String(v)) ?? String(v).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

const fmt = (key, data, fallback) => {
  const t = globalThis.game?.i18n?.format?.(key, data);
  return t && t !== key ? t : fallback;
};
/** Whether a perPart step keeps per-part state (#3581): a rebuild, a grow, a designated move or Strike. The Mannequins' step does not. */
export const stepIsStateful = (step) => (step?.steps ?? []).some((n) => n.action === "rebuild" || n.action === "grow" || n.direction === "towardDesignated" || n.targets === "designated");
/** Whether `row` has a stateful perPart step (joinHazard then designates; runRoutine then needs each live part's state and the trap's target set). */
export const rowIsStateful = (row) => Boolean(row?.parts) && (row.steps ?? []).some((s) => s.action === "perPart" && stepIsStateful(s));
/** Whether every live part of a stateful row has a readable state: else the whole routine stays a GM card (a missing `home` is never guessed). */
export const partStatesReadable = (parts, row) => liveParts(parts, { lostWhen: row?.parts?.lostWhen }).every((t) => readPartState(t) !== null);
const diceOf = (base) => Number(/^(\d+)d/.exec(String(base))?.[1]);

/**
 * Runs a perPart `step` once for each live part of `parts` (bindParts' order), from that part's OWN token: its nested `move` moves that token, its
 * nested `trigger` Strikes with that token's own actor and `hazardToken`, and the Strike's `variant` is variantFor(the part's Strikes so far + 1),
 * so each part has its own multiple attack penalty (0, then 1) and the next part starts at 0 again. A part with no creature in reach still moves
 * and skips the Strikes; a part whose move was blocked still Strikes. `targetsFor(partCombatant, targets)` is hazard-turn's routineTargets for the
 * part (a combatant-shaped `{ id, name, actor, token }`). `parts`/`partsRow` come from the row. Resolves to the number of steps that ran; never throws.
 *
 * A stateful step (#3581, the Telekinetic Swarm Trap) also keeps the part's `hazardPartState`, flushed with ONE setFlag per part per turn: the
 * designated creature is re-picked when it is defeated or 1 mile away; the cloud's dice number is set on ITS OWN token actor before anything else
 * (2 + extraDice, read back; a failure is a GM card and the part does nothing this turn: no rebuild, move, Strike or grow); then in the row's order
 * `rebuild` (a cloud at 0 HP: back at home, extraDice 0, its first action, and no `grow` this turn), `move`, `trigger` and `grow`.
 */
export async function runPerPart(combat, combatant, step, parts, partsRow, deps, { targetsFor, runMove, targetSet = null }) {
  let n = 0;
  const opts = { lostWhen: partsRow.lostWhen };
  const live = liveParts(parts, opts).length;
  await deps.post?.(`<p>The <strong>${esc(combatant.actor?.name)}</strong> acts: ${live} of ${parts.length} ${esc(partsRow.name)}${parts.length === 1 ? "" : "s"} still act, for ${actionBudget(parts, ACTIONS_PER_PART, opts)} actions.</p>`);
  const stateful = stepIsStateful(step);
  const trapToken = stateful ? trapPointOf(combatant.token) : null; // read once: the anchor cloud moves during the turn
  const held = new Map(); // part token id -> the designated token id it holds right now (for "a different creature each")
  if (stateful) for (const t of parts) held.set(t.id, readPartState(t)?.targetId ?? null);
  for (const [i, token] of parts.entries()) {
    if (!isPartLive(token, opts)) continue;
    const part = { id: combatant.id, name: `${partsRow.name} ${i + 1}`, actor: token.actor, token, isDefeated: false };
    let state = stateful ? readPartState(token) : null;
    if (stateful && !state) continue; // runRoutine checks partStatesReadable first; never guess a state
    let dirty = false;
    let rebuilt = false;
    let designated = null;
    if (stateful) { // keep the designated creature, or pick another from the trap's set (not one another part holds, else any member)
      const members = liveMembers(targetsFor(part, "allCreatures"), targetSet, { scene: combat?.scene, trapToken });
      designated = members.find((c) => c.token.id === state.targetId) ?? null;
      if (!designated) {
        const taken = new Set([...held.entries()].filter(([id, t]) => id !== token.id && t).map(([, t]) => t));
        const pick = designateTargets([token], members, { scene: combat?.scene, trapToken: combatant.token, taken }).get(token.id) ?? null;
        designated = members.find((c) => c.token.id === pick) ?? null;
        state = { ...state, targetId: pick };
        dirty = true;
      }
      held.set(token.id, state.targetId);
    }
    const extra = step.steps.some((s) => s.damageDice === "extra") ? partsRow.damage : null;
    if (extra) { // whole-or-nothing: the cloud's dice number is set and read back first
      const base = diceOf(extra.base);
      const max = base + extra.maxExtra;
      const wanted = base + (needsRebuild(token) ? 0 : state.extraDice);
      const dice = Math.min(wanted, max);
      if (wanted > max) await deps.whisper?.(fmt("PF2EDC.Dungeon.Trap.Swarm.ObjectsDiceCapped", { trap: combatant.actor?.name, name: part.name, wanted, max }, `<p>${esc(combatant.actor?.name)}: ${esc(part.name)} would roll ${wanted}d12, but the trap's damage stops at ${max}d12 (plus the flat bonus): it rolls ${max}d12.</p>`));
      const set = await setObjectsDice(token.actor, dice, { max, option: extra.option, suboptions: extra.suboptions });
      if (!set.ok) {
        await deps.whisper?.(fmt("PF2EDC.Dungeon.Trap.Swarm.ObjectsDiceFailed", { trap: combatant.actor?.name, name: part.name, dice, reason: set.reason }, `<p>${esc(combatant.actor?.name)}: ${esc(part.name)} could not be set to ${dice}d12 (${esc(set.reason)}), so it does nothing this turn. Run it by hand.</p>`));
        continue;
      }
    }
    let strikes = 0;
    for (const s of step.steps) {
      if (s.action === "rebuild") {
        if (!stateful || !needsRebuild(token)) continue;
        const r = await rebuildPart(token, state, { write: false });
        if (r.rebuilt) {
          state = r.state;
          dirty = true;
          rebuilt = true;
          n += 1;
          await deps.post?.(`<p>The ${esc(part.name)} was destroyed: its decoration spends its first action to create a new cloud of objects in the room.</p>`);
        }
        continue;
      }
      if (s.action === "grow") {
        if (rebuilt || state.extraDice >= (partsRow.damage?.maxExtra ?? 2)) continue; // a rebuilt cloud has no action left; at the cap the action does nothing
        state = growState(state, partsRow.damage?.maxExtra);
        dirty = true;
        n += 1;
        continue;
      }
      if (s.action === "move") {
        n += await runMove(combat, part, s, { ...deps, creatures: targetsFor(part, "allCreatures"), designated: designated ?? undefined });
        continue;
      }
      part.designatedId = designated?.token?.id ?? null;
      for (const target of targetsFor(part, s.targets) ?? []) {
        strikes += 1;
        try {
          await deps.trigger(token.actor, { actor: target.actor, token: target.token?.object ?? target.token }, { hazardToken: token, scene: combat.scene, combat, variant: variantFor(strikes) });
          n += 1;
        } catch (err) {
          console.warn(`${MODULE_ID} | #3451: ${part.name}'s Strike failed:`, err?.message ?? err);
        }
      }
    }
    if (stateful && dirty) await writePartState(token, state); // ONE setFlag per part per turn
  }
  return n;
}
