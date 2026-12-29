/**
 * #4190: the GM-only geometry note of an area (an emanation or a burst) that a troop is on either side of. #2530 made areas measure from every troop
 * segment, but the output only said "segment i of n" on a caught line. `describeAreaGeometry` lists each combatant a troop touches with the nearest
 * measuring pair, the distance, the reach, the rule that applied (a segment against an emanation must be fully within, any part otherwise) and a verdict
 * (caught, out of range by N ft, blocked line, half inside / segment rule). Read-only and pure: the caller injects the measurement helpers
 * (`measure(source, token, gridSize, { far })` in squares, `measuresOf(caught)`, `los(combat, from, to)`), so this leaf imports no combat module (#2388) and
 * only reads `troop-segments.mjs`. It never throws (`geometryLines` returns [] on any failure); non-troop areas produce no line.
 */
import { isTroop, segmentViews, troopTokens } from "./troop-segments.mjs";

export const MAX_ROWS = 12;

/** "B7" for a grid cell: the column as letters (A..Z, AA..), the row counted from 1. */
export function cellLabel({ gx, gy }) {
  let n = Math.max(0, Math.round(gx));
  let letters = "";
  do {
    letters = String.fromCharCode(65 + (n % 26)) + letters;
    n = Math.floor(n / 26) - 1;
  } while (n >= 0);
  return `${letters}${Math.round(gy) + 1}`;
}

const RULE_TEXT = { "fully-within": "whole segment in the area", "any-part": "any part in the area" };
const segmentName = (index, total) => `segment ${index + 1} of ${total}`;

/** The measuring sides of the area: a troop user's segment tokens, or the burst's centre point. */
function sourcesOf(area) {
  if (area.centre) return [{ token: area.centre, label: `cell ${area.cellText}` }]; // a point area measures from its centre, whoever cast it
  const tokens = troopTokens(area.user);
  const troop = tokens.length > 1;
  return tokens.map((token, i) => ({ token, label: troop ? `nearest ${segmentName(i, tokens.length)} of ${area.user.name}` : area.user.name, troop }));
}

/** The best (smallest effective distance) { source, view, near, far, squares, rule } between the sources and one combatant's views, among the views `only` holds when given. */
function nearestPair(sources, views, gridSize, deps, area) {
  let best = null;
  for (const view of views) {
    if (!view.token) continue;
    const isSegment = view.segmentTokenId != null;
    const rule = area.kind === "emanation" && isSegment ? "fully-within" : "any-part";
    for (const source of sources) {
      const near = deps.measure(source.token, view.token, gridSize, { far: false });
      const far = deps.measure(source.token, view.token, gridSize, { far: true });
      const squares = rule === "fully-within" ? far : near;
      if (!best || squares < best.squares) best = { source, view, near, far, squares, rule, isSegment };
    }
  }
  return best;
}

/**
 * The note lines for `area` = `{ kind: "emanation" | "burst", feet, name, user?, centre?, placedBy?: "ai" | "caster", exclude?: string[] }` and the
 * `caught` views the finder returned (with their recorded measurements). [] when neither the user nor a touched target is a troop.
 */
export function describeAreaGeometry(combat, area, caught, deps) {
  const gridSize = combat?.scene?.grid?.size ?? 100;
  const gridDistanceFt = combat?.scene?.grid?.distance ?? 5;
  const measures = deps.measuresOf(caught);
  const caughtIds = new Map();
  for (const v of caught ?? []) caughtIds.set(v.id, [...(caughtIds.get(v.id) ?? []), v]);
  const withText = { ...area, cellText: area.centre ? cellLabel({ gx: Math.round(area.centre.x / gridSize), gy: Math.round(area.centre.y / gridSize) }) : "" };
  const sources = sourcesOf(withText);
  const userIsTroop = !!area.user && isTroop(area.user.actor) && troopTokens(area.user).length > 1;
  const skip = new Set([...(area.exclude ?? []), ...(area.user ? [area.user.id] : [])]);
  const rows = [];
  for (const c of Array.from(combat?.combatants ?? [])) {
    if (!c?.token || c.isDefeated || skip.has(c.id)) continue;
    const views = segmentViews(c);
    const targetIsTroop = views.some((v) => v.segmentTokenId != null);
    if (!userIsTroop && !targetIsTroop) continue;
    const hits = caughtIds.get(c.id) ?? [];
    const pair = nearestPair(sources, hits.length ? hits : views, gridSize, deps, area);
    if (!pair) continue;
    const recorded = hits.length ? hits.map((v) => measures.get(v)).filter(Boolean).sort((a, b) => a.feet - b.feet)[0] : null;
    const reachFeet = area.feet;
    const feet = recorded ? recorded.feet : pair.squares * gridDistanceFt;
    const rule = recorded ? recorded.rule : pair.rule;
    // #2530: a segment against an emanation must be fully within, so one whose near edge reaches but whose far edge does not is "half inside".
    const nearFeet = pair.near * gridDistanceFt;
    const reaches = rule === "fully-within" ? nearFeet <= reachFeet : feet <= reachFeet;
    let verdict;
    if (hits.length) verdict = "caught";
    else if (!reaches) verdict = `out of range by ${feet - reachFeet} ft`;
    else if (!deps.los(combat, pair.source.token, pair.view.token)) verdict = "blocked line";
    else if (rule === "fully-within") verdict = "half inside, segment rule";
    else verdict = "not caught";
    const from = recorded && sources.length > 1 ? `nearest ${recorded.fromLabel}` : pair.source.label;
    const targetText = pair.isSegment ? recorded?.toLabel ?? segmentLabelOf(c, pair.view) : "";
    const who = c.name ?? c.id;
    const measuring = !userIsTroop && area.kind === "emanation" ? "" : `${from}`;
    const head = targetText && measuring ? `${who}: ${measuring} to ${targetText}` : targetText ? `${who}: ${targetText}` : measuring ? `${who}: ${measuring}` : who;
    rows.push(`${head} at ${feet} ft (${RULE_TEXT[rule]}, reach ${reachFeet} ft): ${verdict}.`);
  }
  if (!rows.length) return [];
  const placed = area.placedBy === "caster" ? ", placed on the caster's token" : area.placedBy === "ai" ? ", placed by the AI" : "";
  const heading = area.centre
    ? `${area.name}: centre ${withText.cellText}, ${area.feet} ft ${area.kind}${placed}.`
    : `${area.name}: ${area.feet} ft emanation from ${area.user?.name ?? "the caster"}.`;
  const shown = rows.slice(0, MAX_ROWS);
  if (rows.length > MAX_ROWS) shown.push(`+${rows.length - MAX_ROWS} more`);
  return [heading, ...shown];
}

function segmentLabelOf(combatant, view) {
  const tokens = troopTokens(combatant);
  const i = tokens.findIndex((t) => t.id === view.segmentTokenId);
  return i < 0 ? "" : segmentName(i, tokens.length);
}

const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;

/**
 * #4242: the compact, serialisable form of one placement (computeAreaPlacements' `{ centerType, centerId, affected, affectedAllies, measure? }`) a chooser
 * keeps on the candidate it picks: the foes and allies it catches, its centre cell, and (unless `brief`) the measurement rows. null for no placement;
 * `centre` is null when the placement carries no `measure` (a mocked or unreadable one), which makes `describePlacement` render nothing.
 */
export function summarisePlacement(p, { brief = false } = {}) {
  if (!p || typeof p !== "object") return null;
  const m = p.measure;
  const centre = m?.centre && Number.isFinite(m.centre.gx) ? { gx: m.centre.gx, gy: m.centre.gy } : null;
  return {
    centerType: p.centerType ?? null, foes: p.affected?.length ?? 0, allies: p.affectedAllies?.length ?? 0, centre,
    ...(brief || !centre ? {} : { radiusFeet: m.radiusFeet, test: m.test ?? "centre", rows: Array.isArray(m.rows) ? m.rows : [] }),
  };
}

/**
 * #4242: the lines that explain one chosen area centre (the AI log, GM-only): the centre cell, the radius, how many foes and allies it caught, how many
 * the other candidate centres would have (`others`, summarised, at most 3), the rule the chooser maximises (`why`: say plainly when it is not a rule of
 * its own), then a row per token the placer measured. "Centre in template" is exactly what the placer tests (the token CENTRE, or any segment centre of a
 * troop), and the word "segment" appears only on a troop's segment token. [] without a measured chosen placement.
 *
 * Which score each chooser maximises (read in agent-candidates.mjs, #4242 Task 2): area spells (castArea, the tier and auto-hit tier spells) take the most foes,
 * then the fewest allies (bestAreaPlacement); a breath weapon takes the most foes and does not count allies; an NPC area ability and a basic burst take the most
 * foes among the centres that catch none of its allies. The model never picks a centre: it picks among the candidates (one per spell/ability), so the line
 * states the rule of the code that built the candidate.
 */
export function describePlacement(chosen, others, { label, why } = {}) {
  if (!chosen?.centre || !Array.isArray(chosen.rows)) return [];
  const shape = chosen.centerType === "self" ? "emanation" : "burst";
  const cell = (c) => cellLabel(c);
  const list = (others ?? []).filter((o) => o?.centre).slice(0, 3);
  const otherText = list.length
    ? ` Other centres: ${list.map((o) => `${cell(o.centre)} would catch ${plural(o.foes, "foe", "foes")} and ${plural(o.allies, "ally", "allies")}`).join("; ")}.`
    : "";
  const whyText = why ? ` Chosen for: ${why}.` : "";
  const head = `${label ?? "Area"}: centre ${cell(chosen.centre)}, ${chosen.radiusFeet} ft ${shape}; caught ${plural(chosen.foes, "foe", "foes")}, ${plural(chosen.allies, "ally", "allies")}.${otherText}${whyText}`;
  const rows = chosen.rows.map((r) => `${r.name}${r.segment ? ` segment ${r.segment.index} of ${r.segment.count}` : ""}: ${r.centreFeet} ft from the centre (${chosen.test ?? "centre"} ${r.inTemplate ? "in" : "not in"} template).`);
  const shown = rows.slice(0, MAX_ROWS);
  if (rows.length > MAX_ROWS) shown.push(`+${rows.length - MAX_ROWS} more`);
  return [head, ...shown];
}

/** `describeAreaGeometry` that never throws: any failure (an unreadable token, a throwing helper) is no line, so the area effect itself is unaffected. */
export function geometryLines(combat, area, caught, deps) {
  try {
    if (!combat || !area || !deps) return [];
    if (area.kind === "placement") return describePlacement(area.placement, area.others, area); // #4242: the chosen centre of a template-placed area
    return describeAreaGeometry(combat, area, caught ?? [], deps);
  } catch (err) {
    console.warn(`pf2e-dungeon-crawl | #4190: the area geometry note failed:`, err?.message ?? err);
    return [];
  }
}
