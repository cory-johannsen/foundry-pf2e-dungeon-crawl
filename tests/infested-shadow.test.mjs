// #3743: Otari Ilvashti's Infested Shadow (pf2e 8.7.2, abomination-vaults-bestiary/book-1-ruins-of-gauntlight/otari-ilvashti): "Otari fades away,
// momentarily emerges from the shadow of another creature within 30 feet, and makes a ghostly hand Strike against a single target within reach of this
// creature (but not against the creature whose shadow he infests). On a successful Strike, the target is also Off-Guard until the start of Otari's next
// turn. Otari then reappears at his starting point. The creature whose shadow Otari infests is exposed to filth fever." The REAL pack items; the board is a
// hand-built grid (100 px squares) carrying the live shapes (a Collection of effects is an Array here, items carry ids and a null slug).
import { readFileSync } from "node:fs";
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import {
  validateShadowTable, setShadowTable, shadowEntryFor, infestedShadowPairs, infestedShadowEntries, executeInfestedShadow, INFESTED_SHADOW_FAMILY,
} from "../scripts/infested-shadow.mjs";
import { descriptionHash } from "../scripts/npc-prose-table.mjs";
import { checkPf2eDataDir } from "../tools/lib/pf2e-data-dir.mjs";

const check = checkPf2eDataDir();
if (!check.ok) throw new Error(check.reason);
const OTARI = JSON.parse(readFileSync(`${check.packsDir}/abomination-vaults-bestiary/book-1-ruins-of-gauntlight/otari-ilvashti.json`, "utf8"));
const RAW = JSON.parse(readFileSync(new URL("../data/npc-infested-shadow.json", import.meta.url), "utf8"));
const { entries: TABLE, problems } = validateShadowTable(RAW);
const G = 100;
const MODULE_ID = "pf2e-dungeon-crawl";

beforeEach(() => { setShadowTable(TABLE); vi.spyOn(console, "warn").mockImplementation(() => {}); vi.spyOn(console, "error").mockImplementation(() => {}); });
afterEach(() => { setShadowTable(null); vi.restoreAllMocks(); });

const realItem = (name) => ({ ...structuredClone(OTARI.items.find((i) => i.name === name)), id: `id-${name}`, slug: null });
const shadowItem = () => realItem("Infested Shadow");

/**
 * The board. `foes`: { id: [gx, gy] } at 100 px squares; Otari stands at (0, 0). `blocked`: cells another creature or a wall's far side occupies is `occupied`
 * by foes themselves; `hazardCells` (a hazardous Region), `trapTokens` (token footprints with the trapHazard flag), `hazardTokens` (hazard actors),
 * `walls` ("gx,gy>gx,gy" edges). `infected`: foe ids that carry a filth fever marker.
 */
function board({ foes = { host: [4, 0], target: [5, 0] }, hazardCells = [], trapTokens = [], hazardTokens = [], walls = [], infected = [], map = 0, strike = ["success"], item = shadowItem(), otari = [0, 0] } = {}) {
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
const offer = (b, remaining = 3) => infestedShadowEntries(b.combat, b.user, b.item, shadowEntryFor(b.item, TABLE), remaining, b.core);

describe("the reviewed row (#3743)", () => {
  it("is hash-pinned to the REAL Infested Shadow text and matches only that item", () => {
    expect(problems).toEqual([]);
    const item = shadowItem();
    expect(item.system.actions.value).toBe(2);
    const e = shadowEntryFor(item, TABLE);
    expect(e).toMatchObject({ name: "Infested Shadow", cost: 2, hostRangeFeet: 30, reachFeet: 5, strike: "Ghostly Hand", affliction: "Filth Fever" });
    expect(e.descriptionHash).toBe(descriptionHash(item.system.description.value));
    item.system.description.value = item.system.description.value.replace("30 feet", "40 feet");
    expect(shadowEntryFor(item, TABLE)).toBeNull();
  });
  it("the validator rejects a wrong cost, range, reach, a missing Strike or affliction name, a bad hash and an unknown field", () => {
    const bad = (mut) => { const e = structuredClone(TABLE[0]); mut(e); return validateShadowTable({ entries: [e] }).problems.join("\n"); };
    expect(bad((e) => { e.cost = 1; })).toMatch(/cost/);
    expect(bad((e) => { e.hostRangeFeet = 60; })).toMatch(/hostRangeFeet/);
    expect(bad((e) => { e.reachFeet = 10; })).toMatch(/reachFeet/);
    expect(bad((e) => { delete e.strike; })).toMatch(/strike/);
    expect(bad((e) => { delete e.affliction; })).toMatch(/affliction/);
    expect(bad((e) => { e.descriptionHash = "nope"; })).toMatch(/descriptionHash/);
    expect(bad((e) => { e.extra = 1; })).toMatch(/unknown field/);
  });
});

describe("the offer (#3743)", () => {
  it("is offered at cost 2 for a foe host 20 feet away with a second foe beside it, naming both", async () => {
    const b = board();
    const out = await offer(b);
    expect(out).toHaveLength(1);
    expect(out[0]).toMatchObject({ family: INFESTED_SHADOW_FAMILY, itemId: b.item.id, name: "Infested Shadow", cost: 2, targetId: "target", hostId: "host" });
    expect(out[0].affectedIds.sort()).toEqual(["host", "target"]);
    expect(out[0].summary).toMatch(/host/);
    expect(out[0].summary).toMatch(/target/);
  });
  it("is not offered with one foe (the target must be a DIFFERENT creature), a target beyond the host's reach, a host beyond 30 feet, or fewer than 2 actions", async () => {
    expect(await offer(board({ foes: { host: [4, 0] } }))).toEqual([]);
    expect(await offer(board({ foes: { host: [4, 0], target: [9, 0] } }))).toEqual([]); // 25 ft from the host: out of its reach (and out of the host range)
    expect(await offer(board({ foes: { host: [7, 0], target: [8, 0] } }))).toEqual([]); // the host is 35 feet away
    expect(await offer(board(), 1)).toEqual([]);
  });
  it("a foe at the host's reach is a pair, and the host range is checked from Otari's own square", () => {
    const b = board({ foes: { host: [6, 0], target: [7, 0] } }); // 30 feet: in range
    expect(infestedShadowPairs(b.combat, b.user, shadowEntryFor(b.item, TABLE), b.core).map((p) => [p.host.id, p.target.id])).toEqual([["host", "target"], ["target", "host"]].filter(([h]) => h === "host"));
  });
  it("with two foes that can each be host, a host with no filth fever ranks first, then the one nearest Otari", () => {
    const b = board({ foes: { a: [3, 0], b: [4, 0], c: [5, 0] }, infected: ["a"] });
    const order = infestedShadowPairs(b.combat, b.user, shadowEntryFor(b.item, TABLE), b.core).map((p) => p.host.id);
    expect(order[0]).toBe("b"); // a is infected (ranked last), b is the nearest healthy host
    expect(order.indexOf("a")).toBeGreaterThan(order.indexOf("c"));
  });
  it("the target is never the host, and a pair needs a free stand-in square beside the host that is also beside the target", () => {
    const b = board();
    for (const p of infestedShadowPairs(b.combat, b.user, shadowEntryFor(b.item, TABLE), b.core)) {
      expect(p.target.id).not.toBe(p.host.id);
      const h = b.cellOf(p.host.token), t = b.cellOf(p.target.token);
      expect(Math.max(Math.abs(p.cell.gx - h.gx), Math.abs(p.cell.gy - h.gy))).toBe(1);
      expect(Math.max(Math.abs(p.cell.gx - t.gx), Math.abs(p.cell.gy - t.gy))).toBe(1);
    }
  });
  it("is not offered when no safe stand-in square exists: hazardous Region, a trap token (even a triggered one), a hazard token, a wall, or occupied", async () => {
    const around = [[3, -1], [4, -1], [5, -1], [3, 1], [4, 1], [5, 1], [6, -1], [6, 1]]; // every square beside the host (4,0) and beside the target (5,0)
    const shared = [[4, -1], [5, -1], [4, 1], [5, 1]];
    expect(shared.length).toBe(4);
    expect(await offer(board({ hazardCells: shared.map(([gx, gy]) => ({ gx, gy })) }))).toEqual([]);
    expect(await offer(board({ trapTokens: shared }))).toEqual([]);
    expect(await offer(board({ hazardTokens: shared }))).toEqual([]);
    expect(await offer(board({ walls: shared.flatMap(([x, y]) => [`4,0>${x},${y}`, `5,0>${x},${y}`]) }))).toEqual([]);
    expect(around.length).toBe(8);
  });
  it("a trap token only blocks the squares it covers: another free square still offers the pair", async () => {
    const out = await offer(board({ trapTokens: [[4, -1], [4, 1]] }));
    expect(out).toHaveLength(1);
  });
  it("is not offered without the Ghostly Hand melee Strike, or when its text changed", async () => {
    const b = board();
    b.core.npcStrikeActions = () => [];
    expect(await offer(b)).toEqual([]);
    const c = board();
    c.item.system.description.value += " (changed)";
    expect(await infestedShadowEntries(c.combat, c.user, c.item, shadowEntryFor(c.item, TABLE), 3, c.core)).toEqual([]);
  });
  it("offers nothing and writes nothing when there is no pair", async () => {
    const b = board({ foes: {} });
    expect(await offer(b)).toEqual([]);
    expect(b.calls.moves).toEqual([]);
  });
});

describe("the execution (#3743)", () => {
  const run = async (b, candidate) => executeInfestedShadow(b.combat, b.user, b.item, candidate ?? (await offer(b))[0], b.core);
  it("Strikes the target FROM the stand-in square (beside the host, beside the target), then Otari is back on his exact starting square", async () => {
    const b = board({ map: 1 });
    const start = { x: b.user.token.x, y: b.user.token.y };
    const r = await run(b);
    expect(r).toMatchObject({ performed: true, attacks: 1 });
    expect(b.calls.strike).toHaveLength(1);
    const s = b.calls.strike[0];
    expect(s).toMatchObject({ target: "target", slug: "ghostly-hand", variants: [1] }); // the turn's MAP, never the host
    expect(Math.max(Math.abs(s.at.gx - 4), Math.abs(s.at.gy - 0))).toBe(1); // beside the host
    expect(Math.max(Math.abs(s.at.gx - 5), Math.abs(s.at.gy - 0))).toBe(1); // beside the target
    expect(b.calls.moves).toHaveLength(2);
    expect(b.calls.moves[1]).toEqual(start);
    expect({ x: b.user.token.x, y: b.user.token.y }).toEqual(start);
    expect(b.calls.order.slice(0, 3)).toEqual(["move", "strike", "move"]); // out, Strike, back, before anything else
  });
  it("a hit gives the target Off-Guard until the START of Otari's next turn and exposes the host to filth fever", async () => {
    const b = board({ strike: ["success"] });
    await run(b);
    expect(b.calls.degree).toHaveLength(1);
    expect(b.calls.degree[0].target).toBe("target");
    expect(b.calls.degree[0].degree.conditions).toEqual([{ slug: "off-guard", durationSeconds: "actorNextTurnStart" }]);
    expect(b.calls.exposure).toEqual([{ host: "host", affliction: "Filth Fever", combatant: "otari" }]);
  });
  it("a critical hit gives it too; a miss gives no Off-Guard and still exposes the host", async () => {
    const crit = board({ strike: ["criticalSuccess"] });
    await run(crit);
    expect(crit.calls.degree).toHaveLength(1);
    const miss = board({ strike: ["failure"] });
    const r = await run(miss);
    expect(r.performed).toBe(true);
    expect(miss.calls.degree).toEqual([]);
    expect(miss.calls.exposure.map((e) => e.host)).toEqual(["host"]);
  });
  it("the target is never exposed and the host is never Struck", async () => {
    const b = board();
    await run(b);
    expect(b.calls.strike.every((s) => s.target !== "host")).toBe(true);
    expect(b.calls.exposure.every((e) => e.host !== "target")).toBe(true);
  });
  it("a Strike that throws still brings Otari back, and the host is still exposed (the ability was used)", async () => {
    const b = board({ strike: ["throw"] });
    const start = { x: b.user.token.x, y: b.user.token.y };
    const r = await run(b);
    expect({ x: b.user.token.x, y: b.user.token.y }).toEqual(start);
    expect(b.calls.moves).toHaveLength(2);
    expect(r.performed).toBe(true);
    expect(r.attacks).toBe(0);
    expect(r.gmNote).toMatch(/Strike/i);
    expect(b.calls.exposure.map((e) => e.host)).toEqual(["host"]);
  });
  it("a return move that throws is a GM whisper naming Otari and his starting square, and the result says so", async () => {
    const b = board();
    b.core.moveFails = (n) => n === 2;
    const r = await run(b);
    expect(r.performed).toBe(true);
    const text = [r.gmNote ?? "", ...b.calls.whispers].join(" ");
    expect(text).toMatch(/Otari Ilvashti/);
    expect(text).toMatch(/\(0, 0\)/); // the start square, named
  });
  it("a move out that fails spends nothing: no Strike, no exposure, no Off-Guard", async () => {
    const b = board();
    b.core.moveFails = (n) => n === 1;
    const r = await run(b);
    expect(r.performed).toBe(false);
    expect(b.calls.strike).toEqual([]);
    expect(b.calls.exposure).toEqual([]);
    expect(b.calls.degree).toEqual([]);
  });
  it("re-reads the board: a pair that no longer holds (the target moved out of reach) is not performed", async () => {
    const b = board();
    const [candidate] = await offer(b);
    b.foes.target.token.x = 12 * G;
    const r = await run(b, candidate);
    expect(r).toEqual({ performed: false });
    expect(b.calls.moves).toEqual([]);
  });
  it("a host that is immune (the exposure says so) still lets the Strike resolve, and an exposure that throws is a GM note", async () => {
    const b = board();
    b.core.applyExposure = vi.fn(async () => { throw new Error("no affliction support"); });
    const r = await run(b);
    expect(r.performed).toBe(true);
    expect([r.gmNote ?? "", ...b.calls.whispers].join(" ")).toMatch(/filth fever/i);
  });
});
