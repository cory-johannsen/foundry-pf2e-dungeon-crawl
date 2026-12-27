// #3859: the submerged-Region reconcile runs 400 ms after a token's position write and reads the token's centre. v14 fires updateToken once when a
// move starts and the token DOCUMENT keeps the old square until the animation lands (token-destination.mjs, #2586, #3178) -- longer than 400 ms for
// a Stride -- so the destination is only in the payload. Live payload shape (#2586 capture): `{ x, _movementHistory: [{x, y, action, movementId}],
// _id }`, unchanged axes absent, document x/y plain pixels. The REAL makeSubmergedDeps().pointOf; only the terrain lookup is a stub (water at x >= 1000).
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { installGlobals } from "./helpers/feat-execution-fixture.mjs";
import { makeSubmergedDeps } from "../scripts/dungeon-combat.mjs";
import { registerSubmergedHooks } from "../scripts/submerged-regions.mjs";
import { clearArrivals } from "../scripts/token-destination.mjs";

beforeEach(() => { installGlobals(); clearArrivals(); });
afterEach(() => clearArrivals());

const zones = (submerged) => ({ zones: [{ kind: "water", submerged }] });
const airEffect = { id: "air", flags: { "pf2e-dungeon-crawl": { saveOutcome: { kind: "remainingAir", submerged: true } } } };
const actorOf = (effects = []) => ({ name: "Seoni", traits: new Set(), items: [], itemTypes: { effect: effects }, system: { attributes: { immunities: [] } } });
const tokenOf = (actor, over = {}) => ({ id: "t1", name: "Seoni", actor, parent: { id: "s1", grid: { size: 100 } }, x: 0, y: 0, width: 1, height: 1, elevation: 0, ...over });
const payload = (id, x, y = 0) => ({ x, _movementHistory: [{ x: 0, y, action: "walk" }, { x, y, action: "walk", movementId: "m1" }], _id: id });

function setup(over = {}) {
  const handlers = {};
  const timers = [];
  const deps = {
    ...makeSubmergedDeps(), isActiveGm: () => true, terrainAt: (_s, p) => zones(p.x >= 1000),
    createAir: vi.fn(async () => ({ created: true, rounds: 7 })), restoreAir: vi.fn(async () => ({ restored: true })), announce: vi.fn(async () => {}), ...over,
  };
  registerSubmergedHooks(deps, { hooks: { on: (n, fn) => { handlers[n] = fn; } }, setTimer: (fn) => { timers.push(fn); return timers.length; }, clearTimer: () => {}, settleMs: 400 });
  const flush = async () => { for (const fn of timers.splice(0)) await fn(); };
  return { handlers, deps, flush };
}

describe("the submerged reconcile reads the token's destination (#3859)", () => {
  it("a token whose payload destination is in the water starts holding its breath although its document still holds the dry square", async () => {
    const { handlers, deps, flush } = setup();
    const token = tokenOf(actorOf(), { x: 0 });
    handlers.updateToken(token, payload("t1", 1200));
    await flush();
    expect(token.x).toBe(0);
    expect(deps.createAir).toHaveBeenCalledTimes(1);
  });
  it("a token whose payload destination is dry surfaces although its document still holds the square in the water", async () => {
    const { handlers, deps, flush } = setup();
    const token = tokenOf(actorOf([airEffect]), { x: 1200 });
    handlers.updateToken(token, payload("t1", 0));
    await flush();
    expect(token.x).toBe(1200);
    expect(deps.restoreAir).toHaveBeenCalledTimes(1);
  });
});
