/**
 * #2545: auras that roll a save when a creature enters them (Bioluminescent Maelstrom of the Warden of Oceans and Rivers).
 * The reviewed rows live in data/npc-aura-enter-table.json; a row matches an action item by name and the `descriptionHash`
 * of its text, and the item's own DC and radius must agree with the row, so a changed or different-DC variant is never
 * matched by name alone. This file holds the validator, the loader and the matcher; sibling of #2145's npc-aura-save.mjs.
 */
import { descriptionHash } from "./npc-prose-table.mjs";
import { KNOWN_CONDITION_SLUGS } from "./npc-ability-parse.mjs";
import { creatureAllowed, inAura, auraOn } from "./npc-aura-save.mjs";
import { immunitySourceKey, withImmunityEntry } from "./npc-ability-immunity-record.mjs";
import { combatantForToken } from "./troop-combatants.mjs"; // #3495
import { positionOf } from "./token-destination.mjs"; // #3859
import { segmentViews, segmentLabel } from "./troop-segments.mjs"; // #4393

const MODULE_ID = "pf2e-dungeon-crawl";
const isObj = (v) => v !== null && typeof v === "object" && !Array.isArray(v);
const nonEmpty = (v) => typeof v === "string" && v.length > 0;
const HASH_RE = /^[0-9a-f]{14}$/;
const UNTIL = ["endOfNextTurn"];
const PULLS = ["nextTurnFirstAction", "eachTurnStartInAura"];
const RESAVES = ["endOfTurn"];
const DEGREES = ["failure", "criticalFailure"];

function conditionProblems(list, where) {
  if (!Array.isArray(list)) return [`${where} must be an array`];
  const p = [];
  list.forEach((c, i) => {
    if (!isObj(c) || !KNOWN_CONDITION_SLUGS.includes(c.slug)) return p.push(`${where}[${i}]: unknown condition slug`);
    if (!(c.value === null || (Number.isInteger(c.value) && c.value > 0))) p.push(`${where}[${i}]: value must be null or a positive integer`);
    if (!nonEmpty(c.sourceFamily)) p.push(`${where}[${i}]: sourceFamily required (every condition the module applies is attributed)`);
    if (c.until !== undefined && !UNTIL.includes(c.until)) p.push(`${where}[${i}]: until must be one of ${UNTIL.join("/")}`);
    if (c.whileInAura !== undefined && typeof c.whileInAura !== "boolean") p.push(`${where}[${i}]: whileInAura must be a boolean`);
  });
  return p;
}

function degreeProblems(d, where) {
  if (!isObj(d)) return [`${where} must be an object`];
  const p = conditionProblems(d.conditions, `${where}.conditions`);
  if (!PULLS.includes(d.pull)) p.push(`${where}.pull must be one of ${PULLS.join("/")}`);
  if (d.resave !== undefined && !RESAVES.includes(d.resave)) p.push(`${where}.resave must be one of ${RESAVES.join("/")}`);
  return p;
}

function entryProblems(e) {
  const p = [];
  if (!isObj(e)) return ["entry must be an object"];
  if (!nonEmpty(e.key)) p.push("key required");
  if (!nonEmpty(e.name)) p.push("name required");
  if (!HASH_RE.test(String(e.descriptionHash))) p.push("descriptionHash must be 14 hex digits");
  if (!(Number.isInteger(e.radiusFeet) && e.radiusFeet > 0)) p.push("radiusFeet must be a positive integer");
  if (e.radiusFlag !== undefined && !nonEmpty(e.radiusFlag)) p.push("radiusFlag must be a non-empty string");
  const s = e.save;
  if (!isObj(s) || !["fortitude", "reflex", "will"].includes(s.stat) || !(Number.isInteger(s.dc) && s.dc > 0)) p.push("save must be { stat: fortitude|reflex|will, dc }");
  if (e.creatureFilter !== null && !(isObj(e.creatureFilter) && nonEmpty(e.creatureFilter.excludeTrait))) p.push("creatureFilter must be null or { excludeTrait }");
  if (!(Number.isInteger(e.immunitySeconds) && e.immunitySeconds > 0)) p.push("immunitySeconds must be a positive integer");
  if (typeof e.difficultTerrainNote !== "boolean") p.push("difficultTerrainNote must be a boolean");
  if (!isObj(e.degrees)) p.push("degrees must be an object");
  else {
    for (const k of Object.keys(e.degrees)) if (!DEGREES.includes(k)) p.push(`unknown degree ${k}`);
    for (const k of DEGREES) p.push(...degreeProblems(e.degrees[k], `degrees.${k}`));
  }
  if (!nonEmpty(e.reviewer)) p.push("reviewer required");
  if (!nonEmpty(e.approvedBy)) p.push("approvedBy required");
  const f = e.fixture;
  if (!isObj(f) || f.name !== e.name || f.descriptionHash !== e.descriptionHash) p.push("fixture must be { name, descriptionHash } equal to the entry's own");
  return p;
}

/** Validates the table: `{ entries, problems }`. A bad or duplicate entry is dropped with a problem and the rest load. */
export function validateAuraEnterTable(raw) {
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
export async function loadAuraEnterTable() {
  if (LOADED) return TABLE_CACHE;
  try {
    const res = await fetch(`modules/${MODULE_ID}/data/npc-aura-enter-table.json`);
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const { entries, problems } = validateAuraEnterTable(await res.json());
    for (const problem of problems) console.error(`${MODULE_ID} | #2545: skipping aura-enter ${problem}`);
    TABLE_CACHE = entries;
    LOADED = true;
    return entries;
  } catch (err) {
    console.error(`${MODULE_ID} | #2545: aura enter table unavailable:`, err?.message ?? err);
    return TABLE_CACHE;
  }
}

/** The loaded table, or [] before `loadAuraEnterTable` has resolved. */
export function getAuraEnterTable() {
  return TABLE_CACHE;
}

/** Test seam: replaces the table (null clears it). */
export function setAuraEnterTable(entries) {
  TABLE_CACHE = Array.isArray(entries) ? entries : [];
  LOADED = Array.isArray(entries) && entries.length > 0;
}

/**
 * The row for an action `item`: its name and the hash of its description text must match, and the text's own save DC
 * (`dc:N`) and radius (`N feet`) must agree with the row. A disagreement returns null with a console error.
 */
export function matchAuraEnterEntry(entries, item) {
  if (!item?.name || !Array.isArray(entries)) return null;
  const text = item.system?.description?.value;
  const hash = descriptionHash(text);
  const entry = entries.find((e) => e.name === item.name && e.descriptionHash === hash);
  if (!entry) return null;
  const html = String(text ?? "");
  const dc = Number(/dc:(\d+)/i.exec(html)?.[1]);
  const feet = Number(/(\d+)\s*feet/i.exec(html)?.[1]);
  if (dc !== entry.save.dc || feet !== entry.radiusFeet) {
    console.error(`${MODULE_ID} | #2545: ${item.name} text says DC ${Number.isFinite(dc) ? dc : "?"} and ${Number.isFinite(feet) ? feet : "?"} feet, the row says DC ${entry.save.dc} and ${entry.radiusFeet} feet: not matched`);
    return null;
  }
  return entry;
}

/**
 * The aura's radius in feet: the live number the system writes for the aura (flags.system, else the flags.pf2e alias; it
 * already includes the base and any All Are One bonus) when a positive finite number, else the row's `radiusFeet`.
 */
export function effectiveRadiusFeet(entry, bearerActor) {
  const path = String(entry?.radiusFlag ?? "").split(".").filter(Boolean);
  if (path.length) {
    for (const ns of ["system", "pf2e"]) {
      let v = bearerActor?.flags?.[ns];
      for (const k of path) v = v?.[k];
      if (typeof v === "number" && Number.isFinite(v) && v > 0) return v;
    }
  }
  return entry?.radiusFeet;
}

// ---- the entry check (Task 3) ------------------------------------------------------------------------------------------

/** The immunity slug the 24 hour window is recorded under on the creature (the row's `sourceFamily`). */
export const IMMUNITY_SLUG = "bioluminescent-maelstrom";
export const INSIDE_FLAG = "auraEnterInside";
export const PULL_FLAG = "auraEnterPull";
export const HELD_FLAG = "auraEnterHeld";
/** The card's last line (spec 7: the aura is difficult terrain; the module draws no terrain layer, movement cost is the system's). */
export const TERRAIN_NOTE = "the aura is difficult terrain: movement cost is the system's";
const PULL_KINDS = { nextTurnFirstAction: "next", eachTurnStartInAura: "eachTurn" };

const asArray = (v) => (Array.isArray(v) ? v : []);
const esc = (v) => String(v ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
const actionItemsOf = (actor) => Array.from(actor?.itemTypes?.action ?? Array.from(actor?.items ?? []).filter((i) => i?.type === "action"));

/** The record key for a bearer and a creature. */
export const insideKey = (bearerId, creatureId, segmentTokenId = null) => `${bearerId}:${creatureId}${segmentTokenId != null ? `:${segmentTokenId}` : ""}`; // #4393: a troop is inside segment by segment

/** #4393: a creature's name on a card, with its segment when it is one of a troop's ("segment 1 of 3"). */
const cardName = (creature) => { const seg = segmentLabel(creature).replace(/: $/, ""); return seg ? `${creature.name} (${seg})` : creature.name; };

/** Whether a creature is newly inside: outside before the move, inside after it (both judged by position). Unknown is not newly. */
export function newlyInside({ before, after }) {
  return before === false && after === true;
}

/** The marker's card line: what the creature must do with its first action. */
export function pullLine(creatureName, wardenName, kind) {
  return kind === "eachTurn"
    ? `${creatureName} must use the first action of its turn to move as close to ${wardenName} as possible`
    : `${creatureName} must use its first action on its next turn to move as close to ${wardenName} as possible`;
}

const OUTCOME_TEXT = { criticalSuccess: "critical success", success: "success", failure: "failure", criticalFailure: "critical failure" };

/** The entry card: one paragraph for the save, one for the pull when there is one, the terrain note last. */
export function renderEntryCard({ bearer, aura, creature, outcome, save, dc, applied, pull, terrain }) {
  const head = `<p><strong>${esc(bearer)}</strong>: ${esc(aura)} (${esc(save)} DC ${dc}) against ${esc(creature)}: ${esc(OUTCOME_TEXT[outcome] ?? outcome)}${applied ? ` (${esc(applied)})` : ""}.</p>`;
  const pulled = pull ? `<p>${esc(pull)}.</p>` : "";
  return `${head}${pulled}${terrain ? `<p><em>${terrain}</em></p>` : ""}`;
}

/**
 * Writes the creature's 24 hour window against this warden (the #1817 actor flag, keyed by the warden's token UUID) and mirrors it as a
 * sheet effect (display only: a failing mirror never undoes the window). `opts`: { now(), mirror(args) }.
 */
export async function writeImmunityWindow(creature, bearer, seconds, item, { now, mirror }) {
  const sourceKey = immunitySourceKey(bearer.actor, bearer.token);
  const t = now();
  const existing = creature.actor.getFlag?.(MODULE_ID, "npcAbilityImmunity");
  await creature.actor.setFlag(MODULE_ID, "npcAbilityImmunity", withImmunityEntry(existing, sourceKey, IMMUNITY_SLUG, t + seconds, t));
  try {
    await mirror?.({ targetActor: creature.actor, sourceActor: bearer.actor, item, window: { kind: "seconds", seconds } });
  } catch (err) {
    console.error(`${MODULE_ID} | #2545: mirroring the immunity failed:`, err?.message ?? err);
  }
}

/** Whether `creature` is inside this warden's 24 hour window now. */
export function isImmune(creature, bearer, deps) {
  return deps.readImmunity(creature.actor, immunitySourceKey(bearer.actor, bearer.token), IMMUNITY_SLUG) > deps.now();
}

async function writeFlag(combat, key, value) {
  await combat.setFlag?.(MODULE_ID, key, value);
}

/** Posts the pull marker for `creature` (one per creature) and returns the card line. */
async function postPull(combat, bearer, creature, kind) {
  const markers = { ...(combat.getFlag?.(MODULE_ID, PULL_FLAG) ?? {}) };
  markers[creature.id] = { bearerId: bearer.id, name: bearer.name, round: combat.round ?? 0, turn: combat.turn ?? 0, kind };
  await writeFlag(combat, PULL_FLAG, markers);
  return pullLine(creature.name, bearer.name, kind);
}

async function applyDegree(combat, bearer, creature, item, entry, degree, deps) {
  const applied = [];
  for (const cond of entry.degrees[degree].conditions) {
    const result = await deps.applyCondition(combat, creature, { slug: cond.slug, value: cond.value, sourceFamily: cond.sourceFamily }, { source: bearer });
    if (result === "negated") {
      applied.push(`${cond.slug} (negated)`);
      continue;
    }
    if (!result) continue;
    applied.push(cond.value ? `${cond.slug} ${cond.value}` : cond.slug);
    if (cond.until) await deps.scheduleRemoval(combat, creature, cond.slug, { until: cond.until, source: item.name });
  }
  return applied.join(", ");
}

/** The held record with this pair added once. */
function withHeld(list, record) {
  const kept = asArray(list).filter((h) => !(h?.creatureId === record.creatureId && h?.bearerId === record.bearerId && (h?.segmentTokenId ?? null) === (record.segmentTokenId ?? null))); // #4431: a troop is held segment by segment
  return [...kept, record];
}

/** Rolls the aura's save for `creature` and applies the degree. */
async function rollEntry(combat, bearer, creature, item, entry, deps) {
  const outcome = await deps.rollNpcAbilitySave(bearer, creature, item, { save: entry.save.stat, dc: entry.save.dc, traits: [...(item.system?.traits?.value ?? [])], rollOptions: [] });
  if (!outcome) {
    await deps.whisperGm(`<p>${esc(cardName(creature))}: ${esc(item.name)} ${entry.save.stat} DC ${entry.save.dc}: no save result -- apply the aura's effect by hand.</p>`);
    return;
  }
  let applied = "";
  let pull = null;
  if (outcome === "success" || outcome === "criticalSuccess") {
    await deps.writeImmunity(creature, bearer, entry.immunitySeconds, item);
  } else if (outcome === "failure" || outcome === "criticalFailure") {
    const degree = entry.degrees[outcome];
    applied = await applyDegree(combat, bearer, creature, item, entry, outcome, deps);
    if (outcome === "criticalFailure") await writeFlag(combat, HELD_FLAG, withHeld(combat.getFlag?.(MODULE_ID, HELD_FLAG), { creatureId: creature.id, bearerId: bearer.id, entryKey: entry.key, ...(creature.segmentTokenId != null ? { segmentTokenId: creature.segmentTokenId } : {}) }));
    pull = await postPull(combat, bearer, creature, PULL_KINDS[degree.pull]);
  }
  const card = { bearer: bearer.name, aura: item.name, creature: cardName(creature), outcome, save: entry.save.stat, dc: entry.save.dc, applied, pull, terrain: entry.difficultTerrainNote ? TERRAIN_NOTE : null };
  await deps.chatLine({ ...card, html: renderEntryCard(card) });
}

/**
 * #2545: `movedToken` (a token document, already moved) was at `before` (`{ x, y }`) before the move. For every living bearer whose reviewed
 * aura (matched by name and text hash) is on, either the mover is a creature the aura allows that is now inside the radius (the radius
 * the system writes for the aura, else the row's) after being outside before it, or the mover is the bearer and each other creature newly
 * inside is judged the same way. Each pair rolls once per entry: an inside record on the combat (`auraEnterInside`) is set when a creature
 * is found inside and cleared when found outside, and an immune creature (the 24 hour window) is recorded but does not roll. GM client,
 * module combats and started combats only. Never throws: one pair's failure is logged and the rest still run.
 *
 * `deps`: { table?, isActiveGm(), isModuleCombat(combat), auraCenterOf(combatant), distanceFeet(centerOrToken, token),
 * rollNpcAbilitySave(bearer, creature, item, descriptor), applyCondition(combat, creature, condition, { source }),
 * scheduleRemoval(combat, creature, slug, { until, source }), readImmunity(actor, sourceKey, slug), writeImmunity(creature, bearer, seconds, item),
 * now(), chatLine(data), whisperGm(html) }.
 */
export async function runAuraEntry(combat, movedToken, before, deps) {
  try {
    if (!combat?.started || !movedToken || !Number.isFinite(before?.x) || !Number.isFinite(before?.y)) return;
    if (!deps.isActiveGm() || !deps.isModuleCombat(combat)) return;
    const table = deps.table ?? getAuraEnterTable();
    if (!table.length) return;
    const all = Array.from(combat.combatants ?? []);
    const mover = combatantForToken({ combatants: all }, movedToken); // #3495: any troop segment
    if (!mover) return;
    const auras = [];
    for (const bearer of all) {
      if (bearer.isDefeated || !bearer.token) continue;
      for (const item of actionItemsOf(bearer.actor)) {
        const entry = matchAuraEnterEntry(table, item);
        if (entry && auraOn(entry, bearer.actor)) auras.push({ bearer, item, entry });
      }
    }
    if (!auras.length) return;
    const inside = new Set(asArray(combat.getFlag?.(MODULE_ID, INSIDE_FLAG)));
    const persist = () => writeFlag(combat, INSIDE_FLAG, [...inside]);
    const placed = (tok) => ({ x: before.x, y: before.y, width: tok.width, height: tok.height });
    // #3859: the moved token's DESTINATION (the payload the caller noted with noteArrival), not its document, which keeps the old square until the animation lands.
    const dest = positionOf(movedToken);
    const arrived = (tok) => (tok?.id === movedToken.id ? { id: tok.id, x: dest.x, y: dest.y, width: dest.width ?? tok.width, height: dest.height ?? tok.height } : tok);
    for (const { bearer, item, entry } of auras) {
      const sized = { radiusFeet: effectiveRadiusFeet(entry, bearer.actor) };
      const rawNow = deps.auraCenterOf(bearer);
      const centerNow = rawNow === bearer.token ? arrived(bearer.token) : rawNow;
      // A moving bearer's centre before the move is its own token at the old position; a displaced halo point does not move with it.
      const centerBefore = mover === bearer && rawNow === bearer.token ? placed(bearer.token) : centerNow;
      const within = (center, tok) => inAura(deps.distanceFeet(center, tok), sized);
      // #4393: a troop is judged (and saves) segment by segment, each by its own token ("make any checks or saves separately for each segment"): a moving segment alone when the troop is the mover, every segment when the bearer moves
      const creatures = mover === bearer
        ? all.filter((c) => c !== bearer).flatMap((c) => segmentViews(c))
        : segmentViews(mover).filter((v) => v.segmentTokenId == null || v.segmentTokenId === movedToken.id);
      for (const creature of creatures) {
        try {
          if (creature.id === bearer.id || creature.isDefeated || !creature.token || !creatureAllowed(entry, creature.actor)) continue;
          const key = insideKey(bearer.id, creature.id, creature.segmentTokenId);
          const after = within(centerNow, arrived(creature.token));
          if (!after) {
            if (inside.delete(key)) await persist();
            await releaseHeld(combat, { creatureId: creature.id, bearerId: bearer.id, ...(creature.segmentTokenId != null ? { segmentTokenId: creature.segmentTokenId } : {}) }, deps);
            continue;
          }
          if (inside.has(key)) continue;
          const wasInside = within(centerBefore, creature.token.id === movedToken.id ? placed(creature.token) : creature.token); // #4393: the moved token itself (a segment view's token), not the combatant
          // Recorded before the roll, so a failure part-way never rolls the same entry twice.
          inside.add(key);
          await persist();
          if (!newlyInside({ before: wasInside, after })) continue;
          if (isImmune(creature, bearer, deps)) continue;
          await rollEntry(combat, bearer, creature, item, entry, deps);
        } catch (err) {
          console.error(`${MODULE_ID} | #2545: ${item.name} of ${bearer.name} against ${creature.name} failed:`, err?.message ?? err);
        }
      }
    }
  } catch (err) {
    console.error(`${MODULE_ID} | #2545: aura entry check failed:`, err?.message ?? err);
  }
}

// ---- turn start, end-of-turn re-save and the hold (Task 4) ---------------------------------------------------------------

const combatantById = (combat, id) => Array.from(combat?.combatants ?? []).find((c) => c.id === id) ?? null;
/** #4431: the creature a hold is about: the held SEGMENT of a troop (its own token and actor), else the combatant. */
const heldView = (combatant, h) => (h?.segmentTokenId != null ? segmentViews(combatant).find((v) => v.segmentTokenId === h.segmentTokenId) ?? null : combatant);
const heldOf = (combat) => asArray(combat?.getFlag?.(MODULE_ID, HELD_FLAG)).filter((h) => h && typeof h === "object" && h.creatureId && h.bearerId);
const rowFor = (table, key) => table.find((e) => e.key === key) ?? null;
const actionFor = (bearer, entry, table) => actionItemsOf(bearer.actor).find((i) => matchAuraEnterEntry(table, i) === entry) ?? null;

/** Whether a hold record matches `filter` (`{ creatureId?, bearerId? }` both must match when both are given, or `{ all: true }`; empty matches nothing). */
const matchesFilter = (h, f) => !!f && (f.all === true || ((f.creatureId !== undefined || f.bearerId !== undefined) && (f.creatureId === undefined || h.creatureId === f.creatureId) && (f.bearerId === undefined || h.bearerId === f.bearerId) && (f.segmentTokenId === undefined || (h.segmentTokenId ?? null) === f.segmentTokenId)));

/** Removes pull markers: by creature, by bearer or all. Never throws. */
export async function clearPullMarkers(combat, filter) {
  try {
    const markers = combat?.getFlag?.(MODULE_ID, PULL_FLAG);
    if (!markers || typeof markers !== "object" || Array.isArray(markers) || !filter) return;
    const kept = Object.fromEntries(Object.entries(markers).filter(([id, m]) => !(filter.all === true || (filter.creatureId !== undefined && id === filter.creatureId) || (filter.bearerId !== undefined && m?.bearerId === filter.bearerId))));
    if (Object.keys(kept).length !== Object.keys(markers).length) await writeFlag(combat, PULL_FLAG, kept);
  } catch (err) {
    console.error(`${MODULE_ID} | #2545: clearing the pull markers failed:`, err?.message ?? err);
  }
}

/**
 * Lifts the holds matching `filter` (`{ creatureId }`, `{ bearerId }`, both, or `{ all: true }`): removes the aura's own Dazzled (the one flagged with
 * the row's `sourceFamily` and the warden's actor id, so another source's Dazzled stays) through `deps.removeCondition(creature, slug, { sourceFamily,
 * sourceActorId })`, drops the records and clears the creature's pull marker. GM client and module combats only. Never throws (at combat end
 * the flag writes may fail).
 */
export async function releaseHeld(combat, filter, deps) {
  try {
    if (!combat || !deps.isActiveGm() || !deps.isModuleCombat(combat)) return;
    const all = heldOf(combat);
    const gone = all.filter((h) => matchesFilter(h, filter));
    if (!gone.length) return;
    const table = deps.table ?? getAuraEnterTable();
    for (const h of gone) {
      try {
        const creature = heldView(combatantById(combat, h.creatureId), h); // #4431: the held segment
        const bearer = combatantById(combat, h.bearerId);
        const family = rowFor(table, h.entryKey)?.degrees?.criticalFailure?.conditions?.find((c) => c.whileInAura)?.sourceFamily ?? IMMUNITY_SLUG;
        if (creature) await deps.removeCondition(creature, "dazzled", { sourceFamily: family, sourceActorId: bearer?.actor?.id });
      } catch (err) {
        console.error(`${MODULE_ID} | #2545: lifting the hold on ${h.creatureId} failed:`, err?.message ?? err);
      }
    }
    try {
      await writeFlag(combat, HELD_FLAG, all.filter((h) => !gone.includes(h)));
      for (const h of gone) {
        const m = combat.getFlag?.(MODULE_ID, PULL_FLAG)?.[h.creatureId];
        const stillHeld = all.some((o) => !gone.includes(o) && o.creatureId === h.creatureId && o.bearerId === h.bearerId); // #4431: another segment of the troop is still held
        if (m?.kind === "eachTurn" && m.bearerId === h.bearerId && !stillHeld) await clearPullMarkers(combat, { creatureId: h.creatureId });
      }
    } catch (err) {
      console.error(`${MODULE_ID} | #2545: clearing the hold records failed:`, err?.message ?? err);
    }
  } catch (err) {
    console.error(`${MODULE_ID} | #2545: releasing holds failed:`, err?.message ?? err);
  }
}

/** The shared gate: GM client, module combat, started combat, a living creature with a token. */
function gate(combat, creature, deps) {
  return !!combat?.started && !!creature && !creature.isDefeated && !!creature.token && deps.isActiveGm() && deps.isModuleCombat(combat);
}

/** What a hold needs to be judged: its warden, row, item; null when the warden is gone or defeated, or the item no longer matches the row. */
function holdContext(combat, h, table) {
  const bearer = combatantById(combat, h.bearerId);
  if (!bearer || bearer.isDefeated || !bearer.token) return null;
  const entry = rowFor(table, h.entryKey);
  const item = entry ? actionFor(bearer, entry, table) : null;
  return item && auraOn(entry, bearer.actor) ? { bearer, entry, item } : null;
}

const stillInside = (bearer, entry, creature, deps) => inAura(deps.distanceFeet(deps.auraCenterOf(bearer), creature.token), { radiusFeet: effectiveRadiusFeet(entry, bearer.actor) });

/**
 * #2545: `combatant`'s turn just began. For each critical-failure hold on it: a warden that is gone, a creature that left the radius or an
 * item that no longer matches releases it; an immune creature is left alone; otherwise the eachTurn marker and its card line are posted again
 * (the first action of the turn must move toward the warden; the module does not force it). No save is rolled here. Never throws.
 */
export async function runAuraTurnStart(combat, combatant, deps) {
  try {
    if (!gate(combat, combatant, deps)) return;
    const table = deps.table ?? getAuraEnterTable();
    if (!table.length) return;
    for (const h of heldOf(combat).filter((x) => x.creatureId === combatant.id)) {
      try {
        const seg = heldView(combatant, h); // #4431: the held segment, judged by its own token
        const ctx = holdContext(combat, h, table);
        if (!seg || !ctx || !stillInside(ctx.bearer, ctx.entry, seg, deps)) {
          await releaseHeld(combat, { creatureId: h.creatureId, bearerId: h.bearerId, ...(h.segmentTokenId != null ? { segmentTokenId: h.segmentTokenId } : {}) }, deps);
          continue;
        }
        if (isImmune(seg, ctx.bearer, deps)) continue;
        const pull = await postPull(combat, ctx.bearer, seg, "eachTurn");
        const card = { bearer: ctx.bearer.name, aura: ctx.item.name, creature: cardName(seg), outcome: null, pull, terrain: null };
        await deps.chatLine({ ...card, html: `<p><strong>${esc(ctx.bearer.name)}</strong>: ${esc(ctx.item.name)}: ${esc(pull)}.</p>` });
      } catch (err) {
        console.error(`${MODULE_ID} | #2545: the turn-start pull for ${combatant.name} failed:`, err?.message ?? err);
      }
    }
  } catch (err) {
    console.error(`${MODULE_ID} | #2545: aura turn start failed:`, err?.message ?? err);
  }
}

/**
 * #2545: `combatant`'s turn just ended (`ended` is `{ round, turn }` of that turn, default `combat.previous`). Its failure `next` marker is cleared
 * (unless it was posted during this very turn, which is not its next turn). Each critical-failure hold on it: a gone warden, a creature outside the
 * radius, an immune creature or an unmatched item releases it without a roll; otherwise it rolls the save again: a success or critical success
 * releases it and writes the 24 hour window, a failure or critical failure keeps it. Never throws.
 */
export async function runAuraTurnEnd(combat, combatant, deps, ended = combat?.previous) {
  try {
    if (!gate(combat, combatant, deps)) return;
    const table = deps.table ?? getAuraEnterTable();
    if (!table.length) return;
    const marker = combat.getFlag?.(MODULE_ID, PULL_FLAG)?.[combatant.id];
    if (marker?.kind === "next" && !(marker.round === ended?.round && marker.turn === ended?.turn)) await clearPullMarkers(combat, { creatureId: combatant.id });
    for (const h of heldOf(combat).filter((x) => x.creatureId === combatant.id)) {
      try {
        const seg = heldView(combatant, h); // #4431: the held segment, judged and saved by its own token
        const ctx = holdContext(combat, h, table);
        const mine = { creatureId: h.creatureId, bearerId: h.bearerId, ...(h.segmentTokenId != null ? { segmentTokenId: h.segmentTokenId } : {}) };
        if (!seg || !ctx || !stillInside(ctx.bearer, ctx.entry, seg, deps) || isImmune(seg, ctx.bearer, deps)) {
          await releaseHeld(combat, mine, deps);
          continue;
        }
        const { bearer, entry, item } = ctx;
        const outcome = await deps.rollNpcAbilitySave(bearer, seg, item, { save: entry.save.stat, dc: entry.save.dc, traits: [...(item.system?.traits?.value ?? [])], rollOptions: [] });
        if (!outcome) {
          await deps.whisperGm(`<p>${esc(cardName(seg))}: ${esc(item.name)} ${entry.save.stat} DC ${entry.save.dc}: no save result -- end the effect by hand if it succeeds.</p>`);
          continue;
        }
        const ends = outcome === "success" || outcome === "criticalSuccess";
        if (ends) {
          await releaseHeld(combat, mine, deps);
          await deps.writeImmunity(seg, bearer, entry.immunitySeconds, item);
        }
        const card = { bearer: bearer.name, aura: item.name, creature: cardName(seg), outcome, save: entry.save.stat, dc: entry.save.dc, applied: ends ? "the effect ends" : "still held", pull: null, terrain: null };
        await deps.chatLine({ ...card, html: renderEntryCard(card) });
      } catch (err) {
        console.error(`${MODULE_ID} | #2545: the end-of-turn save for ${combatant.name} failed:`, err?.message ?? err);
      }
    }
  } catch (err) {
    console.error(`${MODULE_ID} | #2545: aura turn end failed:`, err?.message ?? err);
  }
}
