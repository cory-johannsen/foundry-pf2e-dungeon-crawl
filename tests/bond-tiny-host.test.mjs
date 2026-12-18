import { readFileSync } from "node:fs";
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { validateBondTable, setBondTable, bondEntryFor, bondCandidates, performBond } from "../scripts/bond-lifecycle.mjs";
import { footprintGapSquares } from "../scripts/combat-primitives.mjs";
import { installGlobals, makeCombatant, makeCombat } from "./helpers/feat-execution-fixture.mjs";

// #2899: Bond with Host is offered to a Tiny guardian whose host is one square over. Adjacent is edge to edge in squares
// (within 5 feet); a Tiny token (width/height 0.5) still occupies its square for that test. Live-shaped token docs
// `{ x, y, width, height }` in pixels over scene.grid.size 100; the offer goes through the real isLegalHost.
const load = (rel) => JSON.parse(readFileSync(new URL(`../${rel}`, import.meta.url), "utf8"));
const SLICE = load("tests/fixtures/bond-lifecycle-slice.json");
const TABLE = validateBondTable(load("data/npc-bond-abilities.json")).entries;
const MODULE = "pf2e-dungeon-crawl";
const G = 100;

beforeEach(() => { installGlobals(); globalThis.game.users = { activeGM: { isSelf: true } }; setBondTable(TABLE); });
afterEach(() => setBondTable(null));

function bondItem() {
  const src = SLICE.actors.find((a) => a.name === "Chakanaj").items.find((i) => i.name === "Bond with Host");
  return { name: src.name, type: src.type, system: structuredClone(src.system), id: "item-bond", slug: null, update: vi.fn(async () => {}), toMessage: vi.fn(async () => {}) };
}
function withFlags(actor, flags = {}) {
  actor.flags = flags;
  actor.getFlag = (m, k) => (m === MODULE ? actor.flags[k] : undefined);
  actor.setFlag = vi.fn(async (m, k, v) => { if (m === MODULE) actor.flags[k] = structuredClone(v); });
  actor.unsetFlag = vi.fn(async (m, k) => { if (m === MODULE) delete actor.flags[k]; });
  return actor;
}
/** guardian/host: `{ x, y, size }` in pixels / token width=height. */
function board({ guardian, host, hostType = "npc", hostDisposition = -1, hostFlags = {}, hostDefeated = false, hostRecord = null }) {
  const item = bondItem();
  const g = makeCombatant({ id: "g", gx: 0, gy: 0, disposition: -1, action: [item] });
  const h = makeCombatant({ id: "host", gx: 0, gy: 0, disposition: hostDisposition, type: hostType });
  withFlags(g.actor, {});
  withFlags(h.actor, { ...hostFlags, ...(hostRecord ? { bond: hostRecord } : {}) });
  Object.assign(g.token, { x: guardian.x, y: guardian.y, width: guardian.size, height: guardian.height });
  Object.assign(h.token, { x: host.x, y: host.y, width: host.size, height: host.height });
  if (hostDefeated) h.isDefeated = true;
  const combat = makeCombat(g, [h], { picks: null, actionsRemaining: 3, width: 12 });
  combat.turns = [g, h];
  g.token.id = "t-g"; h.token.id = "t-host";
  for (const c of [g, h]) { c.token.hidden ??= false; c.token.name = c.name; c.tokenId = c.token.id; c.token.parent = combat.scene; }
  const byId = new Map([g, h].map((c) => [c.token.id, c.token]));
  combat.scene.grid = { ...(combat.scene.grid ?? {}), size: G };
  combat.scene.tokens = { get: (id) => byId.get(id) ?? null, contents: [g.token, h.token], [Symbol.iterator]: () => byId.values() };
  combat.scene.height = 12 * G;
  return { combat, g, h, item };
}
const entry = () => bondEntryFor(bondItem(), TABLE);
const offered = (w) => bondCandidates({ combat: w.combat, combatant: w.g, item: w.item, entry: entry() }).length > 0;
const at = (x, y, size, height = size) => ({ x, y, size, height });

describe("Bond with Host adjacency is edge to edge in squares (#2899)", () => {
  it("offers Bond to a Tiny guardian whose Medium host is one full square over, and not two", () => {
    expect(offered(board({ guardian: at(0, 0, 0.5), host: at(100, 0, 1) }))).toBe(true);
    expect(offered(board({ guardian: at(0, 0, 0.5), host: at(50, 0, 1) }))).toBe(true);
    expect(offered(board({ guardian: at(0, 0, 0.5), host: at(100, 100, 1) }))).toBe(true);
    expect(offered(board({ guardian: at(0, 0, 0.5), host: at(200, 0, 1) }))).toBe(false);
    expect(offered(board({ guardian: at(0, 0, 0.5), host: at(0, 200, 1) }))).toBe(false);
  });
  it("Medium guardian and Medium host: one square over and diagonal offered, two not", () => {
    expect(offered(board({ guardian: at(0, 0, 1), host: at(100, 0, 1) }))).toBe(true);
    expect(offered(board({ guardian: at(0, 0, 1), host: at(100, 100, 1) }))).toBe(true);
    expect(offered(board({ guardian: at(0, 0, 1), host: at(200, 0, 1) }))).toBe(false);
  });
  it("Large guardian: edge-adjacent Medium host offered, a one-square gap not (height counts too)", () => {
    expect(offered(board({ guardian: at(0, 0, 2), host: at(200, 0, 1) }))).toBe(true);
    expect(offered(board({ guardian: at(0, 0, 2), host: at(200, 100, 1) }))).toBe(true);
    expect(offered(board({ guardian: at(0, 0, 2), host: at(300, 0, 1) }))).toBe(false);
    expect(offered(board({ guardian: at(0, 0, 2), host: at(0, 300, 1) }))).toBe(false);
    expect(offered(board({ guardian: at(0, 0, 2), host: at(0, 200, 1) }))).toBe(true);
  });
  it("reads token height, not just width (a 1x2 guardian)", () => {
    expect(offered(board({ guardian: at(0, 0, 1, 2), host: at(0, 200, 1) }))).toBe(true);
    expect(offered(board({ guardian: at(0, 0, 1, 2), host: at(0, 300, 1) }))).toBe(false);
    expect(offered(board({ guardian: at(0, 0, 1, 0.5), host: at(0, 100, 1) }))).toBe(true);
  });
  it("a Tiny host next to a Medium guardian is offered; two squares away is not", () => {
    expect(offered(board({ guardian: at(0, 0, 1), host: at(100, 0, 0.5) }))).toBe(true);
    expect(offered(board({ guardian: at(0, 0, 1), host: at(200, 0, 0.5) }))).toBe(false);
  });
  it("a flagged character-type host still works; unflagged does not", () => {
    const base = { guardian: at(0, 0, 0.5), host: at(100, 0, 1), hostType: "character", hostDisposition: 1 };
    expect(offered(board({ ...base, hostFlags: { guardianWard: "t-g" } }))).toBe(true);
    expect(offered(board(base))).toBe(false);
  });
  it("a defeated or already bonded host is excluded", () => {
    expect(offered(board({ guardian: at(0, 0, 0.5), host: at(100, 0, 1), hostDefeated: true }))).toBe(false);
    expect(offered(board({ guardian: at(0, 0, 0.5), host: at(100, 0, 1), hostRecord: { hostTokenId: "t-g", state: "bonded" } }))).toBe(false);
  });
  it("the enter-host executor accepts the Tiny case and refuses two squares", async () => {
    const w = board({ guardian: at(0, 0, 0.5), host: at(100, 0, 1) });
    expect((await performBond(w.combat, w.g, w.item, entry(), "t-host", {})).performed).toBe(true);
    const far = board({ guardian: at(0, 0, 0.5), host: at(200, 0, 1) });
    expect((await performBond(far.combat, far.g, far.item, entry(), "t-host", {})).performed).toBe(false);
  });
});

describe("footprintGapSquares", () => {
  it("measures a sub-square token as occupying its square", () => {
    expect(footprintGapSquares({ x: 0, y: 0, width: 0.5, height: 0.5 }, { x: 100, y: 0, width: 1, height: 1 }, G)).toEqual({ dx: 1, dy: 0 });
  });
});
