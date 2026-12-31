import { withProxyCaster, proxyNumbers } from "./hazard-cast.mjs";
import { castSpellDegreeRow, lookupSpellDegreeRow, getSpellDegreeTable } from "./spell-degree-cast.mjs"; // #3685

// #3449 capability F: a hazard routine's `castSpell` step (the Wheel of Misery), the sibling of hazard-routine-move.mjs: validation, the runner, the
// nearest-creature read and the d6 roller live here so hazard-turn.mjs only dispatches. A step is
// `{ action: "castSpell", table: "d6", faces: [{ face, name, spellUuid, kind: "area" | "line" | "gmCard", save?, areaFeet?, lengthFeet? }] x 6,
//    rank, dc, attack, rangeFeet, tradition }`. The module rolls the 1d6 (shown on the card with the segment), then casts that face's spell at the
// nearest creature through the proxy caster of hazard-cast.mjs (an unpersisted npc, always discarded). Never imports dungeon-combat.mjs (#2388): the
// spell resolvers arrive as `deps.castCore` (hazard-turn-runtime.mjs setHazardCastCore, wired from module.mjs).
// #3685: a face of kind `degreeSpell` is a spell whose effect is a condition with per-degree durations (Sleep, Paralyze, Blindness, Enfeeble): the
// exported area resolvers roll the save and apply only damage, so it is cast by spell-degree-cast.mjs from its reviewed row of data/spell-degree-rows.json
// (`deps.spellDegreeCore`, `deps.spellDegreeTable`). A face whose row is missing, or whose spell text changed since the row was reviewed, is a GM card with
// the reason. A face of kind `gmCard` shows the roll and the segment and leaves the GM the cast.
const MODULE_ID = "pf2e-dungeon-crawl";
/** The ticket that built the condition-spell faces (per-degree durations, an area Sleep); named on a GM card for a spell with no reviewed row. */
export const GM_SPELL_TICKET = 3685;

export const CAST_KINDS = Object.freeze(["area", "line", "degreeSpell", "gmCard"]);
/** #3685: the combat-core members a degreeSpell face needs (dungeon-combat.mjs SPELL_DEGREE_CORE). */
const DEGREE_CORE_MEMBERS = Object.freeze(["castSpellEntry", "rollSaveWithReactions", "applyDegree", "getImmunityUntil"]);
const degreeCoreWired = (core) => DEGREE_CORE_MEMBERS.every((k) => typeof core?.[k] === "function");
const SAVES = new Set(["fortitude", "reflex", "will"]);
const SPELL_UUID_RE = /^Compendium\.pf2e\.spells-srd\.Item\.[A-Za-z0-9]{16}$/;
const EPS = 1e-6;
const posInt = (n) => Number.isInteger(n) && n > 0;
const isObj = (v) => v !== null && typeof v === "object" && !Array.isArray(v);
const nonEmpty = (s) => typeof s === "string" && s.trim().length > 0;
const esc = (v) => globalThis.foundry?.utils?.escapeHTML?.(String(v)) ?? String(v).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

/** The problems with a castSpell step (empty when valid). */
export function validateCastStep(step) {
  if (!isObj(step)) return ["step must be an object"];
  const p = [];
  if (step.table !== "d6") p.push('table must be "d6"');
  for (const k of ["rank", "dc", "attack", "rangeFeet"]) if (!posInt(step[k])) p.push(`${k} must be a positive whole number`);
  if (!nonEmpty(step.tradition)) p.push("tradition required");
  if (!Array.isArray(step.faces)) return [...p, "faces must be an array of six faces numbered 1-6"];
  const faces = step.faces;
  const nums = faces.map((f) => (isObj(f) ? f.face : null));
  if (faces.length !== 6 || new Set(nums).size !== 6 || !nums.every((n) => Number.isInteger(n) && n >= 1 && n <= 6)) p.push("faces must be six distinct faces numbered 1-6");
  faces.forEach((f, i) => {
    const w = `faces[${i}]`;
    if (!isObj(f)) return p.push(`${w} must be an object`);
    if (!nonEmpty(f.name)) p.push(`${w}.name required`);
    if (!SPELL_UUID_RE.test(String(f.spellUuid))) p.push(`${w}.spellUuid must be a Compendium.pf2e.spells-srd spell link by id`);
    if (!CAST_KINDS.includes(f.kind)) p.push(`${w}.kind must be ${CAST_KINDS.join(" | ")}`);
    if ((f.kind === "area" || f.kind === "line" || f.kind === "degreeSpell") && !SAVES.has(f.save)) p.push(`${w}.save must be fortitude | reflex | will`);
    if (f.kind === "area" && !posInt(f.areaFeet)) p.push(`${w}.areaFeet must be a positive whole number`);
    if (f.kind === "degreeSpell" && f.areaFeet !== undefined && !posInt(f.areaFeet)) p.push(`${w}.areaFeet must be a positive whole number`); // #3685: optional; the row's own area decides, a mismatch refuses the face
    if (f.kind === "line" && !posInt(f.lengthFeet)) p.push(`${w}.lengthFeet must be a positive whole number`);
  });
  return p;
}

/** Whether `row` has a castSpell step the deps cannot run yet (no d6 roller, no cast core, no area resolver for a face that needs one, or no spell-degree core for a degreeSpell face): the row then stays a GM card with no roll. */
export function castStepsUnwired(row, deps = {}) {
  return row.steps.some((s) => s.action === "castSpell"
    && (typeof deps.rollD6 !== "function"
      || (s.faces.some((f) => f.kind === "area" || f.kind === "line") && typeof deps.castCore?.castAreaSpellAndApplySaves !== "function")
      || (s.faces.some((f) => f.kind === "degreeSpell") && !degreeCoreWired(deps.spellDegreeCore)))); // #3685
}

const readable = (t) => !!t && [t.x, t.y].every(Number.isFinite) && [t.width, t.height].every((n) => Number.isFinite(n) && n > 0);

/** The gap in squares between two token footprints (x/y pixels, width/height squares): the larger axis gap plus half the smaller (PF2e's 1-2-1 diagonals). */
export function footprintGap(a, b, grid = 100) {
  const gap = (p, ps, q, qs) => Math.max(0, Math.max(p - (q + Math.max(qs, 1)), q - (p + Math.max(ps, 1)))); // #4545: a Tiny token still fills its square
  const gx = gap(a.x / grid, a.width ?? 1, b.x / grid, b.width ?? 1);
  const gy = gap(a.y / grid, a.height ?? 1, b.y / grid, b.height ?? 1);
  return Math.max(gx, gy) + Math.floor(Math.min(gx, gy) / 2 + EPS);
}

/** The nearest of `creatures` (live non-hazard, non-defeated combatants) to the hazard `token` by footprint gap, ties keeping list order; null with none. */
export function nearestCreature(creatures, token, grid = 100) {
  if (!readable(token)) return null;
  let best = null;
  for (const c of Array.from(creatures ?? [])) {
    if (!c || c.isDefeated || !readable(c.token)) continue;
    const gap = footprintGap(token, c.token, grid);
    if (!best || gap < best.gap) best = { c, gap };
  }
  return best?.c ?? null;
}

const centre = (t, grid) => ({ x: t.x + ((t.width ?? 1) * grid) / 2, y: t.y + ((t.height ?? 1) * grid) / 2 });

/** The creatures a line of `lengthFeet` (5 feet wide) from the hazard's centre through `nearest`'s centre touches. */
function lineTargets(creatures, hazardToken, nearest, grid, feetPerSquare, lengthFeet) {
  const from = centre(hazardToken, grid);
  const to = centre(nearest.token, grid);
  const dx = to.x - from.x;
  const dy = to.y - from.y;
  const len = Math.hypot(dx, dy);
  if (!(len > 0)) return [nearest];
  const total = (lengthFeet / feetPerSquare) * grid;
  const half = grid / 2 - 0.5;
  const step = grid / 16;
  const pts = [];
  for (let d = 0; d <= total + EPS; d += step) pts.push({ x: from.x + (dx / len) * d, y: from.y + (dy / len) * d });
  return Array.from(creatures).filter((c) => {
    if (!c || c.isDefeated || !readable(c.token)) return false;
    const x0 = c.token.x, y0 = c.token.y, x1 = x0 + (c.token.width ?? 1) * grid, y1 = y0 + (c.token.height ?? 1) * grid;
    return pts.some((p) => Math.hypot(Math.max(x0 - p.x, 0, p.x - x1), Math.max(y0 - p.y, 0, p.y - y1)) < half);
  });
}

/** The creatures of a burst of `areaFeet` centred on `nearest` (a 5-foot burst reaches the creatures beside it). */
function burstTargets(creatures, nearest, grid, feetPerSquare, areaFeet) {
  const reach = Math.max(0, areaFeet / feetPerSquare - 1);
  return Array.from(creatures).filter((c) => c && !c.isDefeated && readable(c.token) && (c === nearest || footprintGap(nearest.token, c.token, grid) <= reach + EPS));
}

/** A view of the hazard's combatant that answers `actor` with the proxy caster and everything else (token, combat, id, flags) from the real combatant, the way troop-segments.mjs' segment views do. */
function casterView(combatant, actor) {
  return new Proxy(combatant, {
    get(target, key) {
      if (key === "actor") return actor;
      const v = Reflect.get(target, key, target);
      return typeof v === "function" ? v.bind(target) : v;
    },
  });
}

/**
 * Runs one castSpell step: finds the nearest creature (none, or beyond `rangeFeet`: null, no roll), rolls the d6 and posts the roll with its segment, then
 * casts the face's spell at it through the proxy caster. `deps = { creatures, castCore, rollD6, post, proxyDeps? }`. Resolves to 1 when the cast ran and
 * to null (the routine stays a GM card, nothing applied; `deps.report(reason)` is called with the plain-words cause, #3705) when the face is a GM-cast spell, the roll is bad, the proxy cannot be built or does not read DC
 * and attack exactly, or the resolver refuses or throws. The proxy is always discarded. Never throws.
 */
export async function runCastStep(combat, combatant, step, deps = {}) {
  const name = combatant.name ?? combatant.actor?.name ?? "Hazard";
  const fail = (reason) => { try { deps.report?.(reason); } catch { /* the reason is a courtesy */ } return null; }; // #3705: a plain-words reason for the GM card
  try {
    const grid = combat?.scene?.grid?.size ?? 100;
    const feetPerSquare = combat?.scene?.grid?.distance ?? 5;
    const creatures = Array.from(deps.creatures ?? []);
    const nearest = nearestCreature(creatures, combatant.token, grid);
    if (!nearest || footprintGap(combatant.token, nearest.token, grid) * feetPerSquare > step.rangeFeet) return fail(`no creature within ${step.rangeFeet} feet`);
    const roll = await deps.rollD6();
    const face = Number.isInteger(roll) ? step.faces.find((f) => f.face === roll) : null;
    if (!face) return fail("the d6 roll was unusable");
    await deps.post?.(`<p>The <strong>${esc(name)}</strong> spins and stops on segment <strong>${roll}</strong> (1d6): ${esc(face.name)}.</p>`);
    const gmCast = () => deps.post?.(`<p>The module does not resolve ${esc(face.name)} for a hazard: GM applies the spell: cast it at ${esc(nearest.name ?? nearest.actor?.name ?? "the nearest creature")} (rank ${step.rank}, DC ${step.dc}, spell attack +${step.attack}, arcane)${GM_SPELL_TICKET ? ` (a condition spell with its per-degree durations needs a reviewed row in data/spell-degree-rows.json: #${GM_SPELL_TICKET})` : ""}.</p>`);
    if (face.kind === "degreeSpell") { // #3685
      if (!degreeCoreWired(deps.spellDegreeCore)) { await gmCast(); return fail("the spell resolver is not wired"); }
      let why = null; // why the cast did not start inside the proxy, when it did not
      const done = await withProxyCaster(
        { name, dc: step.dc, attack: step.attack, tradition: step.tradition, spellUuid: face.spellUuid, rank: step.rank },
        async (proxy) => {
          const numbers = proxyNumbers(proxy);
          if (numbers.dc !== step.dc || numbers.attack !== step.attack) { why = `the proxy did not read DC ${step.dc} and attack +${step.attack}`; return null; }
          const entry = proxy.actor?.spellcasting?.contents?.find((e) => e.id === proxy.entryId);
          const spell = entry?.spells?.contents?.find((sp) => sp.id === proxy.spellId);
          const found = lookupSpellDegreeRow(deps.spellDegreeTable ?? getSpellDegreeTable(), spell);
          if (!found.row) { why = found.reason; return null; }
          const row = found.row;
          if (row.save !== face.save) { why = `${face.name}'s save in the routine (${face.save}) is not its reviewed row's (${row.save})`; return null; }
          if (face.areaFeet !== undefined && !(row.area.kind === "burst" && row.area.feet === face.areaFeet)) { why = `${face.name}'s area in the routine is not its reviewed row's`; return null; }
          const hit = row.area.kind === "burst" ? burstTargets(creatures, nearest, grid, feetPerSquare, row.area.feet) : [nearest];
          return castSpellDegreeRow(deps.spellDegreeCore, casterView(combatant, proxy.actor), hit, { entryId: proxy.entryId, spellId: proxy.spellId }, row, { hazard: combatant, post: deps.post, whisper: deps.whisper });
        },
        deps.proxyDeps,
      );
      if (done) return 1;
      await gmCast();
      return fail(why ?? "the proxy caster could not be built or its spell was not found");
    }
    if (face.kind === "gmCard" || typeof deps.castCore?.castAreaSpellAndApplySaves !== "function") {
      await gmCast();
      return fail(face.kind === "gmCard" ? "that face is a GM-cast spell" : "the spell resolver is not wired");
    }
    const targets = face.kind === "line"
      ? lineTargets(creatures, combatant.token, nearest, grid, feetPerSquare, face.lengthFeet)
      : burstTargets(creatures, nearest, grid, feetPerSquare, face.areaFeet);
    let inner = null; // why the cast stopped inside the proxy, when it did
    const out = await withProxyCaster(
      { name, dc: step.dc, attack: step.attack, tradition: step.tradition, spellUuid: face.spellUuid, rank: step.rank },
      async (proxy) => {
        const numbers = proxyNumbers(proxy);
        if (numbers.dc !== step.dc || numbers.attack !== step.attack) { inner = `the proxy did not read DC ${step.dc} and attack +${step.attack}`; return null; } // the live proof's pin: a proxy that does not read DC and attack exactly casts nothing
        const outcomes = await deps.castCore.castAreaSpellAndApplySaves(casterView(combatant, proxy.actor), targets, proxy.spellId, proxy.entryId, face.save, { centerType: "combatant", centerId: nearest.id });
        if (!Array.isArray(outcomes)) { inner = "the spell resolver found no caster entry or spell"; return null; }
        return outcomes;
      },
      deps.proxyDeps,
    );
    return out ? 1 : fail(inner ?? "the proxy caster could not be built");
  } catch (err) {
    console.warn(`${MODULE_ID} | #3449: ${name}'s castSpell step failed:`, err?.message ?? err);
    return fail(`the cast threw: ${err?.message ?? err}`);
  }
}

/** The default d6 roller: a 1d6 posted to chat (the pack text's "Roll 1d6"), resolved to its total. */
export async function rollD6Roll() {
  const roll = new globalThis.Roll("1d6");
  await roll.evaluate();
  try {
    await roll.toMessage({ flavor: "Wheel Spin segment (1d6)" });
  } catch (err) {
    console.warn(`${MODULE_ID} | #3449: posting the segment roll failed:`, err?.message ?? err);
  }
  return roll.total;
}
