// tests/trigger-rune-executor.test.mjs
import { readFileSync } from "node:fs";
import { describe, it, expect, vi, beforeEach } from "vitest";
import {
  executeEntanglingRune, onRuneEvent, removeRune, freeRuneHeld, interactRemoveRune, handleRuneRemoveRequest,
  runeCardHtml, RUNE_MARKER, armedRune, holdRune,
} from "../scripts/trigger-rune.mjs";
import { escapeRuneCandidates, executeEscapeRune } from "../scripts/area-move.mjs";
import { parseSaveAbility } from "../scripts/npc-ability-parse.mjs";

// #1611: Entangling Rune -- placement, trigger save, hold, Escape, removal.

const { entries: slice } = JSON.parse(readFileSync(new URL("./fixtures/npc-save-ability-slice.json", import.meta.url), "utf8"));
const runeItem = (actor = "Rune Dragon (Adult)") => {
  const e = slice.find((x) => x.actor === actor && x.name === "Entangling Rune");
  return { id: "er1", name: "Entangling Rune", type: "action", system: e.item.system };
};

beforeEach(() => vi.spyOn(console, "error").mockImplementation(() => {}));
beforeEach(() => vi.spyOn(console, "warn").mockImplementation(() => {}));

describe("executeEntanglingRune (#1611)", () => {
  function harness({ zoneFails = false, inside = ["in1"], actor } = {}) {
    const item = runeItem(actor);
    const combatant = { id: "src", name: "Dragon", token: { id: "tk-src" }, actor: {} };
    const calls = { whispers: [], spent: 0, zone: null, cards: [] };
    const deps = {
      findItem: (_c, id) => (id === item.id ? item : null),
      parse: (i) => parseSaveAbility(i),
      createZone: vi.fn(async (_item, zone, extra) => { if (zoneFails) throw new Error("no region"); calls.zone = { zone, extra }; return { regionId: "reg1" }; }),
      insideTokens: vi.fn(() => inside),
      spendUse: vi.fn(async () => { calls.spent++; }),
      postCard: vi.fn(async (_i, info) => { calls.cards.push(info); }),
      whisper: vi.fn(async (h) => { calls.whispers.push(h); }),
    };
    return { item, combatant, deps, calls, run: (candidate = { itemId: "er1", center: { x: 500, y: 600 } }) => executeEntanglingRune({ round: 1 }, combatant, candidate, deps) };
  }

  it("places the rune: a 10 ft burst, 60 s, persistent, armed with the DC and the creatures already inside", async () => {
    const h = harness({ actor: "Rune Dragon (Ancient)", inside: ["in1", "in2"] });
    const r = await h.run();
    expect(r).toMatchObject({ performed: true });
    expect(h.calls.zone.zone).toEqual({ shape: "burst", distanceFeet: 10, durationSeconds: 60, persistsWithoutSource: true });
    expect(h.calls.zone.extra.center).toEqual({ x: 500, y: 600 });
    expect(h.calls.zone.extra.rune).toMatchObject({ state: "armed", holdingTokenId: null, dc: 41, sourceTokenId: "tk-src", insideAtCreation: ["in1", "in2"], itemId: "er1" });
    expect(h.deps.insideTokens).toHaveBeenCalledWith({ x: 500, y: 600 }, 10);
    expect(h.calls.spent).toBe(1);
    expect(h.calls.cards).toEqual([{ regionId: "reg1" }]);
    expect(r.gmNote).toMatch(/DC 41/);
  });

  it("a failed Region creation spends nothing and tells the GM", async () => {
    const h = harness({ zoneFails: true });
    expect(await h.run()).toEqual({ performed: false });
    expect(h.calls.spent).toBe(0);
    expect(h.calls.whispers.join(" ")).toMatch(/Entangling Rune/);
  });

  it("refuses without a placement point or for another ability", async () => {
    const h = harness();
    expect(await h.run({ itemId: "er1" })).toEqual({ performed: false });
    expect(await h.run({ itemId: "nope", center: { x: 1, y: 1 } })).toEqual({ performed: false });
    expect(h.deps.createZone).not.toHaveBeenCalled();
  });

  it("a card-post failure never undoes the rune", async () => {
    const h = harness();
    h.deps.postCard = vi.fn(async () => { throw new Error("chat"); });
    expect(await h.run()).toMatchObject({ performed: true });
  });
});

describe("onRuneEvent (#1611)", () => {
  const descriptor = () => parseSaveAbility(runeItem());
  function harness({ rune = armedRune({ dc: 34, sourceTokenId: "tk-src", insideAtCreation: ["in1"] }), outcome = "failure", applied = "immobilized", gm = true, resolved = true } = {}) {
    const region = { id: "reg1" };
    const state = { rune, marks: [], removed: [], whispers: [], writes: [] };
    const target = { id: "c-pc", name: "Pc", token: { id: "tk-pc" } };
    const deps = {
      isActiveGM: () => gm,
      runeOf: () => state.rune,
      writeRune: vi.fn(async (_r, next) => { state.rune = next; state.writes.push(next); }),
      resolve: vi.fn(() => (resolved ? { combat: {}, source: { id: "src", name: "Dragon" }, target, item: runeItem(), descriptor: descriptor() } : null)),
      rollSave: vi.fn(async () => outcome),
      applyDegree: vi.fn(async () => applied),
      markTarget: vi.fn(async (t, marker) => { state.marks.push([t.id, marker]); }),
      removeZone: vi.fn(async () => { state.removed.push("reg1"); }),
      whisper: vi.fn(async (h) => { state.whispers.push(h); }),
    };
    return { region, state, deps, fire: (event, id = "tk-pc") => onRuneEvent({ event, region, tokenDocument: { id } }, deps) };
  }

  it("an enemy entering rolls the save at the rune's DC against the dragon's ability", async () => {
    const h = harness();
    await h.fire("enter");
    expect(h.deps.rollSave).toHaveBeenCalledOnce();
    const [src, target, item, d] = h.deps.rollSave.mock.calls[0];
    expect(src.id).toBe("src");
    expect(target.id).toBe("c-pc");
    expect(item.name).toBe("Entangling Rune");
    expect(d.dc).toBe(34);
  });

  it("a success removes the rune and holds nobody", async () => {
    const h = harness({ outcome: "success" });
    await h.fire("enter");
    expect(h.state.removed).toEqual(["reg1"]);
    expect(h.deps.applyDegree).not.toHaveBeenCalled();
    expect(h.state.marks).toEqual([]);
  });

  it("a critical success also removes the rune", async () => {
    const h = harness({ outcome: "criticalSuccess" });
    await h.fire("turnEnd");
    expect(h.state.removed).toEqual(["reg1"]);
  });

  it.each(["failure", "criticalFailure"])("a %s Immobilizes for 60 s, marks the hold and sets holding", async (outcome) => {
    const h = harness({ outcome });
    await h.fire("enter");
    const degree = h.deps.applyDegree.mock.calls[0][4];
    expect(degree.conditions).toEqual([{ slug: "immobilized", value: null, durationSeconds: 60 }]);
    expect(h.state.marks).toEqual([["c-pc", { zoneRegionId: "reg1", escapeDC: 34, sourceId: "src" }]]);
    expect(h.state.rune).toMatchObject({ state: "holding", holdingTokenId: "tk-pc" });
    expect(h.state.removed).toEqual([]);
  });

  it("a second creature entering while the rune holds is ignored", async () => {
    const h = harness({ rune: holdRune(armedRune({ dc: 34, sourceTokenId: "tk-src" }), "tk-a") });
    await h.fire("enter", "tk-b");
    expect(h.deps.rollSave).not.toHaveBeenCalled();
  });

  it("the dragon entering is ignored", async () => {
    const h = harness();
    await h.fire("enter", "tk-src");
    expect(h.deps.rollSave).not.toHaveBeenCalled();
  });

  it("a creature inside at creation is not triggered by entering, only by ending a turn; leaving makes it ordinary", async () => {
    const h = harness();
    await h.fire("enter", "in1");
    expect(h.deps.rollSave).not.toHaveBeenCalled();
    await h.fire("exit", "in1");
    expect(h.state.rune.insideAtCreation).toEqual([]);
    await h.fire("enter", "in1");
    expect(h.deps.rollSave).toHaveBeenCalledOnce();
    const h2 = harness();
    await h2.fire("turnEnd", "in1");
    expect(h2.deps.rollSave).toHaveBeenCalledOnce();
  });

  it("non-GM clients do nothing", async () => {
    const h = harness({ gm: false });
    await h.fire("enter");
    expect(h.deps.rollSave).not.toHaveBeenCalled();
    expect(h.deps.resolve).not.toHaveBeenCalled();
  });

  it("a second event while a save is rolling is ignored (re-entrancy guard)", async () => {
    const h = harness();
    let release;
    h.deps.rollSave = vi.fn(() => new Promise((res) => { release = () => res("success"); }));
    const first = h.fire("enter", "tk-pc");
    await Promise.resolve();
    await h.fire("turnEnd", "tk-other");
    expect(h.deps.rollSave).toHaveBeenCalledOnce();
    release();
    await first;
    expect(h.state.removed).toEqual(["reg1"]);
  });

  it("a token that cannot be resolved is skipped with a warning", async () => {
    const h = harness({ resolved: false });
    await h.fire("enter");
    expect(h.deps.rollSave).not.toHaveBeenCalled();
    expect(console.warn).toHaveBeenCalled();
  });

  it("a save with no result tells the GM and leaves the rune armed", async () => {
    const h = harness({ outcome: null });
    await h.fire("enter");
    expect(h.state.whispers.join(" ")).toMatch(/Entangling Rune/);
    expect(h.state.rune.state).toBe("armed");
    expect(h.state.removed).toEqual([]);
    // and the guard is released: the next event rolls again
    await h.fire("enter");
    expect(h.deps.rollSave).toHaveBeenCalledTimes(2);
  });

  it("a failure that cannot Immobilize (immune/already immobilized) holds nobody and tells the GM", async () => {
    const h = harness({ applied: "immobilized (negated)" });
    await h.fire("enter");
    expect(h.state.marks).toEqual([]);
    expect(h.state.rune.state).toBe("armed");
    expect(h.state.whispers.join(" ")).toMatch(/not held/i);
  });

  it("a throwing save never escapes and releases the guard", async () => {
    const h = harness();
    h.deps.rollSave = vi.fn(async () => { throw new Error("x"); });
    await expect(h.fire("enter")).resolves.toBeUndefined();
    await h.fire("enter");
    expect(h.deps.rollSave).toHaveBeenCalledTimes(2);
  });
});

describe("freeing and removing (#1611)", () => {
  const tokens = (...marks) => marks.map(([id, regionId]) => ({ id, marker: regionId ? { zoneRegionId: regionId } : null }));
  const scene = (list) => ({ tokens: { contents: list } });
  const deps = () => ({ markerOf: (t) => t.marker, free: vi.fn(async () => {}), removeZone: vi.fn(async () => true) });

  it("freeRuneHeld frees only the tokens held by that rune", async () => {
    const d = deps();
    const n = await freeRuneHeld(scene(tokens(["a", "reg1"], ["b", "reg2"], ["c", null])), "reg1", d);
    expect(n).toBe(1);
    expect(d.free).toHaveBeenCalledOnce();
    expect(d.free.mock.calls[0][0].id).toBe("a");
  });

  it("freeRuneHeld tolerates a free() that throws", async () => {
    const d = deps();
    d.free = vi.fn(async () => { throw new Error("no condition"); });
    expect(await freeRuneHeld(scene(tokens(["a", "reg1"])), "reg1", d)).toBe(0);
  });

  it("removeRune frees the held creature, then removes the Region", async () => {
    const d = deps();
    await removeRune(scene(tokens(["a", "reg1"])), "reg1", d);
    expect(d.free).toHaveBeenCalledOnce();
    expect(d.removeZone).toHaveBeenCalledWith("reg1");
  });

  it("the marker flag key is stable", () => expect(RUNE_MARKER).toBe("runeHold"));
});

describe("Interact removal (#1611)", () => {
  const region = { id: "reg1" };
  const base = () => ({
    regionOf: () => region,
    geometry: () => ({ center: { x: 1000, y: 1000 }, radiusPx: 200 }),
    gridSizePx: 100,
    removeRune: vi.fn(async () => {}),
  });
  const at = (x, y) => ({ center: { x, y }, sizePx: 100 });

  it("an adjacent token removes the rune", async () => {
    const d = base();
    const r = await interactRemoveRune({ scene: {}, regionId: "reg1", token: at(1300, 1000), isGM: false }, d);
    expect(r.ok).toBe(true);
    expect(d.removeRune).toHaveBeenCalledWith("reg1");
  });
  it("a non-adjacent token does nothing and says it is not adjacent", async () => {
    const d = base();
    const r = await interactRemoveRune({ scene: {}, regionId: "reg1", token: at(1700, 1000), isGM: false }, d);
    expect(r.ok).toBe(false);
    expect(r.text).toMatch(/not adjacent/i);
    expect(d.removeRune).not.toHaveBeenCalled();
  });
  it("a player with no token is told to select one", async () => {
    const d = base();
    const r = await interactRemoveRune({ scene: {}, regionId: "reg1", token: null, isGM: false }, d);
    expect(r.ok).toBe(false);
    expect(d.removeRune).not.toHaveBeenCalled();
  });
  it("the GM removes it without adjacency (the Escape / adjudication fallback)", async () => {
    const d = base();
    const r = await interactRemoveRune({ scene: {}, regionId: "reg1", token: null, isGM: true }, d);
    expect(r.ok).toBe(true);
    expect(d.removeRune).toHaveBeenCalled();
  });
  it("an already-gone rune is reported, not an error", async () => {
    const d = { ...base(), regionOf: () => null };
    const r = await interactRemoveRune({ scene: {}, regionId: "reg1", token: null, isGM: true }, d);
    expect(r).toMatchObject({ ok: false });
    expect(r.text).toMatch(/already gone/i);
  });

  it("a player's relayed request uses a token that player owns; someone else's token is refused", async () => {
    const d = {
      ...base(),
      sceneOf: () => ({}),
      tokenOf: (_scene, id) => (id === "mine" ? at(1300, 1000) : id === "theirs" ? at(1300, 1000) : null),
      ownsToken: (userId, _scene, id) => userId === "u1" && id === "mine",
      isGMUser: () => false,
      reply: vi.fn(),
      isActiveGM: () => true,
    };
    await handleRuneRemoveRequest({ type: "rune-remove-request", sceneId: "s", regionId: "reg1", tokenId: "theirs" }, "u1", d);
    expect(d.removeRune).not.toHaveBeenCalled();
    await handleRuneRemoveRequest({ type: "rune-remove-request", sceneId: "s", regionId: "reg1", tokenId: "mine" }, "u1", d);
    expect(d.removeRune).toHaveBeenCalledOnce();
  });
  it("only the active GM client handles relayed requests", async () => {
    const d = { ...base(), sceneOf: () => ({}), tokenOf: () => at(1300, 1000), ownsToken: () => true, isGMUser: () => false, reply: vi.fn(), isActiveGM: () => false };
    await handleRuneRemoveRequest({ type: "rune-remove-request", sceneId: "s", regionId: "reg1", tokenId: "mine" }, "u1", d);
    expect(d.removeRune).not.toHaveBeenCalled();
  });
});

describe("the rune card and Escape (#1611)", () => {
  it("the card carries the Remove (Interact) button, the manual-action note and the Escape note", () => {
    const html = runeCardHtml("Entangling Rune", { regionId: "reg1", dc: 34 });
    expect(html).toContain('data-rune-remove="reg1"');
    expect(html).toMatch(/Remove rune \(Interact\)/);
    expect(html).toMatch(/spend/i);
    expect(html).toMatch(/Escape/);
    expect(html).toContain("34");
  });

  const marker = { zoneRegionId: "reg1", escapeDC: 34, sourceId: "src" };
  const combatant = (m) => ({ id: "c", name: "Cee", token: { marker: m }, actor: { skills: { athletics: { mod: 5 }, acrobatics: { mod: 9 } } } });
  const deps = (over = {}) => ({ markerOf: (c) => c.token.marker, rollSkill: vi.fn(async () => "success"), free: vi.fn(async () => {}), ...over });

  it("a held creature gets an Escape the rune candidate at the save DC; others get none", () => {
    const [c] = escapeRuneCandidates(combatant(marker), deps());
    expect(c).toMatchObject({ type: "escapeRune", cost: 1, dc: 34 });
    expect(escapeRuneCandidates(combatant(null), deps())).toEqual([]);
  });
  it("Escape rolls the better skill vs the DC; a success frees it and says it escaped the rune", async () => {
    const d = deps();
    const r = await executeEscapeRune(combatant(marker), d);
    expect(d.rollSkill).toHaveBeenCalledWith(expect.anything(), "acrobatics", 34);
    expect(d.free).toHaveBeenCalledOnce();
    expect(r).toMatchObject({ performed: true, freed: true });
    expect(r.text).toMatch(/rune/);
  });
  it("a failed Escape keeps the creature held", async () => {
    const d = deps({ rollSkill: vi.fn(async () => "failure") });
    const r = await executeEscapeRune(combatant(marker), d);
    expect(d.free).not.toHaveBeenCalled();
    expect(r.freed).toBe(false);
  });
});
