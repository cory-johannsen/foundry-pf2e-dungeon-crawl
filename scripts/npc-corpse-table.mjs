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
  // #3045 (capability #1685): the unmodeled-target abilities reviewed (pf2e 8.7.2) and correctly never offered. Pinned by hash like the rows above.
  { name: "Feast", actor: "Zombie Horse", descriptionHash: "1f84d3519cfac7", reason: "the corpse half fits (a helpless creature or a corpse that died within the hour, 1 HP), but \"if the creature is alive, the zombie horse deals damage equal to its jaws damage\" is a damage effect on a living victim the corpse table cannot apply, so the completeness rule leaves the whole text out" },
  { name: "Feast", actor: "Zombie Riding Horse", descriptionHash: "0b992a43af1973", reason: "a jaws Strike against an adjacent living creature or one that died in the past hour, and only \"on a success\" does it heal 1d6; the corpse table has no heal-on-Strike-success rider" },
  { name: "Feast", actor: "Zombie Warhorse", descriptionHash: "10e60b6a739ba0", reason: "a jaws Strike against an adjacent living creature or one that died in the past hour, and only \"on a success\" does it heal 2d6; the corpse table has no heal-on-Strike-success rider" },
  { name: "Feast", actor: "Enduring Zombie Hulk", descriptionHash: "113363828f726e", reason: "adjacent to a helpless or unconscious creature or a creature that died in the past hour, it heals 8 and deals the creature 2d10+13 bludgeoning damage; the corpse half fits (no age limit beyond the hour, 8 HP), but the damage lands on a living helpless or unconscious victim, which the corpse table cannot apply, and a helpless or unconscious living creature is not a corpse, so the completeness rule leaves the whole text out" },
  { name: "Soak Cap", actor: "Brensen Firecask", descriptionHash: "145e39877e96e6", reason: "the blood branch matches Blood Soak, but the text also allows red wine \"opened by Brensen within the last minute\" and no wine item or state exists to test, so the alternative cannot be applied" },
  { name: "Subsume", actor: "Tyrroicese", descriptionHash: "0a9a487f885287", reason: "holds an adjacent dying creature inside itself (a held, dying state), gains one or two of its abilities at the GM's discretion, and an adjacent creature extracts it with an Athletics check; none of that can be applied" },
  { name: "Soul Gorge", actor: "Soul Glutton", descriptionHash: "098684d0ee37c6", reason: "casts mind reading on a dying creature, forces it to attempt a recovery check, heals 30 with the excess as 24-hour temporary HP, and restricts later resurrection with a flat check; the spell cast, the death-by-recovery-check branch and the resurrection rule have no model" },
  { name: "Soul Lock", actor: "Cacodaemon", descriptionHash: "15051853ef5cd3", reason: "ingests a soul that died within the minute into a gem (Hardness 2, HP 8) that makes raising the dead need a Religion DC 30 check, and a fiend can later ingest the gem for fast healing 5; the gem, the resurrection rule and the fiend's later benefit have no model" },
]);

/**
 * #3041: the requirement-predicate abilities reviewed and correctly never offered, each with the reason (pf2e 8.7.2 text) and the ticket that
 * owns the capability it would need. Every creature is pinned by the `descriptionHash` of its item, so the audit (tools/npc-self-audit.mjs) marks
 * a row `correctlyNeverOffered` only while the text is the reviewed one: a changed text changes the golden row and fails its test. Consume Flesh
 * (Canker Cultist) is in LEFT_OUT_CORPSE_ABILITIES above.
 */
export const NEVER_OFFERED_REQUIREMENT_ABILITIES = Object.freeze([
  Object.freeze({
    ability: "Drain Thoughts", ticket: 1684,
    reason: "the user also \"views one of the victim's memories\" (and may alter it as Rewrite Memory), a benefit the module cannot give, so the completeness rule leaves the whole text out",
    creatures: Object.freeze([
      Object.freeze({ actor: "Kemnebi", descriptionHash: "15607c1e5a4334" }),
      Object.freeze({ actor: "Vampire Taviah", descriptionHash: "0fea9245d57be0" }),
      Object.freeze({ actor: "Vetalarana Emergent", descriptionHash: "1c3316f9d75af9" }),
      Object.freeze({ actor: "Vetalarana Manipulator", descriptionHash: "1e8a0e9e0b641f" }),
    ]),
  }),
  Object.freeze({
    ability: "Drain Qi", ticket: 1684,
    reason: "the victim \"can spend 1 Focus Point\" to avoid the drain if it can cast ki spells, and no spell in the pf2e packs carries a qi or ki trait, so the module cannot tell who can (checked and decided in #1684)",
    creatures: Object.freeze([
      Object.freeze({ actor: "Kannijo", descriptionHash: "00385eac09cda7" }),
      Object.freeze({ actor: "Minister Of Tumult", descriptionHash: "114dfec504f286" }),
      Object.freeze({ actor: "Provincial Jiang-shi", descriptionHash: "01fd31216e3b92" }),
    ]),
  }),
  Object.freeze({
    ability: "Drink Blood", ticket: 1684,
    reason: "Zinogyvaz \"may inject the victim with vampire drider venom\" and data/npc-afflictions.json holds no such entry; the rest is the modeled drink shape, but the venom is a benefit the module cannot give",
    creatures: Object.freeze([Object.freeze({ actor: "Zinogyvaz", descriptionHash: "0cd1ca33a8c957" })]),
  }),
  Object.freeze({
    ability: "Absorb Memories", ticket: 1685,
    reason: "the corpse must be \"a creature that retains flesh on its bones\", which no corpse record identifies (offering it on any corpse would over-offer), and it also grants an Occultism check to learn a memory the GM chooses",
    creatures: Object.freeze([Object.freeze({ actor: "Leng Ghoul", descriptionHash: "190813e91a67c7" })]),
  }),
  Object.freeze({
    ability: "Restore My Masterpiece", ticket: 1759,
    reason: "the target is an \"aberration or creature they modified using fleshwarping\" and no actor data names the modified creatures (an aberration-only filter would be incomplete), and a healer's toolkit must be held (#1759)",
    creatures: Object.freeze([Object.freeze({ actor: "Fleshwarper", descriptionHash: "1a4fb4b970cd14" })]),
  }),
  Object.freeze({
    ability: "Hunter's Onslaught", ticket: 1760,
    reason: "\"favored game\" names no readable predicate, the allies' half bonus has no mechanism, and the Fascinated condition and 10 temporary HP for the length of the onslaught are not run by the marked-target family (#1590)",
    creatures: Object.freeze([Object.freeze({ actor: "Monster Hunter", descriptionHash: "0f6e5f32feff74" })]),
  }),
  Object.freeze({
    ability: "One for All", ticket: 1758,
    reason: "an adjacent-ally bonus that stacks across creatures to +2, judged as creatures move; the module has no adjacency aura with stacking",
    creatures: Object.freeze([Object.freeze({ actor: "Musketeer", descriptionHash: "0f795f2cf60dce" })]),
  }),
]);

/** #3041: the reviewed never-offered record for a slice row (`actor`, `ability`, the item's `descriptionHash`), or null. Pure. */
export function neverOfferedRecord(actor, ability, hash) {
  const listed = NEVER_OFFERED_REQUIREMENT_ABILITIES.find((x) => x.ability === ability && x.creatures.some((c) => c.actor === actor && c.descriptionHash === hash));
  if (listed) return { reason: listed.reason, ticket: listed.ticket };
  const corpse = LEFT_OUT_CORPSE_ABILITIES.find((x) => x.name === ability && x.actor === actor && x.descriptionHash === hash);
  return corpse ? { reason: corpse.reason, ticket: 1685 } : null;
}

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
