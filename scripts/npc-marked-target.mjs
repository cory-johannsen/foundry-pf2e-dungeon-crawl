/**
 * #1760: the NPC abilities that mark a foe (Hunt Prey, Challenge Foe, Denounce, Guiding Words, Davai!,
 * Magnificent...!). The reviewed table (data/npc-marked-target-abilities.json) pins each item to its text by
 * `descriptionHash`; a changed text disables its entry. Each entry names the target constraint, the caster's
 * linked effect (exactly one `TokenMark` rule, whose slug is `markSlug`), an optional ally effect with the
 * audience that gets it, and riders the existing machinery can run. This file is the pure half: table
 * validation and matching, which foes an entry may mark, which allies share the mark, and which effects a
 * re-designation removes. The Foundry half (vocabulary entries, binding the TokenMark, creating the effects)
 * is dungeon-combat.mjs's.
 *
 * Pure: no Foundry globals except `fetch` in the loader.
 */
import { descriptionHash } from "./npc-prose-table.mjs";

const MODULE_ID = "pf2e-dungeon-crawl";

/** Flags the family writes on every effect it creates (under flags.pf2e-dungeon-crawl), next to the
 * `agentSelfEffect` and `markTargetTokenUuid` flags #946's lifecycle already reads: `markedBy` is the entry's
 * `abilitySlug`, `markCasterId` the combatant that used the ability (so a caster's re-designation removes
 * its own allied marks and no other caster's). */
export const MARKED_BY_FLAG = "markedBy";
export const MARK_CASTER_FLAG = "markCasterId";

/** Items deliberately without an entry, with the part of their text that neither the linked effect, the
 * item's own rules nor the entry's own fields can express (the completeness rule). Counts are the real pf2e
 * 8.7.2 texts (distinct descriptions) and rows (npc actors carrying one) in tests/fixtures/npc-marked-target-slice.json. */
export const LEFT_OUT = Object.freeze([
  { name: "Hunt Prey", texts: 40, rows: 45, reason: "44 rows link no effect and bind no TokenMark (their +2 Seek/Track, ignored range penalty and first-hit precision damage hang on a toggleable `hunted-prey` roll option the module never flips); Commander Arsiella Dei links Effect: Hunt Prey but her 1d8 first-hit precision damage is a `first-attack` toggle nothing flips. Only the Ochiastis / The Stag Lord text (no first-hit damage) is fully carried" },
  { name: "Hunt Will", texts: 1, rows: 1, reason: "Effect: Hunt Will's +2 Seek/Track and first-hit 1d8 precision damage hang on toggleable roll options (`target:mark:hunt-will`, `first-attack`) nothing flips, so the benefits would never apply" },
  { name: "Lawbringer", texts: 2, rows: 4, reason: "the +10-foot Speed bonus when moving toward the foe hangs on the toggleable `lawbringer-speed` roll option nothing flips (and covers land Speed only where the text says Speed); the shieldmarshal text's 2d8 precision damage alone is carried by the item's own rule" },
  { name: "Engaging Duel", texts: 1, rows: 1, reason: "the +2 uplift when the foe affects anyone else is a separate Effect: Engaging Duel (Unengaged Target) no rule applies and the module has no trigger for, and the -1 penalty covers attack, skill-check and saving-throw selectors where the text says 'all checks and DCs'" },
  { name: "Sight Prey", texts: 1, rows: 1, reason: "each ranged hit takes the foe's Speeds -10 feet for 1 minute and drops a flying foe 20 feet (Effect: Sight Prey (Speed Penalty)); the linked effect only carries a Note and the module has no on-hit effect application for a table entry" },
  { name: "Hunter's Onslaught", texts: 1, rows: 2, reason: "allies in the 30-foot aura get half the bonus only through a toggleable `target:mark:hunters-onslaught` roll option the aura never sets (the TokenMark is origin-only); 'favored game' names no readable predicate; the effect's own GrantItem (Fascinated) and 10 temporary Hit Points are not run by the family" },
  { name: "Stalk Prey", texts: 2, rows: 2, reason: "the linked Effect: Stalk Prey carries a TokenMark and the +2 Seek/Track modifiers, but the two texts differ in what the effect cannot express: the Strix Hunter (concentrate; a creature it sees and hears, or one it is Tracking) adds 1d8 precision damage on the first hit per round, which hangs on no roll option the module flips, and the Hungersome Wolf designates only a SAPIENT creature it can smell and hear and gains an extra reaction each round usable only for Run If You Can against the prey; each text also ends the old prey when it is used again (#3268)" },
  { name: "Pinpoint Weakness", texts: 1, rows: 1, reason: "Effect: Pinpoint Weakness has no TokenMark: its +1 status to attack and damage is unconditional (not only against the creature) and its duration is unlimited where the text ends at the start of her next turn" },
  { name: "Mark for Death", texts: 2, rows: 2, reason: "the Hryngar Skull Collector and Executioner texts add 1d12 precision damage the first time each round the creature Strikes the mark, behind a toggleable `first-attack` roll option nothing in the module flips (the same reason Hunt Will is left out); a first-hit driver is its own ticket. The other three Mark for Death texts are entries" },
  { name: "Evoke Fault", texts: 1, rows: 1, reason: "Effect: Evoke Fault has no TokenMark; the +1 and extra 1d6 apply to the next Strike against the target only, then the caster becomes Clumsy 1 (stacking to 3) for 1 minute at the end of the turn" },
]);

const isObj = (v) => v !== null && typeof v === "object" && !Array.isArray(v);
const isStr = (v) => typeof v === "string" && v.length > 0;
const posInt = (v) => Number.isInteger(v) && v > 0;
const SLUG_RE = /^[a-z0-9][a-z0-9-]*$/;
const EFFECT_UUID_RE = /^Compendium\.pf2e\.(?:bestiary|feat|equipment|other)-effects\.Item\.[A-Za-z0-9]{16}$/;
const REQUIRES = ["any", "see", "seeOrHear", "seeAndHear"];
const PICKS = ["highestWill"];
const AUDIENCES = ["hear", "see", "hearOrSee"];
const RIDERS = ["demoralize"];
const REQUIREMENT_RE = /^(?:not)?HasCondition:[a-z][a-z-]*$/;

const noExtra = (o, allowed, where, p) => {
  for (const k of Object.keys(o)) if (!allowed.includes(k)) p.push(`${where}: unknown field ${JSON.stringify(k)}`);
};

function targetProblems(t) {
  const p = [];
  if (!isObj(t)) return ["target must be an object"];
  noExtra(t, ["rangeFeet", "requires", "pick"], "target", p);
  if (!REQUIRES.includes(t.requires)) p.push(`target: requires must be one of ${REQUIRES.join("/")}`);
  if (t.rangeFeet !== undefined && !posInt(t.rangeFeet)) p.push("target: rangeFeet must be a positive integer");
  if (t.pick !== undefined && !PICKS.includes(t.pick)) p.push(`target: pick must be one of ${PICKS.join("/")}`);
  return p;
}

function allyEffectProblems(a) {
  const p = [];
  if (!isObj(a)) return ["allyEffect must be an object"];
  noExtra(a, ["uuid", "audience", "understand"], "allyEffect", p);
  if (!EFFECT_UUID_RE.test(String(a.uuid))) p.push("allyEffect: uuid must be a Compendium.pf2e.<bestiary|feat|equipment|other>-effects item link by id");
  if (!AUDIENCES.includes(a.audience)) p.push(`allyEffect: audience must be one of ${AUDIENCES.join("/")}`);
  if (typeof a.understand !== "boolean") p.push("allyEffect: understand must be a boolean (true when hearing also needs a shared language)");
  return p;
}

function entryProblems(e) {
  const p = [];
  if (!isObj(e)) return ["entry must be an object"];
  noExtra(e, ["key", "name", "abilitySlug", "descriptionHash", "cost", "markSlug", "target", "casterEffectUuid", "selfGains", "allyEffect", "audienceRangeFeet", "riders", "requirements", "heldBy", "reviewer", "fixture"], "entry", p);
  if (!/^marked-target\|[a-z0-9-]+$/.test(String(e.key))) p.push("key must be marked-target|<slug>");
  if (!isStr(e.name)) p.push("name required");
  if (!SLUG_RE.test(String(e.abilitySlug))) p.push("abilitySlug must be a slug");
  if (!/^[0-9a-f]{14}$/.test(String(e.descriptionHash))) p.push("descriptionHash must be 14 hex digits");
  if (!(Number.isInteger(e.cost) && e.cost >= 0 && e.cost <= 3)) p.push("cost must be an integer 0-3 (0 is a free action)");
  if (!SLUG_RE.test(String(e.markSlug))) p.push("markSlug must be the slug of the linked effect's TokenMark rule");
  p.push(...targetProblems(e.target));
  if (!EFFECT_UUID_RE.test(String(e.casterEffectUuid))) p.push("casterEffectUuid must be a Compendium.pf2e.<bestiary|feat|equipment|other>-effects item link by id");
  if (e.selfGains !== undefined && e.selfGains !== false) p.push("selfGains, when present, must be false (the caster gets the bonus unless the text gives it to allies only)");
  if (e.allyEffect !== undefined) p.push(...allyEffectProblems(e.allyEffect));
  // #1760 Task 2: how far from the caster an ally can hear or see it (the texts name no radius; the reviewer's call).
  if (e.audienceRangeFeet !== undefined) {
    if (!posInt(e.audienceRangeFeet)) p.push("audienceRangeFeet must be a positive integer");
    if (e.allyEffect === undefined) p.push("audienceRangeFeet needs an allyEffect");
  }
  if (e.riders !== undefined) {
    if (!Array.isArray(e.riders) || !e.riders.length || !e.riders.every((r) => RIDERS.includes(r))) p.push(`riders must be a non-empty list drawn from ${RIDERS.join("/")}`);
  }
  if (e.requirements !== undefined) {
    if (!Array.isArray(e.requirements) || !e.requirements.length || !e.requirements.every((r) => REQUIREMENT_RE.test(String(r)))) p.push("requirements must be a non-empty list of [not]HasCondition:<slug> predicates");
  }
  if (e.heldBy !== undefined && !(Array.isArray(e.heldBy) && e.heldBy.length && e.heldBy.every(isStr))) p.push("heldBy must be a non-empty list of actor names");
  if (!isStr(e.reviewer)) p.push("reviewer required");
  const f = e.fixture;
  if (!isObj(f) || f.name !== e.name || f.cost !== e.cost || f.descriptionHash !== e.descriptionHash) p.push("fixture must be { name, cost, descriptionHash } equal to the entry's own");
  return p;
}

/** The problem with one linked effect's rules, or null: exactly one `TokenMark` rule carrying `markSlug`. */
function effectRuleProblem(where, rules, markSlug) {
  if (!Array.isArray(rules)) return `${where}: effect rules unreadable`;
  const marks = rules.filter((r) => r?.key === "TokenMark");
  if (!marks.length) return `${where}: effect has no TokenMark rule`;
  if (marks.length > 1) return `${where}: effect has ${marks.length} TokenMark rules, exactly one is required`;
  if (marks[0].slug !== markSlug) return `${where}: effect TokenMark slug ${JSON.stringify(marks[0].slug)} is not markSlug ${JSON.stringify(markSlug)}`;
  return null;
}

/** Validates the shipped table: `{ entries, problems }`. A bad or duplicate entry is dropped with a problem;
 * the rest still load. Mirrors data/schema/npc-marked-target-abilities.schema.json. With
 * `options.effectRules(uuid) -> rules | null` (tests and the audit, which can read the packs; the runtime
 * loader cannot) each linked effect must also carry exactly one `TokenMark` with the entry's `markSlug`. */
export function validateMarkedTable(raw, options = {}) {
  const entries = [];
  const problems = [];
  if (!isObj(raw) || !Array.isArray(raw.entries)) return { entries, problems: ["table must be an object with an entries array"] };
  const keys = new Set();
  const pins = new Set();
  raw.entries.forEach((e, i) => {
    const where = `entries[${i}]${isObj(e) && e.key ? ` (${e.key})` : ""}`;
    const bad = entryProblems(e);
    if (typeof options.effectRules === "function" && !bad.length) {
      for (const [label, uuid] of [["casterEffectUuid", e.casterEffectUuid], ["allyEffect", e.allyEffect?.uuid]]) {
        if (!uuid) continue;
        const m = effectRuleProblem(label, options.effectRules(uuid), e.markSlug);
        if (m) bad.push(m);
      }
    }
    if (bad.length) return problems.push(...bad.map((m) => `${where}: ${m}`));
    const pin = `${e.name}|${e.descriptionHash}`;
    if (keys.has(e.key)) return problems.push(`${where}: duplicate key`);
    if (pins.has(pin)) return problems.push(`${where}: duplicate name and descriptionHash`);
    keys.add(e.key);
    pins.add(pin);
    entries.push(e);
  });
  return { entries, problems };
}

let TABLE_CACHE = null;

/** The validated shipped table. Never rejects: a failure logs and yields no entries (no table ability is
 * offered); failures are not cached. */
export async function loadMarkedTable() {
  if (TABLE_CACHE) return TABLE_CACHE;
  try {
    const res = await fetch(`modules/${MODULE_ID}/data/npc-marked-target-abilities.json`);
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const { entries, problems } = validateMarkedTable(await res.json());
    for (const problem of problems) console.error(`${MODULE_ID} | #1760: skipping marked-target table ${problem}`);
    TABLE_CACHE = entries;
    return entries;
  } catch (err) {
    console.error(`${MODULE_ID} | #1760: marked-target table unavailable:`, err?.message ?? err);
    return [];
  }
}

/** The loaded table, or [] before `loadMarkedTable` has resolved. */
export function getMarkedTable() {
  return TABLE_CACHE ?? [];
}

/** Test seam: replaces (or clears, with null) the cached table. */
export function setMarkedTable(entries) {
  TABLE_CACHE = entries;
}

/** The entry whose name and description hash both match `item`, or null. */
export function markedEntryFor(item, table = getMarkedTable()) {
  if (!item || !Array.isArray(table) || !table.length) return null;
  const hash = descriptionHash(item?.system?.description?.value);
  return table.find((e) => e.name === item.name && e.descriptionHash === hash) ?? null;
}

const finite = (n) => typeof n === "number" && Number.isFinite(n);

/** Whether one foe satisfies the entry's range and sight/hearing constraint. Unknown facts fail (`=== true`). */
function foeSatisfies(entry, foe) {
  const t = entry.target ?? {};
  if (t.rangeFeet !== undefined && !(finite(foe.distanceFeet) && foe.distanceFeet <= t.rangeFeet)) return false;
  const sees = foe.hasLineOfSight === true;
  const hears = foe.canHear === true;
  switch (t.requires) {
    case "see": return sees;
    case "seeAndHear": return sees && hears;
    case "seeOrHear": return sees || hears;
    case "any": return true;
    default: return false;
  }
}

/**
 * The foes `entry` may mark, from injected facts. A foe is `{ id, hasLineOfSight, canHear, distanceFeet,
 * willMod, living, defeated? }` (the caller computes sight, hearing and distance from the live board);
 * `facts.currentFoeId` is the foe this ability already marks (re-marking it is pointless, so it is not
 * offered). The result keeps the input order (the caller ranks it like Strike candidates), except
 * `pick: "highestWill"` (Hunt Will's "living creature with the highest Will modifier"), which yields only the
 * living foe in range with the highest Will modifier, ties going to the lowest id.
 */
export function legalFoes(entry, foes, facts = {}) {
  if (!entry || !Array.isArray(foes)) return [];
  const currentFoeId = facts?.currentFoeId ?? null;
  const pool = foes.filter((f) => f && !f.defeated && (currentFoeId === null || f.id !== currentFoeId) && foeSatisfies(entry, f));
  if (entry.target?.pick !== "highestWill") return pool;
  const living = pool.filter((f) => f.living === true && finite(f.willMod));
  if (!living.length) return [];
  const best = Math.max(...living.map((f) => f.willMod));
  const tied = living.filter((f) => f.willMod === best).sort((a, b) => (String(a.id) < String(b.id) ? -1 : String(a.id) > String(b.id) ? 1 : 0));
  return [tied[0]];
}

/**
 * The allies that receive the ally effect, from injected facts. An ally is `{ id, canHear, understands,
 * canSee, unconscious?, dying?, defeated?, alreadyMarked? }`: `canHear` and `canSee` are about the caster,
 * `understands` is true when the ally shares a language with it, `alreadyMarked` when it already carries this
 * ability's mark on this foe. The audience is the entry's: `hear` (and, with `understand`, a shared language),
 * `see`, or either. An unconscious, dying or defeated ally gets nothing. An entry with no ally effect shares
 * with no one.
 */
export function allyAudience(entry, allies) {
  const a = entry?.allyEffect;
  if (!a || !Array.isArray(allies)) return [];
  return allies.filter((ally) => {
    if (!ally || ally.unconscious || ally.dying || ally.defeated || ally.alreadyMarked) return false;
    const hears = ally.canHear === true && (!a.understand || ally.understands === true);
    const sees = ally.canSee === true;
    if (a.audience === "hear") return hears;
    if (a.audience === "see") return sees;
    return hears || sees;
  });
}

/**
 * The effects among `effects` (plain objects or documents with `flags`) that this ability's family created
 * (`flags.pf2e-dungeon-crawl.markedBy === abilitySlug`): what a re-designation, the foe's defeat or combat end
 * removes. With `casterId` only that caster's (`markCasterId`), so another caster's allied marks of the same
 * ability stay. Feat-side marks (Hunt Prey for characters) carry no `markedBy` and are never returned.
 */
export function markEffectsToRemove(effects, abilitySlug, casterId = null) {
  if (!Array.isArray(effects) || !isStr(abilitySlug)) return [];
  return effects.filter((e) => {
    const flags = e?.flags?.[MODULE_ID];
    if (flags?.[MARKED_BY_FLAG] !== abilitySlug) return false;
    return casterId === null || flags[MARK_CASTER_FLAG] === casterId;
  });
}
