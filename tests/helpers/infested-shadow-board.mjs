// #3743: the hand-built Infested Shadow board (shared by the pair and trace tests). Real Otari pack items; live shapes.
import { readFileSync } from "node:fs";
import { vi } from "vitest";
import { validateShadowTable } from "../../scripts/infested-shadow.mjs";
import { descriptionHash } from "../../scripts/npc-prose-table.mjs";
import { checkPf2eDataDir } from "../../tools/lib/pf2e-data-dir.mjs";

const check = checkPf2eDataDir();
if (!check.ok) throw new Error(check.reason);
const OTARI = JSON.parse(readFileSync(`${check.packsDir}/abomination-vaults-bestiary/book-1-ruins-of-gauntlight/otari-ilvashti.json`, "utf8"));
export const TABLE = validateShadowTable(JSON.parse(readFileSync(new URL("../../data/npc-infested-shadow.json", import.meta.url), "utf8"))).entries;
const G = 100;
const MODULE_ID = "pf2e-dungeon-crawl";
const realItem = (name) => ({ ...structuredClone(OTARI.items.find((i) => i.name === name)), id: `id-${name}`, slug: null });
const shadowItem = () => realItem("Infested Shadow");

/**
 * The board. `foes`: { id: [gx, gy] } at 100 px squares; Otari stands at (0, 0). `blocked`: cells another creature or a wall's far side occupies is `occupied`
 * by foes themselves; `hazardCells` (a hazardous Region), `trapTokens` (token footprints with the trapHazard flag), `hazardTokens` (hazard actors),
 * `walls` ("gx,gy>gx,gy" edges). `infected`: foe ids that carry a filth fever marker.
 */
export function board({ foes = { host: [4, 0], target: [5, 0] }, hazardCells = [], trapTokens = [], hazardTokens = [], walls = [], infected = [], map = 0, strike = ["success"], item = shadowItem(), otari = [0, 0] } = {}) {
  const calls = { strike: [], moves: [], degree: [], exposure: [], whispers: [], order: [] };
  const tok = (id, [gx, gy], extra = {}) => ({ id: `tok-${id}`, x: gx * G, y: gy * G, width: 1, height: 1, elevation: 0, ...extra });
  const mkActor = (id, markers = []) => ({ id, name: id, type: "npc", itemTypes: { effect: markers }, system: { traits: { value: [] } } });
  const marker = (slug) => ({ id: `m-${slug}`, flags: { [MODULE_ID]: { affliction: { slug, stage: 2 } } } });
  const user = { id: "otari", name: "Otari Ilvashti", isDefeated: false, token: tok("otari", otari), actor: { ...mkActor("otari"), name: "Otari Ilvashti", items: [item, realItem("Ghostly Hand"), realItem("Filth Fever")] } };
  const foeCs = Object.entries(foes).map(([id, cell]) => ({ id, name: id, isDefeated: false, token: tok(id, cell), actor: mkActor(id, infected.includes(id) ? [marker("filth-fever-dc25")] : []) }));
  const combat = { id: "cb", round: 2, scene: { grid: { size: G, distance: 5 } }, combatants: [user, ...foeCs], getFlag: () => undefined };
  const cellOf = (t) => ({ gx: Math.round(t.x / G), gy: Math.round(t.y / G) });
  const occupied = (cell) => [user, ...foeCs].some((c) => { const p = cellOf(c.token); return p.gx === cell.gx && p.gy === cell.gy; });
  const same = (a, b) => a.gx === b.gx && a.gy === b.gy;
  const core = {
    combatantOpponents: () => foeCs,
    pf2eDistanceFeet: (a, b) => Math.max(Math.abs(a.x - b.x), Math.abs(a.y - b.y)) / G * 5,
    npcStrikeActions: (_actor, limb) => (limb === "ghostly-hand" || limb == null ? [{ slug: "ghostly-hand", label: "Ghostly Hand", variantCount: 3, reachSquares: 1 }] : []),
    actionItemSlug: (i) => i.slug ?? "infested-shadow",
    featGatingTraits: (i) => [...(i.system?.traits?.value ?? [])],
    placementDepsFor: () => ({
      gridSize: G,
      isFree: (cell) => !occupied(cell) && cell.gx >= -5 && cell.gy >= -5 && cell.gx <= 20 && cell.gy <= 20,
      wallBetween: (a, b) => walls.some((w) => { const [x, y] = w.split(">"); const [p, q] = [x, y].map((s) => ({ gx: +s.split(",")[0], gy: +s.split(",")[1] })); return (same(a, p) && same(b, q)) || (same(a, q) && same(b, p)); }),
      isHazard: (cell) => hazardCells.some((h) => same(h, cell)),
      isLava: () => false,
      isBarred: () => false,
    }),
    sceneTokens: () => [
      ...trapTokens.map(([gx, gy], i) => ({ id: `trap${i}`, x: gx * G, y: gy * G, width: 1, height: 1, getFlag: (_m, k) => (k === "trapHazard" ? true : undefined), actor: { type: "hazard", getFlag: () => true } })), // a TRIGGERED trap still counts
      ...hazardTokens.map(([gx, gy], i) => ({ id: `haz${i}`, x: gx * G, y: gy * G, width: 1, height: 1, getFlag: () => undefined, actor: { type: "hazard", getFlag: () => undefined } })),
    ],
    getAgentTurnState: () => ({ mapIncrement: map }),
    isHitOutcome: (o) => o === "success" || o === "criticalSuccess",
    npcStrikeSeries: vi.fn(async (_c, who, target, slug, variants) => {
      calls.order.push("strike");
      calls.strike.push({ at: cellOf(who.token), target: target.id, slug, variants: [...variants] });
      const outcome = strike[0];
      if (outcome === "throw") throw new Error("strike blew up");
      return [outcome];
    }),
    applyNpcAbilityDegree: vi.fn(async (_c, _who, it, target, degree) => { calls.order.push("degree"); calls.degree.push({ target: target.id, degree, item: it.name }); return "off-guard"; }),
    afflictionDeps: vi.fn(async () => ({ table: {}, hashOf: descriptionHash })),
    applyExposure: vi.fn(async (ctx, effect) => { calls.order.push("expose"); calls.exposure.push({ host: ctx.target.id, affliction: effect.affliction, combatant: ctx.combatant.id }); return "exposed"; }),
    whisperGmContent: vi.fn(async (html) => { calls.whispers.push(html); }),
    move: vi.fn(async (token, x, y) => {
      calls.order.push("move");
      calls.moves.push({ x, y });
      if (core.moveFails?.(calls.moves.length)) throw new Error("move blew up");
      token.x = x; token.y = y;
    }),
  };
  return { combat, user, foes: Object.fromEntries(foeCs.map((c) => [c.id, c])), core, calls, item, cellOf };
}
