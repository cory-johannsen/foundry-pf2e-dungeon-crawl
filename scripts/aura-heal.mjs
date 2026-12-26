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

const MODULE_ID = "pf2e-dungeon-crawl";
export const STAMP_FLAG = "auraHealStamps";
const HASH_RE = /^[0-9a-f]{14}$/;
const isObj = (v) => v !== null && typeof v === "object" && !Array.isArray(v);
const nonEmpty = (v) => typeof v === "string" && v.length > 0;
const esc = (v) => String(v ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
const itemsOf = (actor) => Array.from(actor?.items ?? []);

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
    if (healedThisRound(combat, bearer.id, creature.id)) return;
    const actor = creature.actor;
    const hp = actor?.system?.attributes?.hp;
    if (!hp || !(Number(hp.value) < Number(hp.max))) return; // full HP: nothing to heal, nothing stamped
    const block = vitalityBlock(actor);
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
    }
  }
  return out;
}

const gate = (combat, deps) => !!combat?.started && deps.isActiveGm() && deps.isModuleCombat(combat);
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
    if (!table.length) return;
    const mover = combatantForToken({ combatants: Array.from(combat.combatants ?? []) }, movedToken);
    if (!mover) return;
    const placed = (tok) => ({ x: before.x, y: before.y, width: tok.width, height: tok.height });
    for (const { bearer, item, entry } of activeAuras(combat, table)) {
      const sized = { radiusFeet: entry.radiusFeet };
      const centerNow = deps.auraCenterOf(bearer);
      const centerBefore = mover === bearer && centerNow === bearer.token ? placed(bearer.token) : centerNow;
      const within = (center, tok) => inAura(deps.distanceFeet(center, tok), sized);
      const creatures = mover === bearer ? Array.from(combat.combatants ?? []).filter((c) => c !== bearer) : [mover];
      for (const creature of creatures) {
        if (!eligible(entry, bearer, creature)) continue;
        if (!within(centerNow, creature.token)) continue;
        if (within(centerBefore, creature === mover ? placed(creature.token) : creature.token)) continue;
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
    if (!table.length) return;
    for (const { bearer, item, entry } of activeAuras(combat, table)) {
      if (!eligible(entry, bearer, combatant)) continue;
      if (!inAura(deps.distanceFeet(deps.auraCenterOf(bearer), combatant.token), { radiusFeet: entry.radiusFeet })) continue;
      await healOne(combat, bearer, combatant, item, entry, deps);
    }
  } catch (err) {
    console.error(`${MODULE_ID} | #3815: aura heal turn start failed:`, err?.message ?? err);
  }
}
