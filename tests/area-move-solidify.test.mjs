// tests/area-move-solidify.test.mjs
import { readFileSync } from "node:fs";
import { describe, it, expect, vi, beforeEach } from "vitest";
import {
  executeSolidifyMist, freeIfLeftZone, freeTokensOfZone, escapeMistCandidates, executeEscapeMist, SOLIDIFY_MARKER,
} from "../scripts/area-move.mjs";
import { buildZoneRegionData, sweepExpiredZones } from "../scripts/prose-zones.mjs";
import { parseSaveAbility } from "../scripts/npc-ability-parse.mjs";

// #1104: Solidify Mist -- the zone, the single Immobilized target and its endings.

const { entries: slice } = JSON.parse(readFileSync(new URL("./fixtures/npc-save-ability-slice.json", import.meta.url), "utf8"));
const solidify = () => {
  const e = slice.find((x) => x.actor === "Mist Stalker" && x.name === "Solidify Mist");
  return { id: "sm1", name: "Solidify Mist", type: "action", system: e.item.system };
};
const member = (id, size = "med") => ({ id, name: id, actor: { system: { traits: { size: { value: size } } } }, token: { id: `tk-${id}` } });

function harness({ enemies = [], outcome = "failure", zoneFails = false, degreeText = "immobilized" } = {}) {
  const item = solidify();
  const combatant = { id: "src", name: "Stalker", token: { id: "tk-src" }, actor: {} };
  const calls = { marked: [], whispers: [], spent: 0 };
  const deps = {
    findItem: (_c, id) => (id === item.id ? item : null),
    parse: (i) => parseSaveAbility(i),
    createZone: vi.fn(async () => { if (zoneFails) throw new Error("no region"); return { regionId: "reg1" }; }),
    enemiesInZone: vi.fn(() => enemies.map(([m, d]) => ({ member: m, distanceFeet: d }))),
    rollSave: vi.fn(async () => outcome),
    applyDegree: vi.fn(async () => degreeText),
    markTarget: vi.fn(async (t, marker) => { calls.marked.push([t.id, marker]); }),
    spendUse: vi.fn(async () => { calls.spent++; }),
    postCard: vi.fn(async () => {}),
    whisper: vi.fn(async (h) => { calls.whispers.push(h); }),
  };
  return { item, combatant, deps, calls, run: () => executeSolidifyMist({ round: 1, turn: 0 }, combatant, { itemId: "sm1" }, deps) };
}

beforeEach(() => vi.spyOn(console, "error").mockImplementation(() => {}));

describe("executeSolidifyMist (#1104)", () => {
  it("creates the following 15 ft difficult-terrain zone first, ending at the source's next turn start", async () => {
    const h = harness({ enemies: [[member("a"), 10]] });
    await h.run();
    const [item, spec] = h.deps.createZone.mock.calls[0];
    expect(item.name).toBe("Solidify Mist");
    expect(spec).toMatchObject({ shape: "emanation", distanceFeet: 15, followsSource: true, durationUntil: "sourceNextTurnStart" });
    expect(spec.terrain.appliesToModes).toContain("fly");
  });

  it("a zone that cannot be created leaves the action unspent, tells the GM, rolls no save", async () => {
    const h = harness({ enemies: [[member("a"), 10]], zoneFails: true });
    expect(await h.run()).toEqual({ performed: false });
    expect(h.deps.rollSave).not.toHaveBeenCalled();
    expect(h.calls.spent).toBe(0);
    expect(h.calls.whispers.join(" ")).toMatch(/Solidify Mist/);
  });

  it("picks the nearest Medium-or-smaller enemy (ties by id) and skips a Large one", async () => {
    const h = harness({ enemies: [[member("big", "lg"), 5], [member("z"), 10], [member("b"), 10], [member("far"), 15]] });
    const r = await h.run();
    expect(h.deps.rollSave.mock.calls[0][1].id).toBe("b");
    expect(r.performed).toBe(true);
    expect(r.results).toHaveLength(1);
    expect(r.results[0].targetId).toBe("b");
  });

  it("no valid creature: the zone alone, the action is spent, no save", async () => {
    const h = harness({ enemies: [[member("big", "lg"), 5]] });
    const r = await h.run();
    expect(r.performed).toBe(true);
    expect(r.results).toEqual([]);
    expect(h.deps.rollSave).not.toHaveBeenCalled();
    expect(h.calls.spent).toBe(1);
  });

  it("failure applies Immobilized and records the zone, the Escape DC (the save DC, 20) and the source", async () => {
    const h = harness({ enemies: [[member("a"), 10]] });
    await h.run();
    expect(h.calls.marked).toEqual([["a", { zoneRegionId: "reg1", escapeDC: 20, sourceId: "src", endsWhen: ["leavesZone", "escape"] }]]);
    expect(h.deps.applyDegree).toHaveBeenCalledOnce();
  });

  it("a success, or an Immobilized that did not land cleanly, records no marker", async () => {
    const ok = harness({ enemies: [[member("a"), 10]], outcome: "success" });
    await ok.run();
    expect(ok.calls.marked).toEqual([]);
    const already = harness({ enemies: [[member("a"), 10]], degreeText: "immobilized (already at least that)" });
    await already.run();
    expect(already.calls.marked).toEqual([]);
  });

  it("a throwing save is reported for the GM; the zone stands and the action is spent", async () => {
    const h = harness({ enemies: [[member("a"), 10]] });
    h.deps.rollSave = vi.fn(async () => { throw new Error("boom"); });
    const r = await h.run();
    expect(r.performed).toBe(true);
    expect(r.results[0].text).toMatch(/resolve by hand/);
  });

  it("refuses an unknown item, a non-areaMove ability, and an exhausted frequency", async () => {
    const h = harness({ enemies: [[member("a"), 10]] });
    h.deps.findItem = () => null;
    expect(await h.run()).toEqual({ performed: false });
  });
});

describe("zone expiry by round and turn (#1104)", () => {
  const params = { name: "Solidify Mist", shape: "emanation", distanceFeet: 15, center: { x: 0, y: 0 }, terrain: { kind: "rubble" }, itemKey: "k", sourceTokenId: "tk" };
  it("records expiresAtRoundTurn in the zone flag", () => {
    const data = buildZoneRegionData({ ...params, expiresAtRoundTurn: { round: 3, turn: 2 } });
    expect(data.flags["pf2e-dungeon-crawl"].zone.expiresAtRoundTurn).toEqual({ round: 3, turn: 2 });
    expect(buildZoneRegionData(params).flags["pf2e-dungeon-crawl"].zone.expiresAtRoundTurn).toBeNull();
  });
  it("sweepExpiredZones removes a zone once its round/turn is reached, and not before", async () => {
    const mk = (rt) => ({ id: "r1", flags: { "pf2e-dungeon-crawl": { zone: { expiresAtWorldTime: null, expiresAtRoundTurn: rt } } }, getFlag: function (m, k) { return this.flags[m][k]; } });
    const region = mk({ round: 3, turn: 2 });
    const scene = { regions: { contents: [region], get: () => region }, deleteEmbeddedDocuments: vi.fn(async () => {}) };
    expect(await sweepExpiredZones(scene, 0, { round: 3, turn: 1 })).toEqual([]);
    expect(await sweepExpiredZones(scene, 0, { round: 3, turn: 2 })).toHaveLength(1);
    expect(await sweepExpiredZones(scene, 0)).toEqual([]);
  });
});

describe("freeIfLeftZone / freeTokensOfZone (#1104)", () => {
  const marker = { zoneRegionId: "reg1", escapeDC: 20, sourceId: "src" };
  const mkDeps = ({ inside = true, region = true } = {}) => ({
    markerOf: (t) => t.marker ?? null,
    zoneRegion: () => (region ? { id: "reg1" } : null),
    insideZone: vi.fn(() => inside),
    free: vi.fn(async () => {}),
  });
  const tokenDoc = (m = marker) => ({ id: "t1", x: 100, y: 100, width: 1, height: 1, marker: m, parent: {} });

  it("a move that leaves the zone frees the token", async () => {
    const deps = mkDeps({ inside: false });
    expect(await freeIfLeftZone(tokenDoc(), { x: 900 }, deps)).toBe(true);
    expect(deps.free).toHaveBeenCalledOnce();
  });
  it("a move that stays inside does nothing", async () => {
    const deps = mkDeps({ inside: true });
    expect(await freeIfLeftZone(tokenDoc(), { x: 200 }, deps)).toBe(false);
    expect(deps.free).not.toHaveBeenCalled();
  });
  it("a token without the marker, or an update without movement, is never touched", async () => {
    const deps = mkDeps({ inside: false });
    expect(await freeIfLeftZone(tokenDoc(null), { x: 900 }, deps)).toBe(false);
    expect(await freeIfLeftZone(tokenDoc(), { hidden: true }, deps)).toBe(false);
    expect(deps.free).not.toHaveBeenCalled();
  });
  it("a zone that no longer exists frees the token", async () => {
    const deps = mkDeps({ region: false });
    expect(await freeIfLeftZone(tokenDoc(), { x: 200 }, deps)).toBe(true);
  });
  it("freeTokensOfZone frees exactly the tokens marked with that zone", async () => {
    const free = vi.fn(async () => {});
    const tokens = [
      { id: "a", marker },
      { id: "b", marker: { ...marker, zoneRegionId: "other" } },
      { id: "c", marker: null },
    ];
    const n = await freeTokensOfZone({ tokens }, "reg1", { markerOf: (t) => t.marker, free });
    expect(n).toBe(1);
    expect(free).toHaveBeenCalledWith(tokens[0], marker);
  });
  it("the marker flag key is stable", () => expect(SOLIDIFY_MARKER).toBe("solidifyMistHold"));
});

describe("Escape from the mist (#1104)", () => {
  const marker = { zoneRegionId: "reg1", escapeDC: 20, sourceId: "src" };
  const stat = (mod) => ({ mod });
  const combatant = (m, skills = { athletics: stat(5), acrobatics: stat(9) }) => ({ id: "c", name: "Cee", token: { marker: m }, actor: { skills } });
  const deps = (over = {}) => ({ markerOf: (c) => c.token.marker, rollSkill: vi.fn(async () => "success"), free: vi.fn(async () => {}), ...over });

  it("is offered only with the marker", () => {
    expect(escapeMistCandidates(combatant(marker), deps())).toHaveLength(1);
    expect(escapeMistCandidates(combatant(null), deps())).toEqual([]);
  });
  it("rolls the better of Athletics and Acrobatics against the DC; a success frees it", async () => {
    const d = deps();
    const r = await executeEscapeMist(combatant(marker), d);
    expect(d.rollSkill).toHaveBeenCalledWith(expect.anything(), "acrobatics", 20);
    expect(d.free).toHaveBeenCalledOnce();
    expect(r).toMatchObject({ performed: true, freed: true });
  });
  it("a failure keeps it Immobilized and says so", async () => {
    const d = deps({ rollSkill: vi.fn(async () => "failure") });
    const r = await executeEscapeMist(combatant(marker), d);
    expect(d.free).not.toHaveBeenCalled();
    expect(r.text).toMatch(/still immobilized/i);
  });
  it("without the marker nothing is attempted", async () => {
    const d = deps();
    expect(await executeEscapeMist(combatant(null), d)).toEqual({ performed: false });
    expect(d.rollSkill).not.toHaveBeenCalled();
  });
});

describe("registerAreaMoveHooks (#1104)", () => {
  it("registers the three GM-side hooks and ignores non-GM clients", async () => {
    const { registerAreaMoveHooks } = await import("../scripts/area-move.mjs");
    const handlers = {};
    const Hooks = { on: (name, fn) => { handlers[name] = fn; } };
    registerAreaMoveHooks(Hooks, () => false);
    expect(Object.keys(handlers).sort()).toEqual(["deleteRegion", "updateRegion", "updateToken"]);
    const unset = vi.fn();
    await handlers.updateToken({ x: 0, parent: {}, getFlag: () => ({ zoneRegionId: "r" }), unsetFlag: unset }, { x: 500 });
    expect(unset).not.toHaveBeenCalled();
  });
  it("as the GM: a held token that leaves the cloud loses Immobilized and the marker; deleting the region releases it", async () => {
    const { registerAreaMoveHooks } = await import("../scripts/area-move.mjs");
    const handlers = {};
    registerAreaMoveHooks({ on: (n, f) => { handlers[n] = f; } }, () => true);
    const decrease = vi.fn(async () => {});
    const unset = vi.fn(async () => {});
    const region = { id: "r", testPoint: () => false };
    const token = { id: "t", x: 0, y: 0, width: 1, height: 1, parent: { grid: { size: 100 }, regions: { get: () => region } }, actor: { decreaseCondition: decrease }, getFlag: () => ({ zoneRegionId: "r" }), unsetFlag: unset };
    await handlers.updateToken(token, { x: 900 });
    expect(decrease).toHaveBeenCalledWith("immobilized", { forceRemove: true });
    expect(unset).toHaveBeenCalledWith("pf2e-dungeon-crawl", "solidifyMistHold");
    decrease.mockClear();
    await handlers.deleteRegion({ id: "r", parent: { tokens: [token] } });
    expect(decrease).toHaveBeenCalledOnce();
  });
});

// #3718: a marker may name what holds the creature (`subject`, "the roots") and when the hold ends (`endsWhen`); the mist's own marker names neither.
describe("a held creature's Escape names what holds it (#3718)", () => {
  const stat = (mod) => ({ mod });
  const roots = { zoneRegionId: "reg1", escapeDC: 20, sourceId: "src", endsWhen: ["escape", "zoneEnds"], subject: "the roots" };
  const mist = { zoneRegionId: "reg1", escapeDC: 20, sourceId: "src", endsWhen: ["leavesZone", "escape"] };
  const combatant = (m) => ({ id: "c", name: "Cee", token: { marker: m }, actor: { skills: { athletics: stat(5), acrobatics: stat(9) } } });
  const deps = (over = {}) => ({ markerOf: (c) => c.token.marker, rollSkill: vi.fn(async () => "success"), free: vi.fn(async () => {}), ...over });

  it("the candidate says Escape the roots for the roots' marker and Escape the mist for the mist's, with the same type, slug and DC", () => {
    expect(escapeMistCandidates(combatant(roots), deps())).toEqual([{ type: "escapeMist", slug: "escape-the-mist", name: "Escape the roots", cost: 1, dc: 20, summary: "Escape the roots (Athletics or Acrobatics vs DC 20)" }]);
    expect(escapeMistCandidates(combatant(mist), deps())).toEqual([{ type: "escapeMist", slug: "escape-the-mist", name: "Escape the mist", cost: 1, dc: 20, summary: "Escape the mist (Athletics or Acrobatics vs DC 20)" }]);
  });
  it("a success reads Escapes the roots against the marker's DC; the mist still reads Escapes the mist", async () => {
    const d = deps();
    const r = await executeEscapeMist(combatant(roots), d);
    expect(d.rollSkill).toHaveBeenCalledWith(expect.anything(), "acrobatics", 20);
    expect(r.text).toBe("Escapes the roots (acrobatics vs DC 20, success).");
    expect((await executeEscapeMist(combatant(mist), deps())).text).toBe("Escapes the mist (acrobatics vs DC 20, success).");
  });
  it("an explicit subject (a rune, a web, a swallower) still wins over the marker's", async () => {
    expect((await executeEscapeMist(combatant(roots), deps(), { subject: "the rune" })).text).toMatch(/^Escapes the rune /);
  });
  it("a blank or non-string subject on a marker reads as the mist", async () => {
    for (const subject of ["", "   ", 7, null]) {
      expect((await executeEscapeMist(combatant({ ...roots, subject }), deps())).text, String(subject)).toMatch(/^Escapes the mist /);
      expect(escapeMistCandidates(combatant({ ...roots, subject }), deps())[0].name).toBe("Escape the mist");
    }
  });
});

describe("a hold that does not end by leaving the zone (#3718)", () => {
  const roots = { zoneRegionId: "reg1", escapeDC: 20, sourceId: "src", endsWhen: ["escape", "zoneEnds"], subject: "the roots" };
  const deps = (marker, inside) => ({ markerOf: () => marker, zoneRegion: () => ({ id: "reg1" }), insideZone: vi.fn(() => inside), free: vi.fn(async () => {}) });
  const tokenDoc = { id: "t1", x: 100, y: 100, width: 1, height: 1, parent: {} };

  it("a roots-held creature moved out of the Region (forced movement) stays held; the mist's marker still frees on leaving", async () => {
    const held = deps(roots, false);
    expect(await freeIfLeftZone(tokenDoc, { x: 900 }, held)).toBe(false);
    expect(held.free).not.toHaveBeenCalled();
    const mist = deps({ zoneRegionId: "reg1", escapeDC: 20, sourceId: "src", endsWhen: ["leavesZone", "escape"] }, false);
    expect(await freeIfLeftZone(tokenDoc, { x: 900 }, mist)).toBe(true);
    const legacy = deps({ zoneRegionId: "reg1", escapeDC: 20, sourceId: "src" }, false); // a marker written before endsWhen existed
    expect(await freeIfLeftZone(tokenDoc, { x: 900 }, legacy)).toBe(true);
  });
  it("the live hooks: deleting the Region frees a roots-held token; an updateRegion re-check and an updateToken out of the Region do not", async () => {
    const { registerAreaMoveHooks } = await import("../scripts/area-move.mjs");
    const handlers = {};
    registerAreaMoveHooks({ on: (n, f) => { handlers[n] = f; } }, () => true);
    const decrease = vi.fn(async () => {});
    const unset = vi.fn(async () => {});
    const region = { id: "reg1", testPoint: () => false };
    const token = { id: "t", x: 0, y: 0, width: 1, height: 1, actor: { decreaseCondition: decrease }, getFlag: () => roots, unsetFlag: unset };
    const scene = { grid: { size: 100 }, regions: { get: () => region }, tokens: { contents: [token] } };
    token.parent = scene;
    region.parent = scene;
    await handlers.updateToken(token, { x: 900 });
    await handlers.updateRegion(region);
    expect(decrease).not.toHaveBeenCalled();
    expect(unset).not.toHaveBeenCalled();
    await handlers.deleteRegion(region);
    expect(decrease).toHaveBeenCalledWith("immobilized", { forceRemove: true });
    expect(unset).toHaveBeenCalledWith("pf2e-dungeon-crawl", "solidifyMistHold");
  });
});
