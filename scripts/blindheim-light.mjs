/**
 * #2271: the Blindheim's Spotlight (pf2e 8.7.2; Blindheim and Throttled Blindheim, one identical text, level 2, 1 action, concentrate and light):
 * "Bright light shines from the blindheim's eyes in a 30-foot emanation (also creating dim light to 60 feet). Each creature in the bright light
 * when the blindheim uses this action, or who enters it while the light continues, must attempt a DC 18 Fortitude save. It is then temporarily
 * immune for 1 hour. This light remains until the blindheim dims its eyes by using this action again." Critical success unaffected; success
 * Dazzled for 1 round; failure Blinded for 1d4 rounds; critical failure Blinded for 1 hour.
 *
 * The reviewed table (data/npc-blindheim-light.json) pins the item by name and `descriptionHash`; a changed text disables it. The use switches the
 * token's OWN light: off to on writes bright 30 and dim 60 (only those two light fields, as fire-sources.mjs does) and saves the prior values on
 * `flags.pf2e-dungeon-crawl.blindheimLight.restoreLight`; the second use restores them. The light stays until that second use (the text), whether or
 * not the blindheim is defeated or the combat ends. Creatures in the light when it is switched on, and each that enters it later (an `updateToken`
 * move of the creature, or of the blindheim itself, resolved by the active GM only), roll the save once and are immune for an hour, recorded per
 * creature TOKEN on `blindheimLight.immune` (an unlinked token's actor shares its base actor's id, so the actor id would merge two creatures).
 *
 * #2388: this file never imports the combat core. `core` (dungeon-combat.mjs BLINDHEIM_CORE): rollSaveDetailed(combatant, target, item, descriptor)
 * (rollNpcAbilitySaveDetailed), applyDegree(combat, combatant, item, target, degree, { dc }) (applyNpcAbilityDegree, which also tracks the
 * condition's expiry on the combat), applyConditionWithReactions(combat, target, condition, { source }), pf2eDistanceFeet(a, b, gridSize, gridFeet),
 * actionItemSlug(item), featGatingTraits(item), postUsage(item), whisperGm(html), actionItems(actor).
 */
import { descriptionHash } from "./npc-prose-table.mjs";
import { combatantForToken } from "./troop-combatants.mjs"; // #3495
import { segmentViews, segmentLabel } from "./troop-segments.mjs"; // #4431
import { inEmanationReach } from "./troop-far-edge.mjs"; // #4431
import { hasConditionExpiry } from "./npc-condition-expiry.mjs"; // #2727
import { noteArrival, positionOf } from "./token-destination.mjs"; // #3859

const MODULE_ID = "pf2e-dungeon-crawl";
const FLAG = "blindheimLight";
const SECONDS_PER_ROUND = 6;
const CREATURE_TYPES = new Set(["character", "npc", "familiar"]);
const CONDITIONS = ["dazzled", "blinded"];
const DEGREES = ["criticalSuccess", "success", "failure", "criticalFailure"];
export const BLINDHEIM_FAMILY = "blindheimLight";

const isObj = (v) => v !== null && typeof v === "object" && !Array.isArray(v);
const isStr = (v) => typeof v === "string" && v.length > 0;
const num = (v) => (typeof v === "number" && Number.isFinite(v) ? v : 0);
const noExtra = (o, allowed, where, p) => {
  for (const k of Object.keys(o)) if (!allowed.includes(k)) p.push(`${where}: unknown field ${JSON.stringify(k)}`);
};

function degreeProblems(name, spec) {
  const where = `degrees.${name}`;
  if (name === "criticalSuccess") return spec === null ? [] : [`${where} must be null (the text: unaffected)`];
  if (!isObj(spec)) return [`${where}: a condition and a duration are required`];
  const p = [];
  noExtra(spec, ["condition", "rounds", "seconds", "roundsFormula"], where, p);
  if (!CONDITIONS.includes(spec.condition)) p.push(`${where}: condition must be dazzled or blinded`);
  const durations = ["rounds", "seconds", "roundsFormula"].filter((k) => spec[k] !== undefined);
  if (durations.length !== 1) p.push(`${where}: exactly one of rounds, seconds or roundsFormula is required`);
  if (spec.rounds !== undefined && !(Number.isInteger(spec.rounds) && spec.rounds > 0)) p.push(`${where}: rounds must be a positive integer`);
  if (spec.seconds !== undefined && !(Number.isInteger(spec.seconds) && spec.seconds > 0)) p.push(`${where}: seconds must be a positive integer`);
  if (spec.roundsFormula !== undefined && !/^1d\d+$/.test(String(spec.roundsFormula))) p.push(`${where}: roundsFormula must be 1dN`);
  return p;
}

function entryProblems(e) {
  const p = [];
  if (!isObj(e)) return ["entry must be an object"];
  noExtra(e, ["key", "name", "descriptionHash", "cost", "bright", "dim", "save", "traits", "degrees", "immunitySeconds", "reviewer", "fixture"], "entry", p);
  if (!/^blindheim-light\|[a-z0-9-]+$/.test(String(e.key))) p.push("key must be blindheim-light|<slug>");
  if (!isStr(e.name)) p.push("name required");
  if (!/^[0-9a-f]{14}$/.test(String(e.descriptionHash))) p.push("descriptionHash must be 14 hex digits");
  if (!(Number.isInteger(e.cost) && e.cost >= 1 && e.cost <= 3)) p.push("cost must be an integer 1-3");
  if (!(typeof e.bright === "number" && e.bright > 0)) p.push("bright must be a positive number of feet");
  if (!(typeof e.dim === "number" && typeof e.bright === "number" && e.dim >= e.bright)) p.push("dim must be a number of feet no smaller than bright");
  if (!isObj(e.save)) p.push("save must be an object");
  else {
    noExtra(e.save, ["type", "dc"], "save", p);
    if (e.save.type !== "fortitude") p.push("save: type must be fortitude");
    if (!(Number.isInteger(e.save.dc) && e.save.dc > 0)) p.push("save: dc must be a positive integer");
  }
  if (e.traits !== undefined && !(Array.isArray(e.traits) && e.traits.every(isStr))) p.push("traits must be a list of trait slugs");
  if (!isObj(e.degrees)) p.push("degrees must be an object with the four degrees");
  else {
    noExtra(e.degrees, DEGREES, "degrees", p);
    for (const d of DEGREES) {
      if (!(d in e.degrees)) p.push(`degrees: ${d} required`);
      else p.push(...degreeProblems(d, e.degrees[d]));
    }
  }
  if (!(Number.isInteger(e.immunitySeconds) && e.immunitySeconds > 0)) p.push("immunitySeconds must be a positive integer");
  if (!isStr(e.reviewer)) p.push("reviewer required");
  const f = e.fixture;
  if (!isObj(f) || f.name !== e.name || f.cost !== e.cost || f.descriptionHash !== e.descriptionHash) p.push("fixture must be { name, cost, descriptionHash } equal to the entry's own");
  return p;
}

/** Validates the shipped table: `{ entries, problems }`. A bad or duplicate entry is dropped with a problem; the rest still load.
 * Mirrors data/schema/npc-blindheim-light.schema.json. */
export function validateBlindheimTable(raw) {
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
export async function loadBlindheimTable() {
  if (TABLE_CACHE) return TABLE_CACHE;
  try {
    const res = await fetch(`modules/${MODULE_ID}/data/npc-blindheim-light.json`);
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const { entries, problems } = validateBlindheimTable(await res.json());
    for (const problem of problems) console.error(`${MODULE_ID} | #2271: skipping blindheim light table ${problem}`);
    TABLE_CACHE = entries;
    return entries;
  } catch (err) {
    console.error(`${MODULE_ID} | #2271: blindheim light table unavailable:`, err?.message ?? err);
    return [];
  }
}

/** The loaded table, or [] before `loadBlindheimTable` has resolved. */
export function getBlindheimTable() {
  return TABLE_CACHE ?? [];
}

/** Test seam: replaces (or clears, with null) the cached table. */
export function setBlindheimTable(entries) {
  TABLE_CACHE = entries;
}

/** The entry whose name and description hash both match `item`, or null. The action count is not in the hash: see `costMatches`. */
export function blindheimEntryFor(item, table = getBlindheimTable()) {
  if (!item || !Array.isArray(table) || !table.length) return null;
  const hash = descriptionHash(item?.system?.description?.value);
  return table.find((e) => e.name === item.name && e.descriptionHash === hash) ?? null;
}

/** The pack's facts the hash does not cover: a plain action of exactly the entry's cost. */
const costMatches = (item, entry) => item?.system?.actionType?.value === "action" && item?.system?.actions?.value === entry.cost;

const flagPath = (rest) => `flags.${MODULE_ID}.${FLAG}${rest ? `.${rest}` : ""}`;

/** The module's record on a token document: `{ on, restoreLight, immune }` (a live document's `getFlag`, or a plain `flags` object). */
export function lightFlagOf(tokenDoc) {
  let raw;
  try {
    raw = typeof tokenDoc?.getFlag === "function" ? tokenDoc.getFlag(MODULE_ID, FLAG) : undefined;
  } catch {
    raw = undefined;
  }
  raw ??= tokenDoc?.flags?.[MODULE_ID]?.[FLAG];
  const r = isObj(raw) ? raw : {};
  return { ...r, on: r.on === true, restoreLight: isObj(r.restoreLight) ? r.restoreLight : null, immune: isObj(r.immune) ? { ...r.immune } : {} };
}

/** The update that switches the light on: bright and dim written (nothing else of the token's light), the prior values kept on the flag.
 * Pure: `{ changes, restoreLight }`. */
export function lightOnChanges(token, entry) {
  const restoreLight = { dim: num(token?.light?.dim), bright: num(token?.light?.bright) };
  return {
    changes: { "light.bright": entry.bright, "light.dim": entry.dim, [flagPath("on")]: true, [flagPath("restoreLight")]: restoreLight },
    restoreLight,
  };
}

/** The update that dims it again: the saved bright and dim restored (a lost record restores a dark token), the record cleared. */
export function lightOffChanges(flag) {
  const r = flag?.restoreLight;
  return { "light.bright": num(r?.bright), "light.dim": num(r?.dim), [flagPath("on")]: false, [flagPath("-=restoreLight")]: null };
}

/** Whether `creatureKey` is inside its immunity window at world time `now`. */
export function isImmune(flag, creatureKey, now) {
  const until = Number(flag?.immune?.[creatureKey]);
  return Number.isFinite(until) && until > now;
}

const liveImmunity = (flag, now) => Object.fromEntries(Object.entries(flag?.immune ?? {}).filter(([, until]) => Number(until) > now));

/** The flag with `creatureKey` immune until `now + seconds` and every ended window dropped. */
export function recordImmunity(flag, creatureKey, now, seconds) {
  return { ...flag, immune: { ...liveImmunity(flag, now), [creatureKey]: now + seconds } };
}

/** The same as an update: the new window, and `-=` deletes for the ended ones (Foundry merges objects, so a key left out would stay). */
export function immunityChanges(flag, creatureKey, now, seconds) {
  const changes = { [flagPath(`immune.${creatureKey}`)]: now + seconds };
  for (const key of Object.keys(flag?.immune ?? {})) if (key !== creatureKey && !(Number(flag.immune[key]) > now)) changes[flagPath(`immune.-=${key}`)] = null;
  return changes;
}

const cap = (s) => `${s[0].toUpperCase()}${s.slice(1)}`;
const plural = (n, word) => `${n} ${word}${n === 1 ? "" : "s"}`;

/** What `degree` does: `{ slug, durationSeconds, rounds?, label }`, or null (a critical success, an unknown degree). `roll` is the 1dN result
 * of a `roundsFormula` degree (rolled once by the caller). */
export function degreeEffect(degree, roll, entry) {
  const spec = entry?.degrees?.[degree];
  if (!isObj(spec)) return null;
  const slug = spec.condition;
  if (spec.roundsFormula) {
    const rounds = Number(roll);
    return { slug, durationSeconds: rounds * SECONDS_PER_ROUND, rounds, label: `${cap(slug)} for ${plural(rounds, "round")} (${spec.roundsFormula})` };
  }
  if (spec.rounds) return { slug, durationSeconds: spec.rounds * SECONDS_PER_ROUND, rounds: spec.rounds, label: `${cap(slug)} for ${plural(spec.rounds, "round")}` };
  return { slug, durationSeconds: spec.seconds, label: `${cap(slug)} for ${spec.seconds === 3600 ? "1 hour" : `${spec.seconds} seconds`}` };
}

/** The npcSelf vocabulary entry: the first use only while the light is off, the second (the dim) only while it is on. */
export function blindheimEntries(combat, combatant, item, entry, actionsRemaining, core) {
  try {
    if (!costMatches(item, entry) || entry.cost > actionsRemaining || !combatant?.token) return [];
    const on = lightFlagOf(combatant.token).on;
    const summary = on
      ? `${item.name} (${entry.cost} action): dim the light (the token's earlier light returns)`
      : `${item.name} (${entry.cost} action): bright light ${entry.bright} ft (dim to ${entry.dim} ft); every creature within ${entry.bright} ft, allies too, makes a DC ${entry.save.dc} Fortitude save (Dazzled, or Blinded on a failure), once an hour each`;
    return [{
      itemId: item.id, slug: core.actionItemSlug(item), name: item.name, family: BLINDHEIM_FAMILY, cost: entry.cost, traits: core.featGatingTraits(item),
      hpFraction: null, tier: 2, effectSummary: null, durationLabel: null, frequencyLabel: null, targetId: null, affectedIds: [],
      effect: on ? "switchOff" : "switchOn", summary,
    }];
  } catch (err) {
    console.warn(`${MODULE_ID} | #2271: offering ${item?.name} failed:`, err?.message ?? err);
    return [];
  }
}

// ---- the creatures in the light ----

const keyOf = (creature) => String(creature?.token?.id ?? creature?.tokenId ?? creature?.id ?? "");
const nameOf = (c) => { const base = c?.name ?? c?.token?.name ?? c?.actor?.name ?? c?.id ?? "a creature"; const seg = c?.segmentTokenId != null ? segmentLabel(c).replace(/: $/, "") : ""; return seg ? `${base} (${seg})` : base; }; // #4431
const now = () => globalThis.game?.time?.worldTime ?? 0;
const DEGREE_WORDS = { criticalSuccess: "critical success", success: "success", failure: "failure", criticalFailure: "critical failure" };
/** A creature currently being rolled for `${blindheim token}:${creature token}`: a second move that arrives mid-roll does not roll again. */
const IN_FLIGHT = new Set();

const isCreatureToken = (t) => !!t?.actor && CREATURE_TYPES.has(t.actor.type);
const combatantOfToken = (combat, tokenDoc) => combatantForToken(combat, tokenDoc); // #3495
const pseudoCombatant = (tokenDoc) => ({ id: tokenDoc.id, tokenId: tokenDoc.id, name: tokenDoc.name ?? tokenDoc.actor?.name, actor: tokenDoc.actor, token: tokenDoc, isDefeated: false, combat: null });
/** #4431: the creature a token is: a pseudo-combatant outside the combat; a troop segment token is that SEGMENT (a view with its own token and actor), so each segment saves on its own. */
const asCombatant = (combat, tokenDoc) => {
  const c = combatantOfToken(combat, tokenDoc);
  if (!c) return pseudoCombatant(tokenDoc);
  return segmentViews(c).find((v) => v.segmentTokenId != null && v.segmentTokenId === tokenDoc.id) ?? c;
};

/** The creatures (combatants, or stand-ins for tokens outside the combat) whose token is within the bright light of `blindTok`. A defeated
 * combatant and the blindheim itself are not. */
function creaturesInLight(combat, scene, blindTok, entry, core) {
  const gridSize = scene?.grid?.size ?? 100;
  const gridFeet = scene?.grid?.distance ?? 5;
  return Array.from(scene?.tokens ?? [])
    .filter((t) => t.id !== blindTok.id && isCreatureToken(t))
    .map((t) => asCombatant(combat, t))
    .filter((c) => !c.isDefeated && inEmanationReach((a, b) => core.pf2eDistanceFeet(a, b, gridSize, gridFeet), positionOf(blindTok), { token: positionOf(c.token), segmentTokenId: c.segmentTokenId }, entry.bright, gridSize)); // #4431: a troop segment must be fully within the light // #3859: where each WILL be (the document keeps the old square until the animation lands)
}

/** One creature: the save, its immunity window, its degree. Returns `{ line, gmNote }` or null (immune, already being rolled, no save to roll). */
async function resolveCreature({ combat, blind, blindTok, item, entry, creature, core }) {
  const key = keyOf(creature);
  const guard = `${blindTok.id}:${key}`;
  if (!key || IN_FLIGHT.has(guard) || isImmune(lightFlagOf(blindTok), key, now())) return null;
  IN_FLIGHT.add(guard);
  try {
    const rolled = await core.rollSaveDetailed(blind, creature, item, { save: entry.save.type, dc: entry.save.dc, traits: entry.traits ?? [], rollOptions: [], area: false });
    const outcome = rolled?.outcome ?? null;
    if (!outcome) return null;
    // whatever the degree, the creature is then immune for the window
    const at = now();
    await blindTok.update(immunityChanges(lightFlagOf(blindTok), key, at, entry.immunitySeconds));
    const head = `${nameOf(creature)}: Fortitude DC ${entry.save.dc}, ${DEGREE_WORDS[outcome] ?? outcome}`;
    const spec = entry.degrees?.[outcome];
    let total = null;
    if (spec?.roundsFormula) total = (await new Roll(spec.roundsFormula).evaluate()).total; // rolled once, shown on the card
    const effect = degreeEffect(outcome, total, entry);
    if (!effect) return { line: `${head}: unaffected` };
    const condition = { slug: effect.slug, value: null, durationSeconds: effect.durationSeconds, sourceFamily: BLINDHEIM_FAMILY };
    return { ...(await applyEffect({ combat, blind, item, creature, condition, effect, entry, core })), head };
  } finally {
    IN_FLIGHT.delete(guard);
  }
}

/** Applies the degree's condition: through the combat's own degree applier (which tracks the expiry) when the creature is a combatant of the
 * combat; otherwise (no combat, or a creature outside it) the condition alone, with a GM note that its duration is not tracked. */
async function applyEffect({ combat, blind, item, creature, condition, effect, entry, core }) {
  const tracked = combat && combatantOfToken(combat, creature.token)?.id === creature.id; // #4431: a troop segment view is the combatant's segment
  let status;
  let gmNote = null;
  try {
    if (tracked) {
      status = await core.applyDegree(combat, blind, item, creature, { conditions: [condition] }, { dc: entry.save.dc });
    } else {
      const result = await core.applyConditionWithReactions(combat ?? null, creature, condition, { source: blind });
      status = result === "negated" ? `${effect.slug} (negated)` : result ? effect.slug : `${effect.slug} (already at least that)`;
      // #2727: with no combat holding the creature the world-clock store ends it; the by-hand note stays for a duration it cannot express
      const ends = result === true ? (hasConditionExpiry(creature.actor, effect.slug) ? " -- ends on its own when the world clock reaches it" : ` -- no combat tracks the duration; remove ${cap(effect.slug)} by hand when it ends`) : "";
      gmNote = `${nameOf(creature)}: ${effect.label}${ends}.`;
    }
  } catch (err) {
    console.error(`${MODULE_ID} | #2271: applying ${effect.slug} to ${nameOf(creature)} failed:`, err?.message ?? err);
    status = `${effect.slug} FAILED -- apply by hand`;
  }
  const note = /negated/.test(status) ? "negated" : /already/.test(status) ? "already that bad" : /FAILED/.test(status) ? "FAILED, apply by hand" : null;
  if (/FAILED/.test(status)) gmNote = `${nameOf(creature)}: ${effect.label} could not be applied; apply it by hand.`;
  return { line: `: ${note ? `${effect.label} (${note})` : effect.label}`, gmNote };
}

async function sweep(args) {
  const lines = [];
  const notes = [];
  for (const creature of args.creatures) {
    try {
      const r = await resolveCreature({ ...args, creature });
      if (!r) continue;
      lines.push(r.head ? `${r.head}${r.line}` : r.line);
      if (r.gmNote) notes.push(r.gmNote);
    } catch (err) {
      console.error(`${MODULE_ID} | #2271: ${nameOf(creature)}'s Spotlight save failed:`, err?.message ?? err);
    }
  }
  return { lines, notes };
}

async function whisperNotes(notes, core) {
  if (!notes.length) return;
  try {
    await core.whisperGm?.(`<p><strong>Spotlight</strong></p><ul>${notes.map((n) => `<li>${n}</li>`).join("")}</ul>`);
  } catch (err) {
    console.warn(`${MODULE_ID} | #2271: whispering the GM failed:`, err?.message ?? err);
  }
}

/**
 * Runs the reviewed use: everything is re-read now and a candidate whose state no longer holds (the light came on or went out since the offer)
 * returns `{ performed: false }` with nothing spent. First use: the light on, the prior light saved, every creature in the bright light rolls
 * once. Second use: the prior light restored, no save.
 */
export async function executeBlindheimLight(combat, combatant, item, candidate, core) {
  const noop = { performed: false };
  const entry = blindheimEntryFor(item);
  const token = combatant?.token;
  if (!entry || !costMatches(item, entry) || typeof token?.update !== "function") return noop;
  const flag = lightFlagOf(token);
  if (candidate?.effect && candidate.effect !== (flag.on ? "switchOff" : "switchOn")) return noop;
  if (flag.on) {
    await token.update(lightOffChanges(flag));
    await core.postUsage(item);
    const back = flag.restoreLight;
    return { performed: true, attacks: 0, tone: "success", text: `${item.name}: the light is dimmed${back && (back.bright || back.dim) ? ` (back to bright ${back.bright} ft, dim ${back.dim} ft)` : ""}` };
  }
  await token.update(lightOnChanges(token, entry).changes);
  await core.postUsage(item);
  const scene = combat?.scene ?? token.parent;
  const { lines, notes } = await sweep({ combat, blind: combatant, blindTok: token, item, entry, core, creatures: creaturesInLight(combat, scene, token, entry, core) });
  await whisperNotes(notes, core);
  const head = `${item.name}: the light is on (bright ${entry.bright} ft, dim to ${entry.dim} ft)`;
  return { performed: true, attacks: 0, tone: "success", text: lines.length ? `${head}. ${lines.join("; ")}` : head };
}

// ---- a creature (or the blindheim) moving while the light is on ----

const positionChanged = (changes) => changes?.x !== undefined || changes?.y !== undefined || changes?.elevation !== undefined;
const isActiveGm = () => !!globalThis.game?.users?.activeGM?.isSelf;
const activeCombatFor = (scene) => Array.from(globalThis.game?.combats?.contents ?? globalThis.game?.combats ?? []).find((c) => c?.scene?.id === scene?.id && c.started !== false) ?? null;
const spotlightOf = (actor, core) => {
  for (const item of core.actionItems(actor)) {
    const entry = blindheimEntryFor(item);
    if (entry && costMatches(item, entry)) return { item, entry };
  }
  return null;
};

/**
 * The `updateToken` entry check. After a token's position or elevation changed, and only on the active GM's client: for each blindheim token on the
 * scene whose light is switched on, a moving creature now within its bright light rolls (once an hour, tracked per creature on the blindheim's
 * token), and a moving blindheim sweeps the creatures now in its light. Never throws.
 */
export async function checkLightEntry(tokenDoc, changes, core) {
  try {
    if (!positionChanged(changes) || !isActiveGm()) return;
    const scene = tokenDoc?.parent;
    const lit = Array.from(scene?.tokens ?? []).filter((t) => lightFlagOf(t).on);
    if (!lit.length) return;
    noteArrival(tokenDoc, changes); // #3859: first, so every distance below reads the destination (after the light-off exit: nothing to judge, nothing left pending)
    await loadBlindheimTable();
    const combat = activeCombatFor(scene);
    const gridSize = scene.grid?.size ?? 100;
    const gridFeet = scene.grid?.distance ?? 5;
    for (const blindTok of lit) {
      const found = blindTok.actor ? spotlightOf(blindTok.actor, core) : null;
      if (!found) continue;
      const blind = asCombatant(combat, blindTok);
      let creatures;
      if (blindTok.id === tokenDoc.id) creatures = creaturesInLight(combat, scene, blindTok, found.entry, core);
      else {
        if (!isCreatureToken(tokenDoc)) continue;
        const mover = asCombatant(combat, tokenDoc);
        if (mover.isDefeated || !inEmanationReach((a, b) => core.pf2eDistanceFeet(a, b, gridSize, gridFeet), positionOf(blindTok), { token: positionOf(tokenDoc), segmentTokenId: mover.segmentTokenId }, found.entry.bright, gridSize)) continue;
        creatures = [mover];
      }
      const { lines, notes } = await sweep({ combat, blind, blindTok, item: found.item, entry: found.entry, core, creatures });
      await whisperNotes(notes, core);
      if (lines.length) await core.whisperGm?.(`<p><strong>${found.item.name}</strong>: ${lines.join("; ")}</p>`);
    }
  } catch (err) {
    console.error(`${MODULE_ID} | #2271: the Spotlight entry check failed:`, err?.message ?? err);
  }
}

/** Registers the entry check on `updateToken` (the one line module.mjs adds). */
export function registerBlindheimLightHook(hooks, core) {
  hooks.on("updateToken", function blindheimLightEntry(tokenDoc, changes) {
    return checkLightEntry(tokenDoc, changes, core);
  });
}
