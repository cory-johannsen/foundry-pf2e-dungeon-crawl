/**
 * #2746: the Strangleroot's Blood Engorged and Blood Spray (pf2e 8.7.2).
 *  - Blood Engorged (passive): "When the strangleroot uses Drain Blood, it becomes blood engorged for 1 hour or until it uses Blood Spray, whichever
 *    comes first. While blood engorged, the strangleroot turns red and loses its immunity to bleed damage."
 *  - Blood Spray (2 actions, poison): "Requirements The strangleroot is blood engorged. Effect The strangleroot sprays sap-poisoned blood in a
 *    20-foot emanation. Each creature in the emanation takes 6d10 poison damage with a basic Reflex save (DC 25). Afterward, the strangleroot is
 *    no longer blood engorged."
 *
 * The state is one module effect `Blood Engorged` on the Strangleroot: a 1-hour world-time duration (pf2e's own expiry) plus
 * `flags[MODULE].bloodEngorged.expiresAtWorldTime`, and pf2e's own `Immunity` rule element (`mode: "remove"`, `type: ["bleed"]`, #3237), which
 * takes bleed out of the derived `system.attributes.immunities` on every path (a player's persistent bleed, a spell, the module's own damage),
 * so deleting or expiring the effect brings the immunity back by itself. (pf2e removes one entry per listed type, so a second source of bleed
 * immunity would survive.) The module-only `iwrAdjustments` bypass this effect used to carry is gone. NOT flagged `endsWithCombat`: the text
 * gives it a world-time hour, which outlasts the fight (#2878/#2905). Blood Spray is a reviewed table entry (data/npc-blood-spray.json)
 * pinned by `descriptionHash`, offered only while the effect is unexpired and an enemy is in the emanation, and it always ends the state.
 *
 * Pure apart from the table load and the Foundry calls on the actors passed in; the combat machinery comes in through `deps`
 * (dungeon-combat.mjs builds them), so this file never imports the core (#2388).
 */
import { descriptionHash } from "./npc-prose-table.mjs";
import { actionItemSlug, tokenCell } from "./combat-primitives.mjs";
import { segmentEnemiesInEmanation } from "./mandible-frenzy.mjs"; // #4431: each troop segment in the emanation
import { emanationGeometryNote } from "./combat-leaves-2.mjs"; // #4306
import { trampleMultiplier, describeTrampleResult } from "./npc-trample.mjs";
import { areaDamageOptionsFor } from "./area-damage-option.mjs"; // #3385
import { segmentLabel } from "./troop-segments.mjs"; // #4431

const MODULE_ID = "pf2e-dungeon-crawl";
export const ENGORGED_FLAG = "bloodEngorged";
export const ENGORGED_SECONDS = 3600;
export const BLOOD_SPRAY_FAMILY = "bloodSpray";
const TAG = `${MODULE_ID} | #2746:`;
const isObj = (v) => v !== null && typeof v === "object" && !Array.isArray(v);
const worldNow = () => globalThis.game?.time?.worldTime ?? 0;
const esc = (v) => String(v ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
const failedSave = (o) => o === "failure" || o === "criticalFailure";

/** #3237: a fresh copy of the rule that removes the bleed immunity while the effect lasts. */
const engorgedRule = () => ({ key: "Immunity", mode: "remove", type: ["bleed"] });

/** The effect source for `name` (the Strangleroot) becoming blood engorged at world time `now`. */
export function bloodEngorgedEffect({ name, now }) {
  return {
    name: "Blood Engorged",
    type: "effect",
    img: "icons/svg/blood.svg",
    system: {
      slug: "blood-engorged",
      description: { value: `<p>${esc(name ?? "The strangleroot")} is blood engorged for 1 hour or until it uses Blood Spray: it turns red and loses its immunity to bleed damage. Blood Spray is available while this lasts.</p>` },
      duration: { value: 1, unit: "hours", expiry: null, sustained: false },
      rules: [engorgedRule()],
    },
    flags: { [MODULE_ID]: {
      agentSelfEffect: true,
      [ENGORGED_FLAG]: { expiresAtWorldTime: now + ENGORGED_SECONDS },
    } },
  };
}

function effectsOf(actor) {
  try {
    const typed = actor?.itemTypes?.effect;
    if (typed && typeof typed[Symbol.iterator] === "function") return Array.from(typed);
    const items = actor?.items;
    if (items && typeof items[Symbol.iterator] === "function") return Array.from(typeof items.values === "function" ? items.values() : items).filter((i) => i?.type === "effect");
  } catch { /* unreadable: no effects */ }
  return [];
}
const engorgedEffects = (actor) => effectsOf(actor).filter((e) => isObj(e?.flags?.[MODULE_ID]?.[ENGORGED_FLAG]));

/** Whether `actor` carries a Blood Engorged effect whose stamp is still above `now`. */
export function isEngorged(actor, now = worldNow()) {
  return engorgedEffects(actor).some((e) => {
    const at = e.flags[MODULE_ID][ENGORGED_FLAG].expiresAtWorldTime;
    return typeof at === "number" && at > now;
  });
}

/** Deletes every Blood Engorged effect on `actor`; resolves how many it removed (0 on a failure, logged). Never throws. */
export async function endEngorged(actor) {
  try {
    const ids = engorgedEffects(actor).map((e) => e.id).filter(Boolean);
    if (!ids.length) return 0;
    await actor.deleteEmbeddedDocuments("Item", ids);
    return ids.length;
  } catch (err) {
    console.error(`${TAG} ending Blood Engorged failed:`, err?.message ?? err);
    return 0;
  }
}

/** Makes `actor` blood engorged for an hour from `now`: the old effect is deleted first, so a second Drain Blood renews and never duplicates. False when it could not be made (logged). */
export async function renewEngorged(actor, { name, now = worldNow() } = {}) {
  try {
    await endEngorged(actor);
    await actor.createEmbeddedDocuments("Item", [bloodEngorgedEffect({ name: name ?? actor?.name, now })]);
    return true;
  } catch (err) {
    console.error(`${TAG} making ${actor?.name} blood engorged failed:`, err?.message ?? err);
    return false;
  }
}

const hasEngorgedRule = (rules) => rules.some((r) => isObj(r) && r.key === "Immunity" && r.mode === "remove" && Array.isArray(r.type) && r.type.includes("bleed"));

/**
 * #3237: adds the Immunity remove rule to every unexpired Blood Engorged effect that lacks it (one embedded-item update per effect, the existing
 * rules kept), so a Strangleroot engorged before this change does not keep its bleed immunity for the rest of the hour. The rules are read from
 * the effect's source (`_source.system.rules`: live `system.rules` holds RuleElement instances, not source objects). Active GM only; a failure is
 * logged and skipped; resolves how many effects it updated. Idempotent.
 */
export async function sweepEngorgedRules(actors, { now = worldNow() } = {}) {
  let updated = 0;
  if (globalThis.game?.users?.activeGM?.isSelf !== true) return updated;
  for (const actor of Array.from(actors ?? [])) {
    if (!actor) continue;
    for (const effect of engorgedEffects(actor)) {
      try {
        const at = effect.flags[MODULE_ID][ENGORGED_FLAG].expiresAtWorldTime;
        if (!(typeof at === "number" && at > now)) continue;
        const rules = effect._source?.system?.rules ?? effect.system?.rules;
        const current = Array.isArray(rules) ? rules : [];
        if (hasEngorgedRule(current)) continue;
        await effect.update({ "system.rules": [...current.map((r) => (isObj(r) ? structuredClone(r) : r)), engorgedRule()] });
        updated += 1;
      } catch (err) {
        console.warn(`${TAG} adding the bleed rule to ${actor?.name}'s Blood Engorged failed:`, err?.message ?? err);
      }
    }
  }
  return updated;
}

// --- the reviewed Blood Spray table -------------------------------------------------------------------------------------------------------

const FORMULA_RE = /^\d+d\d+(\+\d+)?$/;
const TYPE_RE = /^[a-z]+(-[a-z]+)*$/;
const ENTRY_KEYS = ["key", "name", "descriptionHash", "cost", "emanationFeet", "save", "dc", "damage", "heldBy", "reviewer", "fixture"];

function entryProblems(e) {
  const p = [];
  if (!isObj(e)) return ["entry must be an object"];
  for (const k of Object.keys(e)) if (!ENTRY_KEYS.includes(k)) p.push(`unknown field ${JSON.stringify(k)}`);
  if (!/^blood-spray\|[0-9a-f]{6}$/.test(String(e.key))) p.push("key must be blood-spray|<6 hex>");
  if (typeof e.name !== "string" || !e.name) p.push("name required");
  if (!/^[0-9a-f]{14}$/.test(String(e.descriptionHash))) p.push("descriptionHash must be 14 hex digits");
  if (e.cost !== 2) p.push("cost must be 2");
  if (!Number.isInteger(e.emanationFeet) || e.emanationFeet < 1) p.push("emanationFeet must be a positive integer");
  if (e.save !== "reflex") p.push("save must be reflex");
  if (!Number.isInteger(e.dc) || e.dc < 1) p.push("dc must be a positive integer");
  if (!isObj(e.damage) || !FORMULA_RE.test(String(e.damage.formula)) || !TYPE_RE.test(String(e.damage.type))) p.push("damage must be { formula: like 6d10, type }");
  if (!Array.isArray(e.heldBy) || !e.heldBy.length || !e.heldBy.every((h) => typeof h === "string" && h)) p.push("heldBy must be a non-empty list of creature names");
  if (typeof e.reviewer !== "string" || !e.reviewer) p.push("reviewer required");
  if (!isObj(e.fixture) || e.fixture.name !== e.name || e.fixture.descriptionHash !== e.descriptionHash) p.push("fixture must be { name, descriptionHash } equal to the entry's own");
  return p;
}

/** Validates the shipped table: `{ entries, problems }`. A bad or duplicate entry is dropped with a problem; the rest still load. Mirrors the JSON schema. */
export function validateBloodSprayTable(raw) {
  const entries = [];
  const problems = [];
  if (!isObj(raw) || !Array.isArray(raw.entries)) return { entries, problems: ["table must be an object with an entries array"] };
  const seen = new Set();
  raw.entries.forEach((e, i) => {
    const where = `entries[${i}]${isObj(e) && e.name ? ` (${e.name})` : ""}`;
    const bad = entryProblems(e);
    if (bad.length) return problems.push(...bad.map((m) => `${where}: ${m}`));
    const key = `${e.name}|${e.descriptionHash}`;
    if (seen.has(key)) return problems.push(`${where}: duplicate name and descriptionHash`);
    seen.add(key);
    entries.push(e);
  });
  return { entries, problems };
}

let TABLE_CACHE = null;

/** The validated shipped table. Never rejects: a failure logs and yields no entries (nothing is offered); failures are not cached. */
export async function loadBloodSprayTable() {
  if (TABLE_CACHE) return TABLE_CACHE;
  try {
    const res = await fetch(`modules/${MODULE_ID}/data/npc-blood-spray.json`);
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const { entries, problems } = validateBloodSprayTable(await res.json());
    for (const problem of problems) console.error(`${TAG} skipping blood-spray ${problem}`);
    TABLE_CACHE = entries;
    return entries;
  } catch (err) {
    console.error(`${TAG} blood spray table unavailable:`, err?.message ?? err);
    return [];
  }
}

/** The loaded table, or [] before `loadBloodSprayTable` has resolved. */
export const getBloodSprayTable = () => TABLE_CACHE ?? [];
/** Test seam: replaces (or clears, with null) the cached table. */
export function setBloodSprayTable(entries) { TABLE_CACHE = entries; }

/** The table entry whose item `actor` holds (name and description hash match) and whose `heldBy` names the actor: `{ entry, item }` or null. `actor.items` may be an Array or a Collection. */
export function bloodSprayEntryFor(actor, table) {
  if (!actor || !Array.isArray(table) || !table.length) return null;
  for (const item of Array.from(actor.items ?? [])) {
    const hash = descriptionHash(item?.system?.description?.value);
    const entry = table.find((e) => e.name === item?.name && e.descriptionHash === hash && e.heldBy.includes(actor.name));
    if (entry) return { entry, item };
  }
  return null;
}

// --- offer and execution ------------------------------------------------------------------------------------------------------------------

const SAVE_LABEL = Object.freeze({ reflex: "Reflex" });
const describeOffer = (entry, n) => `${entry.name} (${entry.cost} actions): each of ${n} ${n === 1 ? "enemy" : "enemies"} in a ${entry.emanationFeet}-foot emanation makes a basic ${SAVE_LABEL[entry.save]} save (DC ${entry.dc}) against ${entry.damage.formula} ${entry.damage.type} damage; the strangleroot is no longer blood engorged afterwards`;

/**
 * The vocabulary entries for `item` when it is the reviewed Blood Spray, else null (the caller then treats the item as any other). `[]` when
 * it is reviewed but not offered now (not engorged or expired, no enemy in the emanation, fewer than 2 actions left). `deps` is mandible-frenzy's
 * (opponents, lineOfSight).
 */
export async function bloodSprayEntries(combat, combatant, item, actionsRemaining, deps) {
  const table = await loadBloodSprayTable();
  const found = bloodSprayEntryFor({ name: combatant?.actor?.name, items: [item] }, table);
  if (!found) return null;
  const { entry } = found;
  if (!(actionsRemaining >= entry.cost)) return [];
  if (!isEngorged(combatant.actor, worldNow())) return [];
  const enemies = segmentEnemiesInEmanation(combat, combatant, entry, deps);
  if (!enemies.length) return [];
  return [{
    itemId: item.id, slug: actionItemSlug(item), name: item.name, family: BLOOD_SPRAY_FAMILY, cost: entry.cost, traits: [...(item.system?.traits?.value ?? [])],
    hpFraction: null, tier: 2, effectSummary: null, durationLabel: null, frequencyLabel: null,
    targetId: null, affectedIds: enemies.map((c) => c.id), effect: BLOOD_SPRAY_FAMILY,
    summary: describeOffer(entry, enemies.length),
  }];
}

/**
 * Executes Blood Spray. Re-resolves the entry, the engorged state and the enemies live; `{ performed: false }` (nothing spent) when the text
 * drifted or the effect is gone (expired, deleted, combat over). Otherwise the damage is rolled once, each enemy saves on its own (one
 * failure never stops the others) and takes the basic share, and the engorged effect is ALWAYS ended afterwards, even when nobody is caught.
 */
export async function executeBloodSpray(combat, combatant, candidate, item, deps) {
  const found = bloodSprayEntryFor({ name: combatant?.actor?.name, items: [item] }, await loadBloodSprayTable());
  if (!found || candidate?.cost !== found.entry.cost) return { performed: false };
  const { entry } = found;
  if (!isEngorged(combatant.actor, worldNow())) return { performed: false };
  const victims = segmentEnemiesInEmanation(combat, combatant, entry, deps);
  try {
    await item.toMessage?.();
  } catch (err) {
    console.error(`${TAG} posting ${item.name} failed:`, err?.message ?? err);
  }
  const nameOf = (c) => `${c.name ?? c.actor?.name ?? c.id}${c.segmentTokenId != null ? ` (${segmentLabel(c).replace(/: $/, "")})` : ""}`; // #4431
  const label = `${item.name} (${entry.damage.formula} ${entry.damage.type})`;
  const lines = [];
  const results = [];
  const described = [];
  let anyFailed = false;
  let damageRoll = null;
  if (victims.length) {
    try {
      const DamageRollClass = globalThis.CONFIG?.Dice?.rolls?.find((c) => c.name === "DamageRoll");
      if (!DamageRollClass) throw new Error("no DamageRoll class");
      damageRoll = new DamageRollClass(`(${entry.damage.formula})[${entry.damage.type}]`);
      await damageRoll.evaluate();
      try {
        await damageRoll.toMessage?.({ flavor: esc(label), speaker: globalThis.ChatMessage?.getSpeaker?.({ actor: combatant.actor, token: combatant.token }) });
      } catch (err) {
        console.warn(`${TAG} posting ${item.name}'s damage roll failed:`, err?.message ?? err);
      }
    } catch (err) {
      console.error(`${TAG} rolling ${item.name}'s damage failed:`, err?.message ?? err);
      damageRoll = null;
      lines.push(`${label}: the damage roll failed; resolve it by hand for ${victims.map(nameOf).join(", ")}.`);
    }
  }
  if (damageRoll) {
    const gridSize = combat.scene?.grid?.size ?? 100;
    const origin = deps.areaOriginFor?.("emanation", { casterCell: tokenCell(combatant.token, gridSize) }) ?? null;
    const descriptor = { save: entry.save, dc: entry.dc, traits: [...(item.system?.traits?.value ?? [])], rollOptions: ["area-effect"], ...(origin ? { area: { origin, shape: "emanation" } } : {}) };
    for (const victim of victims) {
      try {
        const outcome = await deps.rollSave(combatant, victim, item, descriptor);
        if (!outcome) {
          lines.push(`${nameOf(victim)}: no save result -- resolve by hand`);
          results.push({ targetId: victim.id, text: "no save result -- resolve by hand", tone: "neutral" });
          continue;
        }
        await deps.applyBasicSaveDamage(damageRoll, outcome, victim, combatant, { rollOptions: areaDamageOptionsFor({ area: "emanation" }) }); // #3385: the emanation
        const amount = Math.floor((Number(damageRoll.total) || 0) * trampleMultiplier(outcome));
        const text = describeTrampleResult({ name: nameOf(victim), outcome, amount: Number.isFinite(damageRoll.total) ? amount : null });
        if (failedSave(outcome)) anyFailed = true;
        described.push(text);
        results.push({ targetId: victim.id, ...(victim.segmentTokenId != null ? { segmentTokenId: victim.segmentTokenId } : {}), outcome, text, tone: failedSave(outcome) ? "success" : "failure" });
      } catch (err) {
        console.error(`${TAG} ${item.name} on ${nameOf(victim)} failed:`, err?.message ?? err);
        lines.push(`${nameOf(victim)}: failed (${err?.message ?? err}) -- resolve by hand`);
        results.push({ targetId: victim.id, text: "could not be resolved -- resolve by hand", tone: "neutral" });
      }
    }
  }
  const ended = await endEngorged(combatant.actor); // always: "Afterward, the strangleroot is no longer blood engorged."
  if (!ended) lines.push(`${nameOf(combatant)}: the Blood Engorged effect could not be removed; delete it by hand.`);
  const text = `${label}: ${described.join("; ") || (victims.length ? "no creature resolved" : "no creature was caught")}. ${nameOf(combatant)} is no longer blood engorged.`;
  return { performed: true, attacks: 0, text, tone: anyFailed ? "success" : "neutral", results, gmNote: [lines.length ? lines.join("\n") : `${entry.save} DC ${entry.dc}, ${entry.emanationFeet}-foot emanation`, ...emanationGeometryNote(combat, combatant, entry.emanationFeet, item.name)].join("\n") }; // #4306: the #4190 troop geometry, GM-only, none without a troop
}
