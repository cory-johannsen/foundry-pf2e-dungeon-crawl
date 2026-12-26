import { readFileSync } from "node:fs";
import { describe, it, expect, vi } from "vitest";
import { pickChannels, centreOf, channelsButtonHtml, channelsCardFlags, applyChannels, bindChannelsButton, installHazardChannelsButton } from "../scripts/hazard-channels-button.mjs";
import { roomStepsProblems } from "../scripts/hazard-routine-room.mjs";
import { channelsState } from "../scripts/hazard-flag-hints.mjs";

// #3757: the Lava Flume Tube's GM card button that sets the `channels` actor flag from four selected tokens or drawings. Selection objects are the LIVE
// shape (a placeable with `.document`: tokens x/y/width/height in grid squares, drawings x/y + shape.width/height in pixels); an unlinked hazard's actor
// is the token's own synthetic actor, so the write goes through scene.tokens.get(id).actor.
const MOD = "pf2e-dungeon-crawl";
const GRID = 100;
const tok = (id, x, y, { width = 1, height = 1 } = {}) => ({ document: { id, x, y, width, height } });
const dra = (id, x, y, w, h) => ({ document: { id, x, y, shape: { width: w, height: h } } });
const FOUR_TOKENS = [tok("a", 900, 300), tok("b", 100, 100), tok("c", 500, 100), tok("d", 100, 700)];

function hazard(initial) {
  const store = { ...(initial === undefined ? {} : { channels: initial }) };
  const setFlag = vi.fn(async (_m, k, v) => { store[k] = v; });
  const actor = { id: "base-id", name: "Lava Flume Tube", getFlag: (_m, k) => store[k], setFlag };
  return { actor, store, setFlag };
}
function world(initial) {
  const h = hazard(initial);
  const scene = { id: "scene", tokens: new Map([["t-hazard", { id: "t-hazard", actor: h.actor }]]) };
  const whisper = vi.fn(async () => {});
  const confirm = vi.fn(async () => true);
  const deps = (selection) => ({ getScene: () => scene, selection: () => selection, gridSize: () => GRID, whisper, confirm, isGM: () => true });
  return { ...h, scene, whisper, confirm, deps, card: { sceneId: "scene", hazardTokenId: "t-hazard" } };
}
const ROW = { needsChannels: true, steps: [] };

describe("centreOf and pickChannels", () => {
  it("a token's centre is x + width * grid / 2; a drawing's is x + shape.width / 2", () => {
    expect(centreOf(tok("t", 100, 200, { width: 2, height: 1 }), GRID)).toEqual({ x: 200, y: 250 });
    expect(centreOf(dra("d", 400, 400, 200, 100), GRID)).toEqual({ x: 500, y: 450 });
  });
  it("four tokens give four centres in reading order (top to bottom, then left to right), not selection order", () => {
    const r = pickChannels({ tokens: FOUR_TOKENS, drawings: [] }, { gridSize: GRID });
    expect(r.points).toEqual([{ x: 150, y: 150 }, { x: 550, y: 150 }, { x: 950, y: 350 }, { x: 150, y: 750 }]);
  });
  it("four drawings do the same", () => {
    const r = pickChannels({ tokens: [], drawings: [dra("a", 800, 200, 100, 100), dra("b", 0, 0, 100, 100), dra("c", 400, 0, 100, 100), dra("d", 0, 600, 100, 100)] }, { gridSize: GRID });
    expect(r.points).toEqual([{ x: 50, y: 50 }, { x: 450, y: 50 }, { x: 850, y: 250 }, { x: 50, y: 650 }]);
  });
  it("three, five and none are a count problem; tokens with drawings is mixed", () => {
    expect(pickChannels({ tokens: FOUR_TOKENS.slice(0, 3), drawings: [] }, { gridSize: GRID })).toEqual({ problem: "count", n: 3 });
    expect(pickChannels({ tokens: [...FOUR_TOKENS, tok("e", 0, 0)], drawings: [] }, { gridSize: GRID })).toEqual({ problem: "count", n: 5 });
    expect(pickChannels({ tokens: [], drawings: [] }, { gridSize: GRID })).toEqual({ problem: "count", n: 0 });
    expect(pickChannels({ tokens: FOUR_TOKENS.slice(0, 2), drawings: [dra("x", 0, 0, 10, 10), dra("y", 0, 0, 10, 10)] }, { gridSize: GRID })).toEqual({ problem: "mixed" });
  });
  it("the hazard's own token is ignored, so four others plus the hazard still pick", () => {
    const r = pickChannels({ tokens: [tok("t-hazard", 0, 0), ...FOUR_TOKENS], drawings: [] }, { gridSize: GRID, hazardTokenId: "t-hazard" });
    expect(r.points).toHaveLength(4);
  });
  it("a rotated rectangle's centre is still x + w / 2 (Foundry rotates about the shape centre; live: 1100,500 150x150 rotation 30)", () => {
    const rotated = { document: { id: "r", x: 1100, y: 500, rotation: 30, shape: { width: 150, height: 150 } } };
    expect(centreOf(rotated, GRID)).toEqual({ x: 1175, y: 575 });
  });
  it("a polygon or freehand drawing (shape.points) is refused with its own problem, not guessed from a bounding box", () => {
    const poly = { document: { id: "p", x: 0, y: 0, shape: { width: 0, height: 0, points: [0, 0, 100, 0, 50, 80] } } };
    expect(centreOf(poly, GRID)).toBeNull();
    expect(pickChannels({ tokens: [], drawings: [poly, dra("a", 0, 0, 10, 10), dra("b", 0, 0, 10, 10), dra("c", 0, 0, 10, 10)] }, { gridSize: GRID })).toEqual({ problem: "shape", n: 1 });
  });
  it("unreadable geometry never throws and is a count problem", () => {
    expect(pickChannels({ tokens: [{}, {}, {}, {}], drawings: [] }, { gridSize: GRID })).toEqual({ problem: "count", n: 0 });
    expect(pickChannels(null, { gridSize: GRID })).toEqual({ problem: "count", n: 0 });
  });
});

describe("the button", () => {
  it("reads 'Set the channels ...' without a full set and 'Replace the channels (4 valid now)' with one; carries data-pf2edc-channels", () => {
    expect(channelsButtonHtml(hazard().actor, {})).toMatch(/data-pf2edc-channels[^>]*>Set the channels from the selected tokens or drawings</);
    const full = hazard([{ x: 1, y: 1 }, { x: 2, y: 2 }, { x: 3, y: 3 }, { x: 4, y: 4 }]).actor;
    expect(channelsButtonHtml(full, {})).toContain("Replace the channels (4 valid now)");
    expect(channelsButtonHtml(hazard([{ x: 1, y: 1 }]).actor, {})).toContain("Set the channels");
  });
  it("the card flags bind the card to its scene and hazard token", () => {
    expect(channelsCardFlags({ sceneId: "s", hazardTokenId: "t" })).toEqual({ [MOD]: { channelsCard: { sceneId: "s", hazardTokenId: "t" } } });
  });
});

describe("applyChannels", () => {
  it("writes four reading-order points with NO markers, whispers them, and the hint's check passes afterwards", async () => {
    const w = world();
    const r = await applyChannels(w.card, w.deps({ tokens: FOUR_TOKENS, drawings: [] }));
    expect(r).toMatchObject({ set: true, replaced: false });
    expect(w.setFlag).toHaveBeenCalledWith(MOD, "channels", [{ x: 150, y: 150 }, { x: 550, y: 150 }, { x: 950, y: 350 }, { x: 150, y: 750 }]);
    expect(roomStepsProblems(ROW, w.actor)).toEqual([]);
    expect(channelsState(w.actor).valid).toBe(4);
    expect(w.whisper.mock.calls[0][0]).toContain("channels set: (150, 150)");
    expect(w.confirm).not.toHaveBeenCalled();
  });
  it("fewer or more than four, and a mix, write nothing and whisper why", async () => {
    for (const [sel, text] of [
      [{ tokens: FOUR_TOKENS.slice(0, 3), drawings: [] }, "3 selected; the channels need exactly 4"],
      [{ tokens: [...FOUR_TOKENS, tok("e", 0, 0)], drawings: [] }, "5 selected; the channels need exactly 4"],
      [{ tokens: FOUR_TOKENS.slice(0, 2), drawings: [dra("x", 0, 0, 1, 1)] }, "Select tokens or drawings, not both"],
    ]) {
      const w = world();
      expect(await applyChannels(w.card, w.deps(sel))).toMatchObject({ set: false });
      expect(w.setFlag).not.toHaveBeenCalled();
      expect(w.whisper.mock.calls[0][0]).toContain(text);
    }
  });
  it("a polygon drawing writes nothing and whispers that only rectangles and ellipses are read", async () => {
    const w = world();
    const poly = { document: { id: "p", x: 0, y: 0, shape: { width: 0, height: 0, points: [0, 0, 1, 1, 2, 0] } } };
    expect(await applyChannels(w.card, w.deps({ tokens: [], drawings: [poly, dra("a", 0, 0, 10, 10), dra("b", 0, 0, 10, 10), dra("c", 0, 0, 10, 10)] }))).toMatchObject({ set: false });
    expect(w.setFlag).not.toHaveBeenCalled();
    expect(w.whisper.mock.calls[0][0]).toContain("rectangle or ellipse");
  });
  it("a full valid set asks first; declining leaves it untouched", async () => {
    const full = [{ x: 1, y: 1 }, { x: 2, y: 2, disabled: true }, { x: 3, y: 3 }, { x: 4, y: 4 }];
    const w = world(full);
    w.confirm.mockResolvedValueOnce(false);
    expect(await applyChannels(w.card, w.deps({ tokens: FOUR_TOKENS, drawings: [] }))).toMatchObject({ set: false });
    expect(w.confirm).toHaveBeenCalledTimes(1);
    expect(w.setFlag).not.toHaveBeenCalled();
    expect(w.store.channels).toEqual(full);
  });
  it("accepting replaces the set and says old markers were reset", async () => {
    const w = world([{ x: 1, y: 1 }, { x: 2, y: 2, disabled: true }, { x: 3, y: 3 }, { x: 4, y: 4 }]);
    expect(await applyChannels(w.card, w.deps({ tokens: FOUR_TOKENS, drawings: [] }))).toMatchObject({ set: true, replaced: true });
    expect(w.store.channels.every((c) => c.disabled === undefined)).toBe(true);
    expect(w.whisper.mock.calls[0][0]).toContain("old markers were reset");
  });
  it("a partial set is replaced without asking", async () => {
    const w = world([{ x: 1, y: 1 }]);
    expect(await applyChannels(w.card, w.deps({ tokens: FOUR_TOKENS, drawings: [] }))).toMatchObject({ set: true });
    expect(w.confirm).not.toHaveBeenCalled();
  });
  it("a wrong selection checked BEFORE the confirmation: no dialog for a bad pick", async () => {
    const w = world([{ x: 1, y: 1 }, { x: 2, y: 2 }, { x: 3, y: 3 }, { x: 4, y: 4 }]);
    await applyChannels(w.card, w.deps({ tokens: FOUR_TOKENS.slice(0, 3), drawings: [] }));
    expect(w.confirm).not.toHaveBeenCalled();
  });
  it("a throwing setFlag is reported to the GM and never thrown; an unreadable hazard whispers too", async () => {
    const w = world();
    w.setFlag.mockRejectedValueOnce(new Error("boom"));
    await expect(applyChannels(w.card, w.deps({ tokens: FOUR_TOKENS, drawings: [] }))).resolves.toMatchObject({ set: false });
    expect(w.whisper.mock.calls[0][0]).toContain("could not be set");
    const w2 = world();
    await expect(applyChannels({ sceneId: "scene", hazardTokenId: "gone" }, w2.deps({ tokens: FOUR_TOKENS, drawings: [] }))).resolves.toMatchObject({ set: false });
    expect(w2.whisper).toHaveBeenCalled();
  });
});

describe("bindChannelsButton", () => {
  const html = () => {
    const button = { disabled: false, listeners: {}, addEventListener(t, f) { this.listeners[t] = f; } };
    return { button, root: { querySelector: (s) => (s === "[data-pf2edc-channels]" ? button : null) } };
  };
  const message = (card) => ({ getFlag: (_m, k) => (k === "channelsCard" ? card : undefined) });
  it("a GM click runs the write; a non-GM gets a disabled button and no handler", async () => {
    const w = world();
    const h = html();
    bindChannelsButton(message(w.card), h.root, { ...w.deps({ tokens: FOUR_TOKENS, drawings: [] }) });
    await h.button.listeners.click({ preventDefault() {} });
    expect(w.setFlag).toHaveBeenCalledTimes(1);
    expect(h.button.disabled).toBe(false);
    const w2 = world();
    const h2 = html();
    bindChannelsButton(message(w2.card), h2.root, { ...w2.deps({ tokens: FOUR_TOKENS, drawings: [] }), isGM: () => false });
    expect(h2.button.disabled).toBe(true);
    expect(h2.button.listeners.click).toBeUndefined();
  });
  it("never throws: no card flag, no button, a throwing listener", async () => {
    expect(() => bindChannelsButton(message(undefined), html().root, {})).not.toThrow();
    expect(() => bindChannelsButton(message({}), { querySelector: () => null }, {})).not.toThrow();
    expect(() => bindChannelsButton(null, null, {})).not.toThrow();
    const w = world();
    const h = html();
    bindChannelsButton(message(w.card), h.root, { ...w.deps({}), getScene: () => { throw new Error("x"); } });
    await expect(h.button.listeners.click({ preventDefault() {} })).resolves.toBeUndefined();
    expect(h.button.disabled).toBe(false);
  });
  it("installHazardChannelsButton registers one renderChatMessageHTML hook", () => {
    const on = vi.fn();
    installHazardChannelsButton({ Hooks: { on } });
    expect(on).toHaveBeenCalledTimes(1);
    expect(on.mock.calls[0][0]).toBe("renderChatMessageHTML");
  });
});

describe("wiring", () => {
  it("module.mjs registers the binding through safeRegister at ready (no work at module load)", () => {
    const src = readFileSync(new URL("../scripts/module.mjs", import.meta.url), "utf8");
    expect(src).toContain('Hooks.once("ready", () => safeRegister("installHazardChannelsButton", () => installHazardChannelsButton()));');
  });
  it("every PF2EDC.Hazard.Channels key the leaf asks for is in lang/en.json", () => {
    const lang = JSON.parse(readFileSync(new URL("../lang/en.json", import.meta.url), "utf8"));
    const leaf = readFileSync(new URL("../scripts/hazard-channels-button.mjs", import.meta.url), "utf8");
    const keys = [...leaf.matchAll(/text\("(\w+)",/g)].map((m) => m[1]);
    expect(keys.length).toBeGreaterThan(8);
    for (const k of new Set(keys)) expect(lang[`PF2EDC.Hazard.Channels.${k}`], k).toBeTruthy();
  });
});
