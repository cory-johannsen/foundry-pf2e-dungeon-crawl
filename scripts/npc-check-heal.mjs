// scripts/npc-check-heal.mjs
// #1176: pure recognizer and helpers for the "check, then heal" ability family
// (Instinctual Tinker, Uncanny Tinker): a Crafting check against an adjacent
// construct's or hazard's Fortitude DC, then degree-varying healing (or, for
// the engineer, damage). No imports: it never forms a cycle with the parser
// or dungeon-combat.

import { clearFlag } from "./clear-flag.mjs"; // #3517

const BESTIARY_EFFECT_RE = /^Compendium\.pf2e\.bestiary-effects\.Item\./;
const DICE_RE = /^\d+d\d+(?:[+-]\d+)?$/;

/** The one closed trailing sentence on Vool's copy of the ability: repairing
 * a wooden stake pick (#1249). The parser reports it as `stakePick`; the
 * repair mode itself lives in dungeon-combat.mjs and vool-stake-pick.mjs. */
const STAKE_PICK_TAIL = "Vool can also use this to repair a broken wooden stake pick with a CHECK(crafting|dc:20) check.";

/** HTML -> plain text with each enricher replaced by a closed token, so the
 * whole ability can be matched sentence by sentence. */
function tokenize(html) {
  return String(html ?? "")
    .replace(/<hr\s*\/?>/gi, " ")
    .replace(/@Damage\[([^\[\]]*)\[([a-z,-]+)\]\](?:\{[^}]*\})?/g, (_m, formula, type) => `DMG(${formula.replace(/\s+/g, "")}|${type})`)
    .replace(/@Damage\[([^\[\]]*)\](?:\{[^}]*\})?/g, (_m, formula) => `DMG(${formula.replace(/\s+/g, "")}|none)`)
    .replace(/@Check\[([^\]]*)\](?:\{[^}]*\})?/g, (_m, spec) => `CHECK(${spec})`)
    .replace(/@UUID\[([^\]]+)\](?:\{([^}]*)\})?/g, (_m, uuid, label) => `LINK(${uuid}|${label ?? ""})`)
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

const NAMED = {
  intro:
    /^The morlock(?: engineer)? tinkers with an adjacent construct or mechanical hazard\. They attempt a CHECK\(crafting\|defense:fortitude\) check against the construct's or hazard's Fortitude DC\. /,
  gateNoSuccess: /^The morlock can't succeed if the target's level is more than double the morlock's\. /,
  gateNoBetter: /^The morlock can't get an outcome better than failure if the target's level is more than double the morlock's\. /,
  repair:
    /^This ability reflects hasty battlefield repairs; once a construct or hazard regains Hit Points from this ability, it can't do so again until it's been LINK\([^|)]*\|Repaired\)\. /,
  critSuccess: /^Critical Success The target (?:gains|regains) DMG\(([^|)]+)\|healing\) Hit Points and a \+1 circumstance bonus to attack rolls for 1 minute\. /,
  critDamage:
    /^Alternately, the morlock can deal DMG\(([^|)]+)\|untyped\) damage \(bludgeoning, piercing, or slashing, as chosen by the morlock engineer\) to the construct or hazard\. /,
  successPlain: /^Success The target (?:gains|regains) DMG\(([^|)]+)\|healing\) Hit Points\. /,
  successAsCrit:
    /^Success As critical success, but the target regains DMG\(([^|)]+)\|healing\) Hit Points or the morlock deals DMG\(([^|)]+)\|untyped\) damage\. /,
  critFailure:
    /^Critical Failure The morlock injures (?:itself|themself), taking DMG\(([^|)]+)\|(?:untyped|none)\) damage \(typically bludgeoning, piercing, or slashing, but potentially a different type at the GM's discretion\)\. /,
  // The compiled packs carry an id with an `Effect: ...` label; the raw pack
  // source carries the effect's name and no label (the audit reads that).
  effect: /^LINK\((Compendium\.pf2e\.bestiary-effects\.Item\.[^|]+)\|(?:Effect: )?.*?\)(?: |$)/,
};

/**
 * `null` or the check-then-heal descriptor for an action item:
 * `{ cost, skill, against, targetKinds, reach, levelGate: { factor, mode },
 * repairLimit, degrees: { criticalSuccess, success, failure, criticalFailure } }`.
 * All-or-nothing: every sentence of the text must be consumed by a closed
 * phrase, else `null`. Never throws.
 */
export function parseCheckHeal(item) {
  try {
    return parseUnsafe(item);
  } catch {
    return null;
  }
}

/** Why `parseCheckHeal` rejects an ability that names tinkering; `null` when
 * the text is not near the family at all (audit helper). */
export function explainCheckHealMiss(item) {
  const text = tokenize(item?.system?.description?.value);
  if (!/tinkers with an adjacent construct/i.test(text)) return null;
  if (item?.type !== "action") return "not an action item";
  const cost = Number(item.system?.actions?.value);
  if (!(cost >= 1 && cost <= 3)) return "action cost is not 1-3";
  if (!NAMED.intro.test(text)) return "check phrase is not Crafting vs the target's Fortitude DC";
  return "a sentence is outside the closed grammar (gate, repair limit, degree blocks or trailing text)";
}

function parseUnsafe(item) {
  if (item?.type !== "action") return null;
  const cost = Number(item.system?.actions?.value);
  if (!Number.isInteger(cost) || cost < 1 || cost > 3) return null;
  let text = `${tokenize(item.system?.description?.value)} `;
  const take = (re) => {
    const m = re.exec(text);
    if (!m) return null;
    text = text.slice(m[0].length);
    return m;
  };
  if (!take(NAMED.intro)) return null;
  let mode = null;
  if (take(NAMED.gateNoSuccess)) mode = "noSuccess";
  else if (take(NAMED.gateNoBetter)) mode = "noBetterThanFailure";
  else return null;
  const repairLimit = Boolean(take(NAMED.repair));

  const crit = take(NAMED.critSuccess);
  if (!crit) return null;
  const critHeal = crit[1];
  const critDmg = take(NAMED.critDamage)?.[1] ?? null;
  let success;
  const asCrit = take(NAMED.successAsCrit);
  if (asCrit) {
    if (!critDmg) return null;
    success = { heal: asCrit[1], damage: asCrit[2], asCritical: true };
  } else {
    const plain = take(NAMED.successPlain);
    if (!plain || critDmg) return null;
    success = { heal: plain[1], damage: null, asCritical: false };
  }
  const fail = take(NAMED.critFailure);
  if (!fail) return null;

  text = text.trim();
  const link = NAMED.effect.exec(text);
  if (!link) return null;
  text = text.slice(link[0].length).trim();
  const stakePick = text === STAKE_PICK_TAIL;
  if (text && !stakePick) return null;

  for (const formula of [critHeal, critDmg, success.heal, success.damage, fail[1]]) {
    if (formula !== null && !DICE_RE.test(formula)) return null;
  }
  if (!BESTIARY_EFFECT_RE.test(link[1])) return null;
  const effectUuid = link[1];
  return {
    cost,
    skill: "crafting",
    against: "fortitudeDC",
    targetKinds: ["construct", "hazard"],
    reach: 5,
    levelGate: { factor: 2, mode },
    repairLimit,
    stakePick: stakePick ? { skill: "crafting", dc: 20 } : null,
    degrees: {
      criticalSuccess: { heal: critHeal, damage: critDmg, effectUuid, durationSeconds: 60 },
      success: {
        heal: success.heal,
        damage: success.damage,
        ...(success.asCritical ? { effectUuid, durationSeconds: 60 } : {}),
      },
      failure: null,
      criticalFailure: { selfDamage: fail[1] },
    },
  };
}

const DEGREE_ORDER = ["criticalFailure", "failure", "success", "criticalSuccess"];

/**
 * The degree after the level gate. A target above `factor` x the actor's
 * level cannot be bettered than a failure; a critical failure stays.
 */
export function applyLevelGate({ degree, targetLevel, actorLevel, gate }) {
  const over = Number(targetLevel) > (gate?.factor ?? 2) * Number(actorLevel);
  if (!over) return degree;
  return DEGREE_ORDER.indexOf(degree) > DEGREE_ORDER.indexOf("failure") ? "failure" : degree;
}

/** Whether a target is over the gate. */
export function exceedsLevelGate({ targetLevel, actorLevel, gate }) {
  return Number(targetLevel) > (gate?.factor ?? 2) * Number(actorLevel);
}

/**
 * Bludgeoning unless the target is weak to piercing or slashing: the highest
 * weakness among the three wins, ties go to bludgeoning (then piercing).
 */
export function chooseTinkerDamageType(target) {
  const weaknesses = target?.actor?.system?.attributes?.weaknesses ?? target?.system?.attributes?.weaknesses ?? [];
  let best = "bludgeoning";
  let bestValue = -Infinity;
  for (const type of ["bludgeoning", "piercing", "slashing"]) {
    const entry = Array.from(weaknesses).find((w) => w?.type === type);
    const value = Number.isFinite(entry?.value) ? entry.value : 0;
    if (value > bestValue) {
      best = type;
      bestValue = value;
    }
  }
  return best;
}

/** `Tinker: repair <name> (Crafting vs Fortitude DC <dc>) -- heal <c>/<s>, +1
 * attack on crit` or `Tinker: damage <name> (...) -- <c>/<s>`, plus the gate
 * note when present. Deterministic. */
export function describeCheckHeal(descriptor, { mode = "heal", targetName, dc, gateNote = null }) {
  const { criticalSuccess: c, success: s } = descriptor.degrees;
  const head = `(Crafting vs Fortitude DC ${dc})`;
  let body;
  if (mode === "repairPick") {
    // #1249: a flat DC, no Fortitude DC and no heal.
    return `Tinker: repair ${targetName} (Crafting DC ${dc})`;
  }
  if (mode === "damage") {
    body = `${mode === "damage" ? "damage" : ""} ${targetName} ${head} -- ${c.damage}/${s.damage}`;
  } else {
    const bonus = s.effectUuid ? "+1 attack on success" : "+1 attack on crit";
    body = `repair ${targetName} ${head} -- heal ${c.heal}/${s.heal}, ${bonus}`;
  }
  return `Tinker: ${body.trim()}${gateNote ? ` -- ${gateNote}` : ""}`;
}

/** The note a gated-but-offered target carries. */
export function levelGateNote({ targetLevel, actorLevel }) {
  return `can't do better than failure: target level ${targetLevel} > 2x${actorLevel}`;
}

// ---- Target reading (pure over plain actor objects) ----

export const TINKER_FLAG = "tinkerRepaired";

/** `"construct" | "hazard" | null`. */
export function tinkerTargetKind(actor) {
  if (!actor) return null;
  if (actor.type === "hazard") return "hazard";
  const traits = actor.traits ?? actor.system?.traits?.value;
  if (traits?.has?.("construct")) return "construct";
  if (Array.isArray(traits) && traits.includes("construct")) return "construct";
  return null;
}

/** The target's Fortitude DC as a finite number, else `null` (never rolled
 * against `undefined`). Creature statistics expose `saves.fortitude.dc.value`;
 * a hazard's saves are modifiers, so its DC is 10 + the modifier. */
export function tinkerFortitudeDc(actor) {
  const stat = actor?.saves?.fortitude?.dc?.value;
  if (Number.isFinite(stat)) return stat;
  const direct = actor?.system?.saves?.fortitude?.dc;
  if (Number.isFinite(direct)) return direct;
  if (Number.isFinite(direct?.value)) return direct.value;
  const attr = actor?.system?.attributes?.fortitude?.dc;
  if (Number.isFinite(attr)) return attr;
  if (Number.isFinite(attr?.value)) return attr.value;
  if (actor?.type === "hazard") {
    const mod = actor?.system?.saves?.fortitude?.value;
    if (Number.isFinite(mod)) return 10 + mod;
  }
  return null;
}

/** The target's level as a finite number, else `null`. */
export function tinkerLevel(actor) {
  const level = actor?.system?.details?.level?.value ?? actor?.level;
  return Number.isFinite(level) ? level : null;
}

/** HP fraction (value / max) or `null` when unreadable. */
export function tinkerHpFraction(actor) {
  const hp = actor?.system?.attributes?.hp;
  return typeof hp?.value === "number" && hp.max > 0 ? hp.value / hp.max : null;
}

/** Whether the target carries the once-until-Repaired flag. */
export function isTinkerRepaired(actor, moduleId) {
  return Boolean(actor?.flags?.[moduleId]?.[TINKER_FLAG]);
}

/**
 * Whether (and how) `actor` is a legal Tinker target right now. `side` is
 * "ally" (heal mode) or "enemy" (damage mode, only when the ability has a
 * damage option); `moduleId` names the flag namespace of the repair limit.
 * `{ mode, dc, level, fraction, gateNote }` or `null`. A hazard or construct
 * whose Fortitude DC, level or HP cannot be read is never offered.
 */
export function classifyTinkerTarget({ descriptor, actor, actorLevel, side, moduleId }) {
  const kind = tinkerTargetKind(actor);
  if (!kind || !descriptor.targetKinds.includes(kind)) return null;
  const dc = tinkerFortitudeDc(actor);
  const level = tinkerLevel(actor);
  const fraction = tinkerHpFraction(actor);
  if (dc === null || level === null || fraction === null) return null;
  if (!(actor.system.attributes.hp.value > 0)) return null;
  const gate = descriptor.levelGate;
  const over = exceedsLevelGate({ targetLevel: level, actorLevel, gate });
  if (over && gate.mode === "noSuccess") return null;
  const gateNote = over ? levelGateNote({ targetLevel: level, actorLevel }) : null;
  if (side === "ally") {
    if (!(fraction < 1)) return null;
    if (descriptor.repairLimit && isTinkerRepaired(actor, moduleId)) return null;
    return { mode: "heal", dc, level, fraction, gateNote };
  }
  if (side === "enemy") {
    if (!descriptor.degrees.criticalSuccess.damage) return null;
    return { mode: "damage", dc, level, fraction, gateNote };
  }
  return null;
}

/** Maps a pf2e `degreeOfSuccess` number (0-3) to its name. */
export function degreeName(value) {
  return DEGREE_ORDER[value] ?? null;
}

// ---- Repair limit clearing ----

const TINKER_MODULE_ID = "pf2e-dungeon-crawl";

/**
 * `{ targetUuid }` for a pf2e Repair action chat message that succeeded or
 * critically succeeded against a target (`flags.pf2e.context`: `options`
 * carries `action:repair`, `outcome`, `target.actor` uuid), else `null`.
 */
export function isRepairSuccess(message) {
  const context = message?.flags?.pf2e?.context;
  if (!context || !Array.isArray(context.options) || !context.options.includes("action:repair")) return null;
  if (context.outcome !== "success" && context.outcome !== "criticalSuccess") return null;
  const targetUuid = context.target?.actor ?? message?.flags?.pf2e?.target?.actor ?? null;
  return typeof targetUuid === "string" && targetUuid ? { targetUuid } : null;
}

/** Clears the once-until-Repaired flag on an actor or token. `true` when a
 * flag was cleared; never throws. */
export async function clearTinkerLimit(actorOrToken, moduleId = TINKER_MODULE_ID) {
  try {
    const actor = actorOrToken?.actor ?? actorOrToken;
    if (!actor || !isTinkerRepaired(actor, moduleId)) return false;
    await clearFlag(actor, moduleId, TINKER_FLAG);
    return true;
  } catch (err) {
    console.error(`${moduleId} | #1176: clearing the Tinker repair limit failed:`, err?.message);
    return false;
  }
}

/** `createChatMessage` handler: a successful Repair on a creature or hazard
 * that carries the limit clears it. Active GM only; never throws. */
export async function handleRepairForTinker(message, { isActiveGm, fromUuid }) {
  try {
    if (!isActiveGm) return;
    const repair = isRepairSuccess(message);
    if (!repair) return;
    const doc = await fromUuid(repair.targetUuid);
    await clearTinkerLimit(doc);
  } catch (err) {
    console.error(`${TINKER_MODULE_ID} | #1176: Repair hook failed:`, err?.message);
  }
}
