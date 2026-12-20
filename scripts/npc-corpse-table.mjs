/**
 * #1685: the reviewed exceptions to #982's one accepted corpse text. The
 * table data/npc-corpse-abilities.json pins each accepted variant to its
 * compendium text by `descriptionHash` (a changed text disables only that
 * entry); `corpseEntryFor` finds an item's entry and `descriptorFromCorpseEntry`
 * turns it into the descriptor `parseSelfAbility` returns, so the existing
 * corpse vocabulary and executor handle it. Pure apart from the loader's fetch.
 */
import { descriptionHash } from "./npc-prose-table.mjs";

const MODULE_ID = "pf2e-dungeon-crawl";

const SIZES = Object.freeze(["tiny", "sm", "med", "lg", "huge", "grg"]);
const EFFECT_KINDS = Object.freeze(["heal", "tempHp", "extractBones", "selfEffect", "claim", "healAndEffect"]);
const isObj = (v) => v !== null && typeof v === "object" && !Array.isArray(v);
const isStrList = (v) => Array.isArray(v) && v.length > 0 && v.every((t) => typeof t === "string" && t);
const posInt = (v) => Number.isInteger(v) && v > 0;

/** Corpse abilities this ticket reviewed and left out: each carries a benefit
 * or an alternative the module cannot apply, so the completeness rule leaves
 * the whole text out. Pinned by hash so the audit test notices a change. */
export const LEFT_OUT_CORPSE_ABILITIES = Object.freeze([
  { name: "Absorb Memories", actor: "Leng Ghoul", descriptionHash: "190813e91a67c7", reason: "grants an Occultism check to learn a memory the GM chooses; the module cannot apply it" },
  { name: "Consume Flesh", actor: "Canker Cultist", descriptionHash: "0ac47cefd7f718", reason: "offers an alternative: a specially prepared lump of decaying flesh (a second flesh source the module has no item for) with a different amount" },
]);

/** INERT STUB (#3041, tests first): the real list lands in Task 4. */
export const NEVER_OFFERED_REQUIREMENT_ABILITIES = Object.freeze([]);

function corpseProblems(c) {
  const p = [];
  if (!isObj(c)) return ["corpse must be an object"];
  if (c.maxAgeSeconds !== null && !posInt(c.maxAgeSeconds)) p.push("corpse.maxAgeSeconds must be a positive integer or null");
  if (c.minSize !== undefined && !SIZES.includes(c.minSize)) p.push(`corpse.minSize must be one of ${SIZES.join("/")}`);
  if (c.maxSize !== undefined && !SIZES.includes(c.maxSize)) p.push(`corpse.maxSize must be one of ${SIZES.join("/")}`); // #2301
  if (c.claimWindowSeconds !== undefined && !posInt(c.claimWindowSeconds)) p.push("corpse.claimWindowSeconds must be a positive integer"); // #2301
  for (const k of ["requireTraits", "excludeTraits", "orNames"]) if (c[k] !== undefined && !isStrList(c[k])) p.push(`corpse.${k} must be a non-empty list of strings`);
  for (const k of ["sameSpace", "allowNonFlesh", "helpedKillBySelf", "foeOnly"]) if (c[k] !== undefined && typeof c[k] !== "boolean") p.push(`corpse.${k} must be a boolean`);
  if (typeof c.oncePerCorpse !== "boolean") p.push("corpse.oncePerCorpse must be a boolean");
  return p;
}

function effectProblems(e) {
  if (!isObj(e) || !EFFECT_KINDS.includes(e.kind)) return [`effect.kind must be one of ${EFFECT_KINDS.join("/")}`];
  if (e.kind === "heal") return /^[1-9]\d?d[1-9]\d?([+-]\d+)?$/.test(String(e.formula)) ? [] : ["effect.formula must be a dice formula"];
  if (e.kind === "tempHp") {
    const p = [];
    if (!posInt(e.amount)) p.push("effect.amount must be a positive integer");
    if (e.effectUuid !== undefined && !/^Compendium\.pf2e\.bestiary-effects\.Item\.[A-Za-z0-9]{16}$/.test(String(e.effectUuid))) p.push("effect.effectUuid must be a bestiary-effects uuid");
    if (e.durationSeconds !== undefined && !posInt(e.durationSeconds)) p.push("effect.durationSeconds must be a positive integer");
    return p;
  }
  if (e.kind === "claim") { // #2301: Claim Corpse (heal and the two linked effects)
    const p = [];
    if (!/^[1-9]\d?d[1-9]\d?([+-]\d+)?$/.test(String(e.heal))) p.push("effect.heal must be a dice formula");
    for (const k of ["fleshyUuid", "skeletalUuid"]) if (!/^Compendium\.pf2e\.bestiary-effects\.Item\.[A-Za-z0-9]{16}$/.test(String(e[k]))) p.push(`effect.${k} must be a bestiary-effects uuid`);
    return p;
  }
  if (e.kind === "healAndEffect") { // #3041: a dice heal and a linked timed effect (Yurgak's Consume Flesh)
    const p = [];
    if (!/^[1-9]\d?d[1-9]\d?([+-]\d+)?$/.test(String(e.formula))) p.push("effect.formula must be a dice formula");
    if (!/^Compendium\.pf2e\.bestiary-effects\.Item\.[A-Za-z0-9]{16}$/.test(String(e.effectUuid))) p.push("effect.effectUuid must be a bestiary-effects uuid");
    if (e.cardNote !== undefined && !(typeof e.cardNote === "string" && e.cardNote)) p.push("effect.cardNote must be a non-empty string");
    return p;
  }
  if (e.kind === "selfEffect") { // #2088: the linked effect only (Blood Soak)
    return /^Compendium\.pf2e\.bestiary-effects\.Item\.[A-Za-z0-9]{16}$/.test(String(e.effectUuid)) ? [] : ["effect.effectUuid must be a bestiary-effects uuid"];
  }
  const p = [];
  if (!posInt(e.tempHp)) p.push("effect.tempHp must be a positive integer");
  if (!posInt(e.tempHpSeconds)) p.push("effect.tempHpSeconds must be a positive integer");
  if (!isStrList(e.quickenedRestrictTo)) p.push("effect.quickenedRestrictTo must be a non-empty list");
  return p;
}

function entryProblems(e) {
  if (!isObj(e)) return ["entry must be an object"];
  const p = [];
  if (!/^[a-z0-9][a-z0-9-]*$/.test(String(e.key))) p.push("key must be a slug");
  if (typeof e.name !== "string" || !e.name) p.push("name required");
  if (!/^[0-9a-f]{14}$/.test(String(e.descriptionHash))) p.push("descriptionHash must be 14 hex digits");
  if (!(Number.isInteger(e.cost) && e.cost >= 1 && e.cost <= 3)) p.push("cost must be 1-3");
  p.push(...corpseProblems(e.corpse), ...effectProblems(e.effect));
  if (typeof e.destroysCorpse !== "boolean") p.push("destroysCorpse must be a boolean");
  if (typeof e.reviewer !== "string" || e.reviewer.length < 10) p.push("reviewer note required");
  return p;
}

/** Validates the shipped table: `{ entries, problems }`. A bad or duplicate
 * entry is dropped with a problem; the rest still load. Mirrors the JSON schema. */
export function validateCorpseTable(raw) {
  const entries = [];
  const problems = [];
  if (!isObj(raw) || !Array.isArray(raw.entries)) return { entries, problems: ["table must be an object with an entries array"] };
  const seenKeys = new Set();
  const seenHashes = new Set();
  raw.entries.forEach((e, i) => {
    const where = `entries[${i}]${isObj(e) && e.key ? ` (${e.key})` : ""}`;
    const bad = entryProblems(e);
    if (bad.length) return problems.push(...bad.map((m) => `${where}: ${m}`));
    const hashKey = `${e.name}|${e.descriptionHash}`;
    if (seenKeys.has(e.key) || seenHashes.has(hashKey)) return problems.push(`${where}: duplicate key or name and descriptionHash`);
    seenKeys.add(e.key);
    seenHashes.add(hashKey);
    entries.push(e);
  });
  return { entries, problems };
}

let TABLE_CACHE = null;

/** The validated shipped table. Never rejects: a failure logs and yields no
 * entries (the exceptions are not offered); failures are not cached. */
export async function loadCorpseTable() {
  if (TABLE_CACHE) return TABLE_CACHE;
  try {
    const res = await fetch(`modules/${MODULE_ID}/data/npc-corpse-abilities.json`);
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const { entries, problems } = validateCorpseTable(await res.json());
    for (const problem of problems) console.error(`${MODULE_ID} | #1685: skipping corpse-table ${problem}`);
    TABLE_CACHE = entries;
    return entries;
  } catch (err) {
    console.error(`${MODULE_ID} | #1685: corpse table unavailable:`, err?.message ?? err);
    return [];
  }
}

/** The loaded table, or [] before `loadCorpseTable` has resolved. */
export function getCorpseTable() {
  return TABLE_CACHE ?? [];
}

/** Test seam: replaces (or clears, with null) the cached table. */
export function setCorpseTable(entries) {
  TABLE_CACHE = entries;
}

/** The table entry whose name and description hash match `item`, or null. */
export function corpseEntryFor(item, table = getCorpseTable()) {
  if (!item || !Array.isArray(table) || !table.length) return null;
  const hash = descriptionHash(item?.system?.description?.value);
  return table.find((e) => e.name === item.name && e.descriptionHash === hash) ?? null;
}

/** The `parseSelfAbility` descriptor for a table entry. `corpse` carries the
 * filters `eligibleCorpsesFor` passes to `corpsesNear` (`maxAgeSeconds` null
 * becomes Infinity: no age limit). */
export function descriptorFromCorpseEntry(entry) {
  const c = entry.corpse;
  const maxAgeSeconds = c.maxAgeSeconds === null ? Infinity : c.maxAgeSeconds;
  const corpse = {
    maxAgeSeconds,
    oncePerCorpse: c.oncePerCorpse,
    minSize: c.minSize ?? null,
    maxSize: c.maxSize ?? null, // #2301
    claimWindowSeconds: c.claimWindowSeconds ?? null, // #2301: no corpselight claimed it within this many seconds
    requireTraits: c.requireTraits ?? null,
    orNames: c.orNames ?? null,
    excludeTraits: c.excludeTraits ?? null,
    sameSpace: !!c.sameSpace,
    allowNonFlesh: !!c.allowNonFlesh,
    helpedKillBySelf: !!c.helpedKillBySelf, // #2088: the user helped kill the creature
    foeOnly: !!c.foeOnly, // #2088: the slain creature was a foe of the user
    destroysCorpse: entry.destroysCorpse,
  };
  const e = entry.effect;
  let family;
  let params;
  if (e.kind === "heal") {
    family = "selfHeal";
    params = { formula: e.formula };
  } else if (e.kind === "tempHp") {
    family = "corpseTempHp";
    params = { amount: e.amount, effectUuid: e.effectUuid ?? null, durationSeconds: e.durationSeconds ?? null };
  } else if (e.kind === "claim") {
    family = "corpseClaim"; // #2301
    params = { formula: e.heal, fleshyUuid: e.fleshyUuid, skeletalUuid: e.skeletalUuid };
  } else if (e.kind === "healAndEffect") {
    family = "corpseHealEffect"; // #3041
    params = { formula: e.formula, effectUuid: e.effectUuid, cardNote: e.cardNote ?? null };
  } else if (e.kind === "selfEffect") {
    family = "corpseSelfEffect"; // #2088
    params = { effectUuid: e.effectUuid };
  } else {
    family = "corpseExtractBones";
    params = { tempHp: e.tempHp, tempHpSeconds: e.tempHpSeconds, restrictTo: [...e.quickenedRestrictTo], destroysCorpse: true };
  }
  return {
    family,
    cost: entry.cost,
    frequency: null,
    requirements: [{ type: "corpseNear", adjacent: !corpse.sameSpace, sameSpace: corpse.sameSpace, maxAgeSeconds }],
    rechargeFormula: null,
    crossRecharge: null,
    glowRider: false,
    corpse,
    conditions: [],
    params,
    corpseEntryKey: entry.key,
  };
}
