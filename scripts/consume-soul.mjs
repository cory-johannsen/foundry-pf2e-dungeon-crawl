/**
 * #2832: the Obcisidaemon's Consume Soul (pf2e 8.7.2, Monster Core 2; level 19). Text: "The obcisidaemon consumes a soul from their cloak to gain
 * one of the following effects. A soul consumed in this way can't be resurrected except by a wish ritual or a similarly powerful effect. Empower
 * Spell: a +2 status bonus to their spell DCs and spell attack modifiers until the end of their next turn. Empower Weapon: the weapon gains the
 * effects of a greater flaming, greater frost, greater shock, or wounding rune until the end of their next turn. Healing (healing, vitality): the
 * daemon regains 8d8+64 Hit Points."
 *
 * The reviewed table (data/npc-consume-soul.json) pins the item to its text by `descriptionHash`; a changed text or name disables it. This file
 * holds the table's validator, loader and matcher, the AI's mode choice (a module heuristic and an owner-review point: the text names no rule),
 * the one vocabulary entry it yields and the executor. The pack's own `Effect: Consume Soul` is not used (it opens a ChoiceSet prompt and an
 * `item:slug:halberd` adjust the module cannot answer); the executor builds the same rules itself: a native `AdjustStrike` `property-runes`
 * rule scoped to the weapon's item id (as Maelstrom Flow does, #2242) or a `status` FlatModifier on spell attack and spell DC. The souls in the
 * cloak are not tracked; the "can't be resurrected" sentence is a GM note. This module never imports dungeon-combat.mjs (#2388).
 *
 * The choice: (1) Healing when current HP is at or below half of maximum (never blocked by a marker); (2) else Empower Weapon when a ready
 * melee Strike with a real weapon item exists and an enemy does, with the rune the nearest enemy is weakest to (greater flaming = fire, greater
 * frost = cold, greater shock = electricity; wounding has no weakness), skipping a rune whose damage type it is immune or resistant to
 * (wounding: bleed-immune or an undead or construct); no known weakness takes the first unskipped rune in table order; a rune already marked
 * on that weapon is not re-offered; (3) else Empower Spell when it has a spellcasting entry and no spell marker. Exactly one mode is offered.
 *
 * `core`: detectableOpponents(combat, combatant), pf2eDistanceFeet(a, b, gridSize, gridFeet), npcStrikeActions(actor, null, gridFeet),
 * isAbilityRecharged, setAbilityRecharge, actionItemSlug(item), featGatingTraits(item), applyNpcSelfHeal(combatant, item, { params: { formula } }),
 * postNpcSelfUsage(item).
 */
import { nearestSquares } from "./troop-reach.mjs"; // #4441
import { descriptionHash } from "./npc-prose-table.mjs";
import { withModuleEndsWithCombat } from "./combat-scoped-effect.mjs"; // #2905

const MODULE_ID = "pf2e-dungeon-crawl";
export const CONSUME_SOUL_FAMILY = "consumeSoul";
const COST = 2;
const SLUG = "consume-soul";
const RUNES = ["greater-flaming", "greater-frost", "greater-shock", "wounding"];
const RUNE_TYPE = { "greater-flaming": "fire", "greater-frost": "cold", "greater-shock": "electricity", wounding: "bleed" };
const ENERGY = new Set(["fire", "cold", "electricity"]);
const NOT_LIVING = new Set(["undead", "construct"]);
const GM_NOTE = "Consume Soul: a soul is consumed and can't be resurrected except by a wish ritual or a similarly powerful effect.";

const isObj = (v) => v !== null && typeof v === "object" && !Array.isArray(v);
const isStr = (v) => typeof v === "string" && v.length > 0;
const noExtra = (o, keys, where, problems) => {
  const extra = Object.keys(o).filter((k) => !keys.includes(k));
  if (extra.length) problems.push(`${where}: unknown field ${extra.join(", ")}`);
};
const list = (v) => (v == null ? [] : Array.isArray(v) ? v : typeof v[Symbol.iterator] === "function" ? [...v] : []);

function entryProblems(e) {
  const p = [];
  if (!isObj(e)) return ["entry must be an object"];
  noExtra(e, ["key", "name", "descriptionHash", "cost", "healFormula", "runes", "statusBonus", "reviewer", "fixture"], "entry", p);
  if (!/^consume-soul\|[a-z0-9-]+$/.test(String(e.key))) p.push("key must be consume-soul|<slug>");
  if (!isStr(e.name)) p.push("name required");
  if (!/^[0-9a-f]{14}$/.test(String(e.descriptionHash))) p.push("descriptionHash must be 14 hex digits");
  if (e.cost !== COST) p.push("cost must be 2 (the text's two actions)");
  if (e.healFormula !== "8d8+64") p.push("healFormula must be 8d8+64 (the text's healing)");
  if (!Array.isArray(e.runes) || e.runes.join(",") !== RUNES.join(",")) p.push(`runes must be ${RUNES.join(", ")} in that order (the text's list; also the choice's tie order)`);
  if (e.statusBonus !== 2) p.push("statusBonus must be 2 (the text's +2 status bonus)");
  if (!isStr(e.reviewer)) p.push("reviewer required");
  const f = e.fixture;
  if (!isObj(f) || f.name !== e.name || f.cost !== COST || f.descriptionHash !== e.descriptionHash) p.push("fixture must be { name, cost: 2, descriptionHash } with the entry's own name and hash");
  return p;
}

/** Validates the shipped table: `{ entries, problems }`. A bad or duplicate entry is dropped with a problem; the rest still load.
 * Mirrors data/schema/npc-consume-soul.schema.json. */
export function validateSoulTable(raw) {
  const entries = [];
  const problems = [];
  if (!isObj(raw) || !Array.isArray(raw.entries)) return { entries, problems: ["table must be an object with an entries array"] };
  const keys = new Set();
  const pins = new Set();
  raw.entries.forEach((e, i) => {
    const where = `entries[${i}]${isObj(e) && e.key ? ` (${e.key})` : ""}`;
    const bad = entryProblems(e);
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

/** The validated shipped table. Never rejects: a failure logs and yields no entries; failures are not cached. */
export async function loadSoulTable() {
  if (TABLE_CACHE) return TABLE_CACHE;
  try {
    const res = await fetch(`modules/${MODULE_ID}/data/npc-consume-soul.json`);
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const { entries, problems } = validateSoulTable(await res.json());
    for (const problem of problems) console.error(`${MODULE_ID} | #2832: skipping Consume Soul table ${problem}`);
    TABLE_CACHE = entries;
    return entries;
  } catch (err) {
    console.error(`${MODULE_ID} | #2832: Consume Soul table unavailable:`, err?.message ?? err);
    return [];
  }
}

/** The loaded table, or [] before `loadSoulTable` has resolved. */
export function getSoulTable() {
  return TABLE_CACHE ?? [];
}

/** Test seam: replaces (or clears, with null) the cached table. */
export function setSoulTable(entries) {
  TABLE_CACHE = entries;
}

/** The entry whose name and description hash both match `item`, or null. */
export function soulEntryFor(item, table = getSoulTable()) {
  if (!item || !Array.isArray(table) || !table.length) return null;
  const hash = descriptionHash(item?.system?.description?.value);
  return table.find((e) => e.name === item.name && e.descriptionHash === hash) ?? null;
}

/** The `consumeSoul` state flag on an effect (a document or a source), or null. */
export function soulMarkerOf(effect) {
  const state = effect?.flags?.[MODULE_ID]?.consumeSoul ?? effect?.getFlag?.(MODULE_ID, "consumeSoul");
  return isObj(state) ? state : null;
}

const activeMarkers = (actor) => list(actor?.itemTypes?.effect).map(soulMarkerOf).filter((m) => m && m.settled !== true);

/** The offer / candidate key of a chosen mode: "healing", "spell" or "weapon:<rune>". */
export const soulEffectKey = (choice) => (choice.mode === "weapon" ? `weapon:${choice.rune}` : choice.mode);

const traitsOf = (actor) => new Set([...list(actor?.system?.traits?.value), ...list(actor?.traits)].map(String));

/** Whether `foe` is immune or resistant to `rune`'s damage type (energy covers fire, cold and electricity), or, for wounding, cannot bleed. */
function runeSkipped(rune, foeActor) {
  const attrs = foeActor?.system?.attributes ?? foeActor?.attributes ?? {};
  const type = RUNE_TYPE[rune];
  const hits = (rows) => list(rows).some((r) => r?.type === type || (r?.type === "energy" && ENERGY.has(type)));
  if (hits(attrs.immunities) || hits(attrs.resistances)) return true;
  if (rune === "wounding") for (const trait of traitsOf(foeActor)) if (NOT_LIVING.has(trait)) return true;
  return false;
}

const weaknessOf = (rune, foeActor) => {
  const attrs = foeActor?.system?.attributes ?? foeActor?.attributes ?? {};
  const type = RUNE_TYPE[rune];
  return list(attrs.weaknesses).filter((r) => r?.type === type).reduce((m, r) => Math.max(m, Number(r.value) || 0), 0);
};

/** The nearest standing foe with a token (feet, then id), or null. */
function nearestFoe(combat, combatant, core, gridSize, gridFeet) {
  const foes = (core.detectableOpponents(combat, combatant) ?? []).filter((f) => f?.token && !f.isDefeated);
  const keyed = foes.map((c) => ({ c, d: nearestSquares(combatant, c, gridSize, (tA, tB, gz) => core.pf2eDistanceFeet(tA, tB, gz, gridFeet)) })); // #4441
  keyed.sort((a, b) => a.d - b.d || String(a.c.id).localeCompare(String(b.c.id)));
  return keyed[0]?.c ?? null;
}

/** The first ready melee Strike whose item is a real (non-unarmed) weapon, or null. */
function weaponStrike(actor, core, gridFeet) {
  const strike = (core.npcStrikeActions(actor, null, gridFeet) ?? []).find((s) => s?.action?.item?.type === "weapon" && s.action.item.system?.category !== "unarmed");
  return strike ? strike.action.item : null;
}

/**
 * The one mode Consume Soul would use now, `{ mode: "healing" } | { mode: "spell" } | { mode: "weapon", rune, weaponId }`, or null when none applies
 * (or it was already used this turn). Pure given the combat state it reads. Never throws.
 */
export function chooseSoulMode(combat, combatant, entry, core) {
  try {
    const actor = combatant?.actor;
    if (!entry || !actor || !core.isAbilityRecharged(combat, combatant.id, SLUG)) return null;
    const gridSize = combat.scene?.grid?.size ?? 100;
    const gridFeet = combat.scene?.grid?.distance ?? 5;
    const hp = actor.system?.attributes?.hp;
    if (hp && hp.max > 0 && hp.value <= hp.max / 2) return { mode: "healing" }; // never blocked by a marker: the text allows consuming another soul
    const markers = activeMarkers(actor);
    const weapon = weaponStrike(actor, core, gridFeet);
    const foe = weapon ? nearestFoe(combat, combatant, core, gridSize, gridFeet) : null;
    if (weapon && foe) {
      const taken = new Set(markers.filter((m) => m.mode === "weapon" && m.weaponId === weapon.id).map((m) => m.rune));
      let best = null;
      let bestWeak = -1;
      for (const rune of entry.runes) {
        if (taken.has(rune) || runeSkipped(rune, foe.actor)) continue;
        const weak = weaknessOf(rune, foe.actor);
        if (weak > bestWeak) { best = rune; bestWeak = weak; }
      }
      if (best) return { mode: "weapon", rune: best, weaponId: weapon.id };
    }
    if (list(actor.itemTypes?.spellcastingEntry).length && !markers.some((m) => m.mode === "spell")) return { mode: "spell" };
    return null;
  } catch (err) {
    console.warn(`${MODULE_ID} | #2832: choosing a Consume Soul mode failed:`, err?.message ?? err);
    return null;
  }
}

const summaryOf = (choice, entry) =>
  choice.mode === "healing" ? `Healing ${entry.healFormula}` : choice.mode === "weapon" ? `Empower Weapon (${choice.rune})` : `Empower Spell (+${entry.statusBonus} status)`;

/** The npcSelf vocabulary entries `item` offers `combatant` (zero or one), for computeNpcSelfEntries. Never throws. */
export function consumeSoulEntries(combat, combatant, item, entry, actionsRemaining, core) {
  try {
    if (!entry || COST > actionsRemaining) return [];
    const choice = chooseSoulMode(combat, combatant, entry, core);
    if (!choice) return [];
    return [{
      itemId: item.id, slug: core.actionItemSlug(item), name: item.name, family: CONSUME_SOUL_FAMILY, cost: COST, traits: core.featGatingTraits(item),
      hpFraction: null, tier: 2, effectSummary: null, durationLabel: null, frequencyLabel: null, targetId: null, affectedIds: [combatant.id],
      effect: soulEffectKey(choice), summary: `${item.name}: ${summaryOf(choice, entry)}`,
    }];
  } catch (err) {
    console.warn(`${MODULE_ID} | #2832: offering ${item?.name} failed:`, err?.message ?? err);
    return [];
  }
}

/**
 * The effect source (a plain object for `createEmbeddedDocuments`) for Empower Weapon or Empower Spell. Both last until the end of the creature's
 * NEXT turn (`value: 1`, `turn-end`, counted from its initiative like Maelstrom Flow's, which uses 0 for the current turn). Weapon: one native
 * `AdjustStrike` rule scoped to the weapon's item id, so the weapon's own rune data is untouched. Spell: a `status` FlatModifier (PF2e's own
 * stacking: a status bonus never stacks with another status bonus).
 */
export function buildConsumeSoulEffect({ mode, rune = null, weapon = null, bonus = 2, worldTime = 0, initiative = null, origin = null }) {
  const isWeapon = mode === "weapon";
  const rules = isWeapon
    ? [{ key: "AdjustStrike", mode: "add", property: "property-runes", value: rune, definition: [`item:id:${weapon?.id}`] }]
    : [{ key: "FlatModifier", selector: ["spell-attack", "spell-dc"], type: "status", value: bonus }];
  return withModuleEndsWithCombat({ // #2905: until the end of its next turn (rounds, turn-end)
    name: isWeapon ? `Effect: Consume Soul (Empower Weapon: ${rune})` : "Effect: Consume Soul (Empower Spell)",
    type: "effect",
    img: "icons/magic/unholy/energy-smoke-pink.webp",
    system: {
      slug: isWeapon ? `effect-consume-soul-weapon-${rune}` : "effect-consume-soul-spell",
      description: { value: isWeapon
        ? `<p>${weapon?.name ?? "The weapon"} has the ${rune} rune until the end of the creature's next turn.</p>`
        : `<p>A +${bonus} status bonus to spell DCs and spell attack modifiers until the end of the creature's next turn.</p>` },
      rules,
      duration: { value: 1, unit: "rounds", expiry: "turn-end", sustained: false },
      ...(Number.isFinite(initiative) ? { start: { value: worldTime, initiative } } : {}),
      ...(origin ? { context: { origin: { actor: origin.actor, token: origin.token ?? null, item: origin.item, spellcasting: null, rollOptions: [] }, target: { actor: origin.actor, token: origin.token ?? null }, roll: null } } : {}),
    },
    flags: { [MODULE_ID]: { consumeSoul: isWeapon ? { mode, rune, weaponId: weapon?.id, settled: false } : { mode, settled: false } } },
  });
}

/**
 * Runs Consume Soul. The mode is re-resolved now: a candidate whose mode is no longer the one chosen (a stale offer, or a different mode now)
 * returns `{ performed: false }` with nothing spent. Healing goes through the module's self-heal (8d8+64, clamped at max HP); an Empower creates
 * its effect first and spends nothing when that fails. The once-per-turn use is recorded and the item's card posted only for a use that
 * happened. Never throws.
 */
export async function executeConsumeSoul(combat, combatant, item, candidate, core) {
  const noop = { performed: false };
  try {
    const entry = soulEntryFor(item);
    const choice = entry ? chooseSoulMode(combat, combatant, entry, core) : null;
    if (!choice || candidate?.effect !== soulEffectKey(choice)) return noop;
    let text;
    if (choice.mode === "healing") {
      const heal = await core.applyNpcSelfHeal(combatant, item, { params: { formula: entry.healFormula } });
      if (!heal?.performed) return noop;
      text = `${item.name}: Healing: ${heal.text}`;
    } else {
      const actor = combatant.actor;
      const weapon = choice.mode === "weapon" ? list(actor.itemTypes?.weapon).find((w) => w?.id === choice.weaponId) ?? { id: choice.weaponId, name: "The weapon" } : null;
      const source = buildConsumeSoulEffect({
        mode: choice.mode, rune: choice.rune, weapon, bonus: entry.statusBonus,
        worldTime: core.worldTime?.() ?? globalThis.game?.time?.worldTime ?? 0,
        initiative: Number.isFinite(combatant.initiative) ? combatant.initiative : null,
        origin: { actor: actor.uuid, token: combatant.token?.uuid ?? null, item: item.uuid },
      });
      try {
        await actor.createEmbeddedDocuments("Item", [source]);
      } catch (err) {
        console.error(`${MODULE_ID} | #2832: creating the Consume Soul effect failed:`, err?.message ?? err);
        return noop;
      }
      text = choice.mode === "weapon"
        ? `${item.name}: Empower Weapon: ${weapon.name} gains the ${choice.rune} rune until the end of its next turn`
        : `${item.name}: Empower Spell: +${entry.statusBonus} status bonus to spell DCs and spell attack modifiers until the end of its next turn`;
    }
    try {
      await core.postNpcSelfUsage(item);
    } catch (err) {
      console.warn(`${MODULE_ID} | #2832: posting ${item.name}'s card failed:`, err?.message ?? err);
    }
    try {
      await core.setAbilityRecharge(combat, combatant.id, SLUG, "1"); // used this turn: back next turn
    } catch (err) {
      console.warn(`${MODULE_ID} | #2832: recording ${item.name}'s use failed:`, err?.message ?? err);
    }
    return { performed: true, attacks: 0, text, tone: "success", gmNote: GM_NOTE };
  } catch (err) {
    console.error(`${MODULE_ID} | #2832: ${item?.name} failed:`, err?.message ?? err);
    return noop;
  }
}
