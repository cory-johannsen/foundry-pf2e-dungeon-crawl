/**
 * #2758: the Millindemalion's Hat Toss: "a ranged attack roll with a +27 modifier and a range increment of 20 feet. On a hit, the target
 * must succeed at a Will saving throw (DC 33) or experience the listed effect for 1d4+1 rounds. If the millindemalion critically succeeds at
 * the ranged Strike, the target takes a -4 circumstance penalty on the save. A target can only wear one millindemalion hat at a time; a new
 * hat replaces any previous hat." The reviewed table (data/npc-hat-toss.json) pins the item by `descriptionHash` and the item's own `@Check`
 * save and DC; this file holds its validator, loader, matcher, the hat choice and the executor. A leaf: no combat-module imports; the
 * combat code's steps arrive in the `core` bag (`hatCore` in dungeon-combat.mjs). Shaped like npc-strike-save.mjs.
 *
 * The module chooses the hat (the rules let the creature choose; `scoreHat`). The attack is offered as the `hatToss` strike shape, one candidate per target.
 */
import { descriptionHash } from "./npc-prose-table.mjs";
import { troopConditionValue, troopHasCondition } from "./troop-segments.mjs"; // #3480

const MODULE_ID = "pf2e-dungeon-crawl";
const TAG = `${MODULE_ID} | #2758:`;
const isObj = (v) => v !== null && typeof v === "object" && !Array.isArray(v);
const isStr = (v) => typeof v === "string" && v.length > 0;
const posInt = (v) => Number.isInteger(v) && v > 0;
const SLUG = /^[a-z-]+$/;
export const HAT_NAMES = Object.freeze(["Befuddling Bowler", "Bewitching Beret", "Dazzling Deerstalker", "Fettering Fedora", "Tiring Tricorne"]);
/** Range increments past which the attack cannot be made (the usual PF2e limit for a ranged Strike). */
export const MAX_INCREMENTS = 6;

const noExtra = (o, allowed, where, p) => {
  for (const k of Object.keys(o)) if (!allowed.includes(k)) p.push(`${where}: unknown field ${JSON.stringify(k)}`);
};

function hatProblems(h, i) {
  const p = [];
  const where = `hats[${i}]`;
  if (!isObj(h)) return [`${where} must be an object`];
  noExtra(h, ["name", "conditions", "penalty", "fascinatedBy"], where, p);
  if (!HAT_NAMES.includes(h.name)) p.push(`${where}.name must be one of the five hats`);
  if (h.conditions !== undefined) {
    if (!Array.isArray(h.conditions)) p.push(`${where}.conditions must be an array`);
    else for (const c of h.conditions) {
      if (!isObj(c) || !SLUG.test(String(c.slug))) { p.push(`${where}.conditions needs a slug`); continue; }
      noExtra(c, ["slug", "value"], `${where}.conditions`, p);
      if (c.value !== undefined && !posInt(c.value)) p.push(`${where}.conditions value must be a positive integer`);
    }
  }
  if (h.penalty !== undefined) {
    const q = h.penalty;
    if (!isObj(q) || !Array.isArray(q.selectors) || !q.selectors.every(isStr) || !isStr(q.type) || !Number.isInteger(q.value) || q.value >= 0) p.push(`${where}.penalty must be { selectors, type, value } with a negative value`);
    else noExtra(q, ["selectors", "type", "value"], `${where}.penalty`, p);
  }
  if (h.fascinatedBy !== undefined && h.fascinatedBy !== "self") p.push(`${where}.fascinatedBy must be "self" when present`);
  if (!(h.conditions?.length || h.penalty)) p.push(`${where} needs a condition or a penalty`);
  return p;
}

function entryProblems(e) {
  const p = [];
  if (!isObj(e)) return ["entry must be an object"];
  noExtra(e, ["key", "name", "descriptionHash", "cost", "attackModifier", "rangeIncrementFeet", "save", "criticalSavePenalty", "durationFormula", "hats", "reviewer", "fixture"], "entry", p);
  if (!/^hat-toss\|[a-z0-9-]+$/.test(String(e.key))) p.push("key must be hat-toss|<slug>");
  if (!isStr(e.name)) p.push("name required");
  if (!/^[0-9a-f]{14}$/.test(String(e.descriptionHash))) p.push("descriptionHash must be 14 hex digits");
  if (!Number.isInteger(e.cost) || e.cost < 1 || e.cost > 3) p.push("cost must be 1 to 3");
  if (!Number.isInteger(e.attackModifier)) p.push("attackModifier must be an integer");
  if (!posInt(e.rangeIncrementFeet)) p.push("rangeIncrementFeet must be a positive integer");
  const s = e.save;
  if (!isObj(s) || s.type !== "will" || !posInt(s.dc)) p.push("save must be { type: \"will\", dc }");
  else noExtra(s, ["type", "dc"], "save", p);
  if (!posInt(e.criticalSavePenalty)) p.push("criticalSavePenalty must be a positive integer");
  if (!/^\d+d\d+(\+\d+)?$/.test(String(e.durationFormula))) p.push("durationFormula must look like 1d4+1");
  if (!Array.isArray(e.hats) || e.hats.length !== HAT_NAMES.length) p.push(`hats must list exactly the ${HAT_NAMES.length} hats`);
  else {
    e.hats.forEach((h, i) => p.push(...hatProblems(h, i)));
    if (new Set(e.hats.map((h) => h?.name)).size !== e.hats.length) p.push("hats must be distinct");
  }
  if (!isStr(e.reviewer)) p.push("reviewer required");
  const f = e.fixture;
  if (!isObj(f) || f.name !== e.name || f.descriptionHash !== e.descriptionHash || f.cost !== e.cost) p.push("fixture must be { name, cost, descriptionHash } matching the entry");
  return p;
}

/** Validates the shipped table: `{ entries, problems }`. A bad or duplicate entry is dropped with a problem; the rest still load. */
export function validateHatTossTable(raw) {
  const entries = [];
  const problems = [];
  if (!isObj(raw) || !Array.isArray(raw.entries)) return { entries, problems: ["table must be an object with an entries array"] };
  const pins = new Set();
  raw.entries.forEach((e, i) => {
    const where = `entries[${i}]${isObj(e) && e.key ? ` (${e.key})` : ""}`;
    const bad = entryProblems(e);
    if (bad.length) return problems.push(...bad.map((m) => `${where}: ${m}`));
    const pin = `${e.name}|${e.descriptionHash}`;
    if (pins.has(pin)) return problems.push(`${where}: duplicate name and descriptionHash`);
    pins.add(pin);
    entries.push(e);
  });
  return { entries, problems };
}

let TABLE_CACHE = null;

/** The validated shipped table. Never rejects: a failure logs and yields no entries; failures are not cached. */
export async function loadHatTossTable() {
  if (TABLE_CACHE) return TABLE_CACHE;
  try {
    const res = await fetch(`modules/${MODULE_ID}/data/npc-hat-toss.json`);
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const { entries, problems } = validateHatTossTable(await res.json());
    for (const problem of problems) console.error(`${TAG} skipping hat-toss table ${problem}`);
    TABLE_CACHE = entries;
    return entries;
  } catch (err) {
    console.error(`${TAG} hat-toss table unavailable:`, err?.message ?? err);
    return [];
  }
}

export const getHatTossTable = () => TABLE_CACHE ?? [];
/** Test seam: replaces (or clears, with null) the cached table. */
export const setHatTossTable = (entries) => { TABLE_CACHE = entries; };

const CHECK_RE = /@Check\[will\|dc:(\d+)/;
const ATTACK_RE = /@Check\[[a-z-]+\|against:ac\]\{\+(\d+)\}/;

/** The entry whose name and description hash match `item`, whose Will DC and attack modifier equal the numbers the item's own text carries; else null. */
export function hatTossEntryFor(item, table = getHatTossTable()) {
  if (!item || !Array.isArray(table) || !table.length) return null;
  const html = String(item.system?.description?.value ?? "");
  const hash = descriptionHash(html);
  const entry = table.find((e) => e.name === item.name && e.descriptionHash === hash);
  if (!entry) return null;
  const save = html.match(CHECK_RE);
  const attack = html.match(ATTACK_RE);
  if (!save || Number(save[1]) !== entry.save.dc || !attack || Number(attack[1]) !== entry.attackModifier) return null;
  return entry;
}

/**
 * The hats in the order the module would pick them for `target`: a spellcaster gets Befuddling Bowler first (Stupefied hits its spell
 * DCs and attacks), anyone else Tiring Tricorne (Slowed costs an action), then Dazzling Deerstalker, Fettering Fedora and Befuddling
 * Bowler; Bewitching Beret last (a fascinated creature stops caring only until something hostile acts against it, which an attack
 * on it does). A hat whose condition the target already has at least that strongly goes behind the others.
 */
export function scoreHat(entry, target) {
  const casts = (target?.actor?.spellcasting?.contents?.length ?? target?.actor?.spellcasting?.size ?? 0) > 0;
  const order = casts
    ? ["Befuddling Bowler", "Tiring Tricorne", "Dazzling Deerstalker", "Fettering Fedora", "Bewitching Beret"]
    : ["Tiring Tricorne", "Dazzling Deerstalker", "Fettering Fedora", "Befuddling Bowler", "Bewitching Beret"];
  const has = (c) => {
    return troopHasCondition(target?.actor, c.slug) && (c.value == null || troopConditionValue(target?.actor, c.slug) >= c.value);
  };
  const redundant = (h) => (h.conditions ?? []).length > 0 && h.conditions.every(has);
  const rank = (h) => order.indexOf(h.name) + (redundant(h) ? 10 : 0);
  return [...entry.hats].sort((x, y) => rank(x) - rank(y));
}

const phrase = (c) => `${c.slug}${c.value != null ? ` ${c.value}` : ""}`;
const hatEffects = (hat) => [...(hat.conditions ?? []).map(phrase), ...(hat.penalty ? [`${hat.penalty.value} ${hat.penalty.type} to ${hat.penalty.selectors.join("/")}`] : [])].join(", ");

/** The one-line summary the reasoning model sees for an offered Hat Toss. */
export function describeHatToss(entry, targetName) {
  return `ranged attack (+${entry.attackModifier}, ${entry.rangeIncrementFeet}-ft increments) on ${targetName}; hit: Will DC ${entry.save.dc} or a hat for ${entry.durationFormula} rounds (${entry.hats.map((h) => `${h.name}: ${hatEffects(h)}`).join("; ")})`;
}

/** The squares (of `gridDistanceFt`) the attack reaches: six range increments. */
export const hatTossRangeSquares = (entry, gridDistanceFt) => Math.floor((entry.rangeIncrementFeet * MAX_INCREMENTS) / gridDistanceFt);

/**
 * Removes the hat `target` already wears (flag `hatToss` on the combat: `{ [targetId]: { hat, slugs, penalty } }`): the tracked conditions
 * it applied (their expiry entries sourced from this ability) and its Speed-penalty effect. Never throws.
 */
async function removePreviousHat(combat, target, itemName, core) {
  try {
    const record = combat.getFlag(MODULE_ID, "hatToss")?.[target.id];
    if (!record) return null;
    const expiries = combat.getFlag(MODULE_ID, "npcAbilityExpiry") ?? [];
    const mine = expiries.filter((e) => e.targetId === target.id && e.source === itemName && (record.slugs ?? []).includes(e.conditionSlug));
    if (mine.length) await combat.setFlag(MODULE_ID, "npcAbilityExpiry", expiries.filter((e) => !mine.includes(e)));
    for (const entry of mine) await core.removeTrackedCondition(combat, entry);
    for (const effect of [...(target.actor?.itemTypes?.effect ?? [])]) {
      if (effect?.flags?.[MODULE_ID]?.npcAbilityPenalty && effect.name === `${itemName} (penalty)`) await effect.delete?.();
    }
    return record.hat;
  } catch (err) {
    console.error(`${TAG} removing the previous hat failed:`, err?.message ?? err);
    return null;
  }
}

/**
 * One Hat Toss: a ranged attack roll against the target's AC (the entry's modifier, the turn's multiple attack penalty, -2 per range
 * increment past the first, cover), on a hit the Will save (a critical hit gives -4 on it, applied as +4 to the DC: the same
 * result), on a failure the chosen hat for `1d4+1` rounds rolled then, replacing any hat the target already wears. Never throws: a failing
 * step is a GM line. Returns `{ attacks, strikeRecords, results, gmLines }`.
 */
export async function executeHatToss(combat, combatant, item, descriptor, target, core) {
  const { entry } = descriptor.params;
  const gmLines = [];
  const text = [];
  const gridDistanceFt = combat.scene?.grid?.distance ?? 5;
  const { mapIncrement } = core.getAgentTurnState(combat, combatant.id);
  const feet = core.distanceFeet(combat, combatant, target);
  const increments = Math.max(1, Math.ceil(feet / entry.rangeIncrementFeet));
  if (increments > MAX_INCREMENTS) return { aborted: true, reason: "out of range" };
  const penalty = core.maneuverMapPenalty({ attackNumber: mapIncrement + 1, weaponIsAgile: false }) - 2 * (increments - 1);
  let outcome = null;
  try {
    outcome = await core.withCoverBonus(combat, combatant, target, async () => {
      const ac = target.actor?.armorClass?.value ?? target.actor?.system?.attributes?.ac?.value;
      const roll = new core.Roll(`1d20 + ${entry.attackModifier}${penalty ? ` - ${Math.abs(penalty)}` : ""}`);
      await roll.evaluate();
      try {
        await roll.toMessage?.({ flavor: `${item.name}: ranged attack vs ${target.name ?? target.id}` });
      } catch (err) {
        console.warn(`${TAG} posting ${item.name}'s roll failed:`, err?.message);
      }
      return typeof ac === "number" ? core.degreeOfSuccess(roll.total, ac, core.naturalD20(roll)) : null;
    });
  } catch (err) {
    console.error(`${TAG} ${item.name}'s attack roll failed:`, err?.message ?? err);
    gmLines.push(`${item.name}: the attack roll failed -- resolve it by hand`);
  }
  const outcomes = outcome ? [outcome] : [];
  text.push(core.strikeResultText(outcomes));
  if (outcome == null && !gmLines.length) gmLines.push(`${item.name}: no AC to compare -- resolve it by hand`);
  if (core.isHitOutcome(outcome) && !target.isDefeated) {
    try {
      const crit = outcome === "criticalSuccess";
      const saved = await core.rollSave(combatant, target, item, { save: "will", dc: entry.save.dc + (crit ? entry.criticalSavePenalty : 0), traits: item.system?.traits?.value ?? [], rollOptions: [] });
      if (!saved) {
        text.push(`will DC ${entry.save.dc}: no save result`);
        gmLines.push(`${target.name ?? target.id}: will DC ${entry.save.dc}: no save result -- resolve by hand`);
      } else {
        text.push(`will DC ${entry.save.dc}${crit ? ` (-${entry.criticalSavePenalty} on the critical hit)` : ""}: ${saved}`);
        if (saved === "failure" || saved === "criticalFailure") {
          const hat = scoreHat(entry, target)[0];
          const duration = new core.Roll(entry.durationFormula);
          await duration.evaluate();
          const rounds = Math.max(1, Number(duration.total) || 1);
          const replaced = await removePreviousHat(combat, target, item.name, core);
          const degree = {
            conditions: (hat.conditions ?? []).map((c) => ({ ...c, durationSeconds: rounds * 6 })),
            penalties: hat.penalty ? [{ ...hat.penalty, durationSeconds: rounds * 6 }] : [],
          };
          const applied = await core.applyDegree(combat, combatant, item, target, degree);
          await combat.setFlag(MODULE_ID, "hatToss", { [target.id]: { hat: hat.name, slugs: (hat.conditions ?? []).map((c) => c.slug) } });
          text.push(`${hat.name} for ${rounds} round${rounds === 1 ? "" : "s"}${applied && applied !== "no effect" ? ` (${applied})` : ""}${replaced ? `, replacing ${replaced}` : ""}`);
          if (hat.fascinatedBy === "self") gmLines.push(`${item.name}: ${target.name ?? target.id} is fascinated by ${combatant.name ?? combatant.id} and the beret`);
        } else {
          text.push("the hat falls to pieces");
        }
      }
    } catch (err) {
      console.error(`${TAG} ${item.name}'s save or hat failed:`, err?.message ?? err);
      gmLines.push(`${item.name}: the save or the hat failed (${err?.message}) -- resolve it by hand`);
    }
  }
  return {
    attacks: 1,
    strikeRecords: [{ slug: null, targetId: target.id, outcome: outcome ?? null }],
    results: [{ targetId: target.id, text: text.join("; "), tone: core.strikeTone(outcomes) }],
    gmLines,
  };
}
