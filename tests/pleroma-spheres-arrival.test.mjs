import { readFileSync } from "node:fs";
import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { validatePleromaTable, setPleromaTable, placeSphere, spheresOf, registerPleromaHooks } from "../scripts/pleroma-spheres.mjs";
import { clearArrivals } from "../scripts/token-destination.mjs";
import { makeWorld, makeDeps, installDamageRoll, GRID } from "./helpers/pleroma-world.mjs";

// #3859: the sphere range check on updateToken reads where the owner's token WILL be. v14 fires updateToken once when a move starts; the document
// keeps the OLD square until the animation lands (#2586, #3178), so the payload carries the destination. LIVE payload shape (#2586 capture):
// `{ x, _movementHistory: [{ x, y, action, movementId }], _id }` with unchanged axes absent; the document x/y are plain pixel numbers.
const TABLE = validatePleromaTable(JSON.parse(readFileSync(new URL("../data/npc-pleroma-spheres.json", import.meta.url), "utf8"))).entries;
beforeEach(() => { setPleromaTable(TABLE); installDamageRoll(); clearArrivals(); });
afterEach(() => { setPleromaTable(null); clearArrivals(); });

const hooks = () => { const on = {}; return { on: (name, fn) => { (on[name] ??= []).push(fn); }, fire: async (name, ...args) => { for (const f of on[name] ?? []) await f(...args); } }; };
const kinds = (scene) => spheresOf(scene).map((s) => s.flag.kind);
const livePayload = (x, y) => ({ x, _movementHistory: [{ x: 0, y, action: "walk" }, { x, y, action: "walk", movementId: "m1" }], _id: "t-pleroma" });

describe("the sphere range check reads the owner's destination (#3859)", () => {
  it("the owner moves out of range: the sphere ends although the document still holds the old square", async () => {
    const w = makeWorld({ creatures: [{ id: "a", gx: 14, gy: 10 }] });
    const deps = makeDeps(w);
    await placeSphere(w.scene, w.pleroma, "oblivion", deps);
    const live = hooks();
    registerPleromaHooks(live, deps);
    const doc = w.pleroma.token; // x is still the OLD square (10 * GRID): in range
    await live.fire("updateToken", doc, livePayload(300 * GRID, doc.y), {}, "u1");
    expect(doc.x).toBe(10 * GRID);
    expect(kinds(w.scene)).toEqual([]);
  });
  it("the owner moves from out of range to in range: the sphere stays although the document still holds the far square", async () => {
    const w = makeWorld({ creatures: [{ id: "a", gx: 14, gy: 10 }] });
    const deps = makeDeps(w);
    await placeSphere(w.scene, w.pleroma, "oblivion", deps);
    w.pleroma.token.x = 300 * GRID; // the document's old square, 290 squares away
    const live = hooks();
    registerPleromaHooks(live, deps);
    await live.fire("updateToken", w.pleroma.token, livePayload(11 * GRID, w.pleroma.token.y), {}, "u1");
    expect(kinds(w.scene)).toEqual(["oblivion"]);
  });
});
