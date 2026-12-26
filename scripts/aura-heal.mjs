/**
 * #3815: an aura that heals. The Tide Giant's active Cloak of High Tide heals any creature other than a tide giant 5 HP (healing, vitality) when it
 * enters the 10-foot aura or starts its turn in it, and "a creature can benefit from it only once per round". A reviewed table
 * (`data/npc-aura-heals.json`, matched by name and descriptionHash, whole-or-nothing) names the aura; `runAuraHealEnter` runs beside the aura entry
 * check, `runAuraHealTurnStart` beside the turn-start pull (both called from npc-aura-enter-hooks.mjs). The gate is a combat flag `auraHealStamps`,
 * `"<bearerId>:<creatureId>"` -> the round it healed: the stamp is written BEFORE the heal, so a failing heal never heals twice; it lives on the
 * combat, so a deleted combat takes it along. A creature at full HP is a no-op and is not stamped. An undead creature (vitality harms it) or a
 * construct (not healed by vitality) is not healed: the GM gets a whisper, once per round. A leaf (#2388): it imports only leaf modules.
 */
import { descriptionHash } from "./npc-prose-table.mjs";
import { inAura } from "./npc-aura-save.mjs";
import { insideKey } from "./npc-aura-enter.mjs";
import { combatantForToken } from "./troop-combatants.mjs";
import { applyHealing } from "./npc-regeneration.mjs";
import { positionOf } from "./token-destination.mjs"; // #3815: v14 keeps the token document on its old square until the move animation lands

const MODULE_ID = "pf2e-dungeon-crawl";
export const STAMP_FLAG = "auraHealStamps";
const HASH_RE = /^[0-9a-f]{14}$/;
const isObj = (v) => v !== null && typeof v === "object" && !Array.isArray(v);
const nonEmpty = (v) => typeof v === "string" && v.length > 0;
const esc = (v) => String(v ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
const itemsOf = (actor) => Array.from(actor?.items ?? []);

const TRACED = new Set();
/** Test seam: forgets what was traced. */
export const resetAuraHealTrace = () => TRACED.clear();
/** #3815: one console.info line per distinct exit (and creature), naming why nothing was healed; behaviour is unchanged by it. Never throws. */
function why(key, message) {
  try {
    if (TRACED.has(key)) return;
    TRACED.add(key);
    console.info(`${MODULE_ID} | #3815: ${message.startsWith("(not a skip)") ? message.slice(13) : `no heal: ${message}`}`);
  } catch { /* a trace never breaks the heal */ }
}
const at = (tok) => `x ${tok?.x}, y ${tok?.y}`;

function entryProblems(e) {
  const p = [];
  if (!isObj(e)) return ["entry must be an object"];
  if (!nonEmpty(e.key)) p.push("key required");
  if (!nonEmpty(e.name)) p.push("name required");
  if (!HASH_RE.test(String(e.descriptionHash))) p.push("descriptionHash must be 14 hex digits");
  if (!(Number.isInteger(e.radiusFeet) && e.radiusFeet > 0)) p.push("radiusFeet must be a positive integer");
  if (!isObj(e.toggle) || !nonEmpty(e.toggle.domain) || !nonEmpty(e.toggle.option)) p.push("toggle must be { domain, option }");
  if (!(Number.isInteger(e.heal) && e.heal > 0)) p.push("heal must be a positive integer");
  if (e.damageType !== "vitality") p.push("damageType must be vitality");
  const x = e.excludeCreature;
  if (!isObj(x) || !(nonEmpty(x.carriesItem) || nonEmpty(x.slug) || nonEmpty(x.compendiumId))) p.push("excludeCreature must name a carriesItem, slug or compendiumId");
  if (!nonEmpty(e.reviewer)) p.push("reviewer required");
  if (!nonEmpty(e.approvedBy)) p.push("approvedBy required");
  const f = e.fixture;
  if (!isObj(f) || f.name !== e.name || f.descriptionHash !== e.descriptionHash) p.push("fixture must be { name, descriptionHash } equal to the entry's own");
  return p;
}

/** Validates the table: `{ entries, problems }`. A bad or duplicate entry is dropped with a problem and the rest load. */
export function validateAuraHealTable(raw) {
  const entries = [];
  const problems = [];
  if (!isObj(raw) || !Array.isArray(raw.entries)) return { entries, problems: ["table must be an object with an entries array"] };
  const seen = new Set();
  raw.entries.forEach((e, i) => {
    const where = `entries[${i}]${isObj(e) && e.name ? ` (${e.name})` : ""}`;
    const bad = entryProblems(e);
    if (bad.length) return problems.push(...bad.map((m) => `${where}: ${m}`));
    const pin = `${e.name}|${e.descriptionHash}`;
    if (seen.has(pin)) return problems.push(`${where}: duplicate name and descriptionHash`);
    seen.add(pin);
    entries.push(e);
  });
  return { entries, problems };
}

let TABLE_CACHE = [];
let LOADED = false;

/** The validated shipped table. Never rejects: a failure logs and leaves the table empty; a failed load is retried on the next call. */
export async function loadAuraHealTable() {
  if (LOADED) return TABLE_CACHE;
  try {
    const res = await fetch(`modules/${MODULE_ID}/data/npc-aura-heals.json`);
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const { entries, problems } = validateAuraHealTable(await res.json());
    for (const problem of problems) console.error(`${MODULE_ID} | #3815: skipping aura-heal ${problem}`);
    TABLE_CACHE = entries;
    LOADED = true;
    return entries;
  } catch (err) {
    console.error(`${MODULE_ID} | #3815: aura heal table unavailable:`, err?.message ?? err);
    return TABLE_CACHE;
  }
}

export const getAuraHealTable = () => TABLE_CACHE;

/** Test seam: replaces the table (null clears it). */
export function setAuraHealTable(entries) {
  TABLE_CACHE = Array.isArray(entries) ? entries : [];
  LOADED = Array.isArray(entries) && entries.length > 0;
}

/**
 * The row for `item`: its name and the hash of its description text must match, and the text's own heal (`@Damage[N[healing,vitality]`) and radius
 * (`N feet`) must agree with the row. A disagreement returns null with a console error.
 */
export function matchAuraHealEntry(entries, item) {
  if (!item?.name || !Array.isArray(entries)) return null;
  const text = item.system?.description?.value;
  const entry = entries.find((e) => e.name === item.name && e.descriptionHash === descriptionHash(text));
  if (!entry) return null;
  const html = String(text ?? "");
  const heal = Number(/@Damage\[(\d+)\[healing,vitality\]/i.exec(html)?.[1]);
  const feet = Number(/(\d+)\s*feet/i.exec(html)?.[1]);
  if (heal !== entry.heal || feet !== entry.radiusFeet) {
    console.error(`${MODULE_ID} | #3815: ${item.name} text says ${Number.isFinite(heal) ? heal : "?"} HP and ${Number.isFinite(feet) ? feet : "?"} feet, the row says ${entry.heal} and ${entry.radiusFeet}: not matched`);
    return null;
  }
  return entry;
}

/** Whether the bearer's aura is on: the live roll option is exactly true (the key is absent or false while off); an unreadable state is off. */
export const auraHealOn = (entry, bearerActor) => bearerActor?.rollOptions?.[entry.toggle.domain]?.[entry.toggle.option] === true;

/** Whether `actor` is excluded from the row: it carries the named item, or its slug or compendium source is the named one. */
export function isExcluded(entry, actor) {
  const x = entry?.excludeCreature;
  if (!x || !actor) return false;
  if (x.carriesItem && itemsOf(actor).some((i) => i?.name === x.carriesItem)) return true;
  if (x.slug && actor.slug === x.slug) return true;
  const source = String(actor._stats?.compendiumSource ?? actor.flags?.core?.sourceId ?? "");
  return !!x.compendiumId && source.endsWith(`.${x.compendiumId}`);
}

/** Why a creature cannot be healed by vitality: "undead" (it is harmed), "construct" (it is not healed), else null. */
export function vitalityBlock(actor) {
  const mode = actor?.modeOfBeing;
  if (mode === "undead" || mode === "construct") return mode;
  const traits = actor?.system?.traits?.value ?? [];
  if (traits.includes("undead")) return "undead";
  return traits.includes("construct") ? "construct" : null;
}

const stampsOf = (combat) => {
  const raw = combat?.getFlag?.(MODULE_ID, STAMP_FLAG);
  return isObj(raw) ? raw : {};
};

/** Whether the pair has healed already this round. */
export const healedThisRound = (combat, bearerId, creatureId) => Number(stampsOf(combat)[insideKey(bearerId, creatureId)]) >= combat.round;

/** Writes the pair's stamp (older rounds are dropped). Resolves to whether it was written. */
async function writeStamp(combat, bearerId, creatureId) {
  const kept = Object.fromEntries(Object.entries(stampsOf(combat)).filter(([, round]) => Number(round) >= combat.round));
  kept[insideKey(bearerId, creatureId)] = combat.round;
  await combat.setFlag(MODULE_ID, STAMP_FLAG, kept);
  return true;
}

/** Heals one creature for one bearer: the whole gate and the heal. Never throws. */
async function healOne(combat, bearer, creature, item, entry, deps) {
  try {
    if (healedThisRound(combat, bearer.id, creature.id)) return why(`stamped|${bearer.id}|${creature.id}|${combat.round}`, `${creature.name} already healed by ${bearer.name} in round ${combat.round}`);
    const actor = creature.actor;
    const hp = actor?.system?.attributes?.hp;
    if (!hp || !(Number(hp.value) < Number(hp.max))) return why(`fullhp|${creature.id}`, `${creature.name} is at full HP (${hp?.value}/${hp?.max}), nothing to heal and nothing stamped`); // full HP: nothing to heal, nothing stamped
    const block = vitalityBlock(actor);
    why(`read|${creature.id}|${combat.round}`, `(not a skip) ${creature.name} HP read ${hp.value}/${hp.max} (system.attributes.hp, the prepared maximum), vitality block ${block ?? "none"}: healing`);
    await writeStamp(combat, bearer.id, creature.id); // before the heal: a failure part-way never heals twice
    if (block) {
      const how = block === "undead" ? "harms an undead creature" : "does not heal a construct";
      await deps.whisperGm(`<p>${esc(bearer.name)}'s ${esc(item.name)}: vitality healing ${how}. ${esc(creature.name)} is in the aura and was not healed; apply the effect by hand if it applies.</p>`);
      return;
    }
    const healed = Math.min(entry.heal, Number(hp.max) - Number(hp.value));
    await applyHealing(actor, creature.token?.object ?? creature.token ?? null, { total: entry.heal });
    await deps.chatLine({ html: `<p><strong>${esc(bearer.name)}</strong>: ${esc(item.name)} heals ${esc(creature.name)} ${healed} HP.</p>` });
  } catch (err) {
    console.error(`${MODULE_ID} | #3815: ${item?.name} of ${bearer?.name} healing ${creature?.name} failed:`, err?.message ?? err);
  }
}

/** The active, matched heal auras on the combat: `[{ bearer, item, entry }]`. */
function activeAuras(combat, table) {
  const out = [];
  for (const bearer of Array.from(combat.combatants ?? [])) {
    if (bearer.isDefeated || !bearer.token) continue;
    for (const item of itemsOf(bearer.actor)) {
      const entry = matchAuraHealEntry(table, item);
      if (entry && auraHealOn(entry, bearer.actor)) out.push({ bearer, item, entry });
      else if (/cloak of high tide/i.test(item?.name ?? "")) why(`aura|${bearer.id}|${entry ? "off" : "nomatch"}`, `${bearer.name}'s ${item.name} ${entry ? `is off (roll option ${JSON.stringify(bearer.actor?.rollOptions?.[entry.toggle.domain]?.[entry.toggle.option])})` : `does not match the row (live text hash ${descriptionHash(item?.system?.description?.value)}, row ${table[0]?.descriptionHash})`}`);
    }
  }
  if (!out.length) why("no-aura", `no active heal aura among ${Array.from(combat.combatants ?? []).length} combatants`);
  return out;
}

const gate = (combat, deps) => {
  const ok = !!combat?.started && deps.isActiveGm() && deps.isModuleCombat(combat);
  if (!ok) why("gate", `gate closed (started ${combat?.started}, active GM ${deps.isActiveGm?.()}, module combat ${deps.isModuleCombat?.(combat)})`);
  return ok;
};
const eligible = (entry, bearer, creature) => creature.id !== bearer.id && !creature.isDefeated && !!creature.token && !isExcluded(entry, creature.actor);

/**
 * A token moved (`before` is where it was): every active heal aura it ended up inside after being outside before heals it, or, when the mover is
 * the bearer, every other creature it now covers that it did not before. `deps` is the aura-enter deps bag (auraCenterOf, distanceFeet, ...).
 * GM client, module combats and started combats only. Never throws.
 */
export async function runAuraHealEnter(combat, movedToken, before, deps) {
  try {
    if (!gate(combat, deps) || !movedToken || !Number.isFinite(before?.x) || !Number.isFinite(before?.y)) return;
    const table = deps.healTable ?? getAuraHealTable();
    if (!table.length) return why("empty-table", "the aura-heal table is empty");
    const mover = combatantForToken({ combatants: Array.from(combat.combatants ?? []) }, movedToken);
    if (!mover) return why(`no-mover|${movedToken?.id}`, `token ${movedToken?.id} has no combatant in this combat`);
    const placed = (tok) => ({ x: before.x, y: before.y, width: tok.width, height: tok.height });
    // The moved token's DESTINATION (the update payload the caller noted with noteArrival), not its document, which still holds the old square.
    const dest = positionOf(movedToken);
    const arrived = (tok) => (tok?.id === movedToken.id ? { id: tok.id, x: dest.x, y: dest.y, width: dest.width ?? tok.width, height: dest.height ?? tok.height } : tok);
    for (const { bearer, item, entry } of activeAuras(combat, table)) {
      const sized = { radiusFeet: entry.radiusFeet };
      const rawNow = deps.auraCenterOf(bearer);
      const centerNow = rawNow === bearer.token ? arrived(bearer.token) : rawNow;
      const centerBefore = mover === bearer && rawNow === bearer.token ? placed(bearer.token) : centerNow;
      const within = (center, tok) => inAura(deps.distanceFeet(center, tok), sized);
      const creatures = mover === bearer ? Array.from(combat.combatants ?? []).filter((c) => c !== bearer) : [mover];
      for (const creature of creatures) {
        if (!eligible(entry, bearer, creature)) { why(`ineligible|${bearer.id}|${creature.id}`, `${creature.name} is not eligible for ${bearer.name}'s aura (defeated, no token, the bearer itself, or a tide giant)`); continue; }
        const tokNow = arrived(creature.token);
        if (!within(centerNow, tokNow)) { why(`outside|${bearer.id}|${creature.id}`, `${creature.name} reads as OUTSIDE ${bearer.name}'s aura after the move (${deps.distanceFeet(centerNow, tokNow)} ft; ${creature.name} read at ${at(tokNow)} (document ${at(creature.token)}), ${bearer.name} at ${at(centerNow)}, before ${at(before)})`); continue; }
        if (within(centerBefore, creature === mover ? placed(creature.token) : creature.token)) { why(`was-inside|${bearer.id}|${creature.id}|${at(before)}`, `${creature.name} was already inside ${bearer.name}'s aura before the move (before ${at(before)}), so it did not enter`); continue; }
        await healOne(combat, bearer, creature, item, entry, deps);
      }
    }
  } catch (err) {
    console.error(`${MODULE_ID} | #3815: aura heal entry check failed:`, err?.message ?? err);
  }
}

/** `combatant`'s turn just began: every active heal aura it is inside heals it (once per round per aura). Never throws. */
export async function runAuraHealTurnStart(combat, combatant, deps) {
  try {
    if (!gate(combat, deps) || !combatant || combatant.isDefeated || !combatant.token) return;
    const table = deps.healTable ?? getAuraHealTable();
    if (!table.length) return why("empty-table", "the aura-heal table is empty");
    for (const { bearer, item, entry } of activeAuras(combat, table)) {
      if (!eligible(entry, bearer, combatant)) { why(`ts-ineligible|${bearer.id}|${combatant.id}`, `${combatant.name} is not eligible for ${bearer.name}'s aura at its turn start`); continue; }
      const feet = deps.distanceFeet(deps.auraCenterOf(bearer), combatant.token);
      if (!inAura(feet, { radiusFeet: entry.radiusFeet })) { why(`ts-outside|${bearer.id}|${combatant.id}`, `${combatant.name} starts its turn OUTSIDE ${bearer.name}'s aura (${feet} ft)`); continue; }
      await healOne(combat, bearer, combatant, item, entry, deps);
    }
  } catch (err) {
    console.error(`${MODULE_ID} | #3815: aura heal turn start failed:`, err?.message ?? err);
  }
}
