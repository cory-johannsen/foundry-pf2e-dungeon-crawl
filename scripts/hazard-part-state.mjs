// #3581: per-part state for the parts mechanism (hazard-parts.mjs): the Telekinetic Swarm Trap's clouds. A LEAF: imports nothing from Foundry or
// dungeon-combat.mjs (#2388); tokens, scenes and combatants are data. Live shapes: a part is an UNLINKED token (`actorLink` false) whose `token.actor`
// is a synthetic actor of the same hazard actor, its Hit Points `token.actor.system.attributes.hp.value` / `.max`; the module's flags are read with
// `getFlag` (or the plain `flags` object) from the token document, NEVER from an update diff (a v14 `unsetFlag` is a ForcedDeletion object there);
// the state is written with ONE `setFlag`.
import { placeToken } from "./scripted-move.mjs"; // #3820
const MODULE_ID = "pf2e-dungeon-crawl";
export const PART_STATE_FLAG = "hazardPartState"; // { extraDice: 0|1|2, targetId: string|null, home: { x, y } }
export const TARGET_SET_FLAG = "hazardTargetSet"; // on the anchor token: the array of target token ids the trap designates from
export const MAX_EXTRA_DICE = 2; // 2d12+10 up to 4d12+10 (the pack text)
const MILE_FEET = 5280;

const listOf = (c) => Array.from(c?.contents ?? c ?? []);
const flagOf = (doc, key) => doc?.getFlag?.(MODULE_ID, key) ?? doc?.flags?.[MODULE_ID]?.[key];
const hpOf = (token) => token?.actor?.system?.attributes?.hp?.value;
const maxOf = (token) => token?.actor?.system?.attributes?.hp?.max;
const isNum = Number.isFinite;

/** The part's `{ extraDice, targetId, home }`, or null when the flag is absent or malformed (a missing `home` included). Returns a copy. */
export function readPartState(token) {
  const s = flagOf(token, PART_STATE_FLAG);
  if (!s || typeof s !== "object") return null;
  if (!(Number.isInteger(s.extraDice) && s.extraDice >= 0)) return null;
  if (!(s.targetId === null || s.targetId === undefined || typeof s.targetId === "string")) return null;
  if (!(s.home && isNum(s.home.x) && isNum(s.home.y))) return null;
  return { extraDice: s.extraDice, targetId: s.targetId ?? null, home: { x: s.home.x, y: s.home.y } };
}

/** Writes the part's state with exactly one `setFlag`. */
export async function writePartState(token, state) {
  await token.setFlag(MODULE_ID, PART_STATE_FLAG, { extraDice: state.extraDice, targetId: state.targetId ?? null, home: { x: state.home.x, y: state.home.y } });
}

/** Pure: one more die, capped at `max` (the row's `parts.damage.maxExtra`; default 2). At the cap the state is returned unchanged (as a copy). */
export function growState(state, max = MAX_EXTRA_DICE) {
  return { ...state, home: { ...state.home }, extraDice: Math.min((state.extraDice ?? 0) + 1, max) };
}

/** A cloud at 0 Hit Points (its own token actor's) must be rebuilt. An unreadable value is not a rebuild. */
export const needsRebuild = (token) => isNum(hpOf(token)) && hpOf(token) <= 0;

/**
 * Rebuilds a destroyed cloud: its token actor back to max Hit Points, the defeated status cleared, the token back at `state.home`, `extraDice` 0
 * (the target is kept), written with one `setFlag`. Resolves `{ rebuilt, state }`; `{ rebuilt: false }` (nothing touched) for a cloud above 0 HP, an
 * unreadable max or a missing `home`. The caller spends the part's first action on it.
 */
export async function rebuildPart(token, state, { write = true } = {}) {
  const max = maxOf(token);
  if (!needsRebuild(token) || !(isNum(max) && max > 0) || !(state?.home && isNum(state.home.x) && isNum(state.home.y))) return { rebuilt: false };
  await token.actor.update({ "system.attributes.hp.value": max });
  if (token.actor.statuses?.has?.("dead")) await token.actor.toggleStatusEffect?.("dead", { active: false });
  await placeToken(token, { x: state.home.x, y: state.home.y }); // #3820
  const next = { extraDice: 0, targetId: state.targetId ?? null, home: { ...state.home } };
  if (write) await writePartState(token, next); // the parts runner passes write:false and flushes ONE setFlag per part per turn
  return { rebuilt: true, state: next };
}

const sq = (token, size) => ({ gx: (token?.x ?? 0) / size, gy: (token?.y ?? 0) / size });
/** Whether `targetToken` is `miles` (default 1, 5,280 ft) or more from `trapToken`: the PF2e diagonal count (5, 10, 5, ...) in the scene's grid distance. */
export function isFarAway(scene, trapToken, targetToken, miles = 1) {
  const size = scene?.grid?.size || 100;
  const feetPerSquare = scene?.grid?.distance || 5;
  const a = sq(trapToken, size);
  const b = sq(targetToken, size);
  const dx = Math.abs(a.gx - b.gx);
  const dy = Math.abs(a.gy - b.gy);
  return feetPerSquare * (Math.max(dx, dy) + Math.floor(Math.min(dx, dy) / 2)) >= miles * MILE_FEET;
}

const byId = (a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);

/** A set member as `{ id, token, defeated }`: a combatant-like object, or a token id resolved through the scene (defeated = 0 HP). Null when unresolvable. */
function memberOf(m, scene) {
  if (typeof m === "string") {
    const token = listOf(scene?.tokens).find((t) => t?.id === m);
    return token ? { id: m, token, defeated: hpOf(token) <= 0 } : null;
  }
  const token = m?.token?.object ?? m?.token;
  const id = m?.tokenId ?? token?.id ?? m?.id;
  return id && token ? { id, token, defeated: m.isDefeated === true || (isNum(hpOf(token)) && hpOf(token) <= 0) } : null;
}

/**
 * Designates one creature per part. `targetSet` = the trap's targets (combatant-like `{ tokenId|token.id, token, isDefeated }` or token ids);
 * `parts` the part tokens; `taken` a Set of target ids already held by other parts. Parts go in token-id order, round-robin over the members in
 * token-id order (part i starts at member i), taking the first member not taken (a different creature each when there are enough), else (all
 * taken) the part's round-robin member. Defeated members and ones 1 mile or more from `trapToken` are dropped first. A part with no member left
 * gets null. Returns Map<partTokenId, targetTokenId|null>.
 */
export function designateTargets(parts, targetSet, { scene, trapToken, taken = new Set() } = {}) {
  const eligible = listOf(targetSet).map((m) => memberOf(m, scene)).filter((m) => m && !m.defeated && !isFarAway(scene, trapToken, m.token)).sort(byId);
  const used = new Set(taken);
  const out = new Map();
  [...listOf(parts)].sort(byId).forEach((part, i) => {
    if (!eligible.length) return out.set(part.id, null);
    const rotated = eligible.map((_, k) => eligible[(i + k) % eligible.length]);
    const pick = rotated.find((m) => !used.has(m.id)) ?? eligible[i % eligible.length];
    used.add(pick.id);
    out.set(part.id, pick.id);
  });
  return out;
}

/** The place the trap is for the 1-mile test: the anchor's `home` (its decoration's place, stable while the clouds move), else its token. */
export const trapPointOf = (anchorToken) => { const h = readPartState(anchorToken)?.home; return h ? { x: h.x, y: h.y } : anchorToken; };

/** The anchor token's target set (an array of target token ids), or null when absent or malformed (the row then stays a GM card). */
export function readTargetSet(anchorToken) {
  const s = flagOf(anchorToken, TARGET_SET_FLAG);
  return Array.isArray(s) && s.every((id) => typeof id === "string") ? [...s] : null;
}

/** The set's members that can still be targeted: live creature combatants whose token id is in `setIds` and that are not 1 mile or more from `trapToken`. */
export function liveMembers(creatures, setIds, { scene, trapToken } = {}) {
  const ids = new Set(setIds ?? []);
  return listOf(creatures).filter((c) => c?.token && ids.has(c.token.id) && c.isDefeated !== true && !isFarAway(scene, trapToken, c.token));
}

// ---------------------------------------------------------------------------------------------------
// The cloud's damage (#3581). The pack's `Objects` item carries a RollOption { option "objects-damage", toggleable, alwaysActive, suboptions
// "2" | "3" | "4" } and a DamageAlteration { mode "upgrade", property "dice-number", selectors ["{item|id}-damage"], value
// "@item.flags.system.rulesSelections.objectsDamage" } on the base 2d12+10: the Strike's dice number IS the selected suboption. pf2e 8.7.2:
// `actor.toggleRollOption("all", option, itemId, true, "<n>")` -> RollOptionRuleElement.toggle(true, "<n>") (not mergeable) does
// `item.update({ "system.rules": [...] })` with `rule.value = true; rule.selection = "<n>"` (on an unlinked token's synthetic actor the update
// lands on the token delta); the next prepare (RollOption #a) writes `item.flags.pf2e.rulesSelections.objectsDamage = Number("<n>")` (in memory only;
// `flags.system` is an alias of `flags.pf2e`) and the DamageAlteration reads that flag. So the helper writes through toggleRollOption and VERIFIES
// by reading back BOTH the rule's `selection` and the prepared item flag (and the Strike's formula when it can be read) before any Strike.
export const OBJECTS_OPTION = "objects-damage";
const camel = (s) => String(s).replace(/-+([a-z0-9])/g, (_, c) => c.toUpperCase());

/**
 * Sets the cloud's dice number to `dice` (2..`max`) on `actor` (the cloud's OWN token actor). Resolves `{ ok: true }` only when the read-back agrees,
 * else `{ ok: false, reason }` (plain English) with the caller applying nothing. Never throws.
 */
export async function setObjectsDice(actor, dice, { max = 4, option = OBJECTS_OPTION, suboptions } = {}) {
  try {
    if (!(Number.isInteger(dice) && dice >= 1 && dice <= max)) return { ok: false, reason: `${dice} dice is outside 1 to ${max}` };
    if (Array.isArray(suboptions) && !suboptions.includes(String(dice))) return { ok: false, reason: `${dice} is not one of the roll option's choices (${suboptions.join(", ")})` };
    const ruleOf = () => Array.from(actor?.rules ?? []).find((r) => r?.key === "RollOption" && r.option === option);
    const rule = ruleOf();
    if (!rule?.item?.id) return { ok: false, reason: `the ${option} roll option was not found on the cloud` };
    if (typeof actor.toggleRollOption !== "function") return { ok: false, reason: "the cloud cannot set a roll option" };
    // Already holding this selection (a cloud at the cap on turn 3+): there is nothing to write. pf2e's RollOption.toggle does `item.update(...) ? value : null`
    // and a no-diff update resolves undefined, so toggleRollOption would return null and read as a refusal (#3581 live). A null is a refusal only for a NEEDED write.
    const alreadySet = String(rule.selection) === String(dice) && rule.value === true;
    if (!alreadySet) {
      const res = await actor.toggleRollOption(rule.domain ?? "all", option, rule.item.id, true, String(dice));
      if (!res) return { ok: false, reason: `the system refused to set the ${option} roll option` };
    }
    const fresh = ruleOf();
    if (!fresh || String(fresh.selection) !== String(dice)) return { ok: false, reason: `the ${option} selection reads ${fresh?.selection} after setting ${dice}` };
    const flag = fresh.item?.flags?.pf2e?.rulesSelections?.[camel(option)];
    if (flag !== dice) return { ok: false, reason: `the prepared selection flag reads ${flag}, not ${dice}` };
    const strike = Array.from(actor.system?.actions ?? []).find((a) => a?.type === "strike");
    const formula = typeof strike?.damage === "function" ? await strike.damage({ getFormula: true }) : null;
    if (typeof formula === "string") {
      const lead = /^\s*(\d+)d\d+/.exec(formula)?.[1];
      if (Number(lead) !== dice) return { ok: false, reason: `the Strike's damage reads "${formula}", not ${dice} dice` };
    }
    return { ok: true };
  } catch (err) {
    return { ok: false, reason: `setting the roll option failed: ${err?.message ?? err}` };
  }
}
