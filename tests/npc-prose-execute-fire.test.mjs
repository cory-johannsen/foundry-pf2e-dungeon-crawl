import { describe, it, expect, vi, beforeEach } from "vitest";
import { readFileSync } from "node:fs";
import { executeNpcProseCandidate, counteractFireSource } from "../scripts/npc-prose-execute.mjs";
import { extinguish } from "../scripts/fire-sources.mjs";
import { buildNpcProseVocabulary } from "../scripts/npc-prose-abilities.mjs";
import { descriptionHash, validateProseTable } from "../scripts/npc-prose-table.mjs";

// #1078: Drench -- extinguish fires in an emanation, counteracting magical ones.
const HTML = "<p>The mephit puts out all fires in a @Template[emanation|distance:5].</p><p>It extinguishes all non-magical fires automatically and attempts to counteract magical fires ([[/r 1d20+7 #Drench]]{+7} counteract modifier).</p>";
const entry = {
  key: "drench|test", name: "Drench", source: "x", cost: 1, requirements: [], limitations: ["not modeled thing"], reviewer: "r",
  summary: "Drench: put out all fires",
  steps: [{ op: "extinguishFires", radiusFeet: 5 }],
  fixture: { name: "Drench", cost: 1, descriptionHash: descriptionHash(HTML) },
};
const torch = { id: "token:t1", kind: "torch", magical: false, lit: true, position: { x: 100, y: 100 } };
const magic = { id: "spell:s1", kind: "spellFire", magical: true, spellRank: 3, casterDc: 25, lit: true, position: { x: 100, y: 200 } };

function setup({ fires = [torch], rng } = {}) {
  const item = { id: "i1", name: "Drench", system: { description: { value: HTML }, frequency: null }, toMessage: vi.fn(async () => {}), update: vi.fn() };
  const actor = { name: "Mephit", type: "npc", level: 3, system: { attributes: { spellDC: { value: 20 } }, details: { level: { value: 3 } } }, getFlag: () => undefined, items: new Map() };
  const combatant = { id: "c1", actor, token: { id: "tk" } };
  const deps = {
    table: [entry],
    actorActionItems: () => [item],
    actionItemSlug: () => "drench",
    isAbilityRecharged: () => true,
    fireSourcesNear: vi.fn(() => fires),
    extinguishFire: vi.fn(async () => ({ extinguished: true })),
    announce: vi.fn(async () => {}),
    rng,
  };
  return { item, combatant, deps, combat: { scene: {} } };
}
const candidate = { type: "npcSelf", family: "prose", itemId: "i1", entryKey: "drench|test", mode: "on" };

describe("Drench vocabulary", () => {
  beforeEach(() => vi.spyOn(console, "warn").mockImplementation(() => {}));
  it("is hidden when no lit fire is near and offered with a live count when one is", () => {
    const none = setup({ fires: [] });
    expect(buildNpcProseVocabulary(none.combat, none.combatant, 3, none.deps)).toEqual([]);
    const one = setup({ fires: [torch] });
    const out = buildNpcProseVocabulary(one.combat, one.combatant, 3, one.deps);
    expect(out).toHaveLength(1);
    expect(out[0].summary).toBe("Drench: extinguish 1 fire within 5 ft");
    const two = setup({ fires: [torch, magic] });
    expect(buildNpcProseVocabulary(two.combat, two.combatant, 3, two.deps)[0].summary).toBe("Drench: extinguish 2 fires within 5 ft");
  });
  it("is hidden when the deps cannot see fires at all", () => {
    const s = setup();
    delete s.deps.fireSourcesNear;
    expect(buildNpcProseVocabulary(s.combat, s.combatant, 3, s.deps)).toEqual([]);
  });
});

describe("Drench execution", () => {
  beforeEach(() => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    vi.spyOn(console, "error").mockImplementation(() => {});
  });

  it("extinguishes non-magical fires automatically and announces them", async () => {
    const s = setup();
    const res = await executeNpcProseCandidate(s.combat, s.combatant, candidate, s.deps);
    expect(res).toMatchObject({ performed: true, text: "Drench: extinguished 1, resisted 0", tone: "success" });
    expect(s.deps.extinguishFire).toHaveBeenCalledWith(torch);
    expect(s.deps.announce).toHaveBeenCalledWith("Mephit puts out 1 fire.");
    expect(s.item.toMessage).toHaveBeenCalled();
  });

  it("a magical fire that wins the counteract stays lit and is reported; non-magical ones still go out", async () => {
    const s = setup({ fires: [torch, magic], rng: () => 0 }); // natural 1
    const res = await executeNpcProseCandidate(s.combat, s.combatant, candidate, s.deps);
    expect(res.text).toBe("Drench: extinguished 1, resisted 1");
    expect(s.deps.extinguishFire).toHaveBeenCalledTimes(1);
    expect(s.deps.extinguishFire).toHaveBeenCalledWith(torch);
    expect(res.gmNote).toMatch(/spellFire: counteract/);
  });

  it("a magical fire that loses the counteract is extinguished", async () => {
    const s = setup({ fires: [magic], rng: () => 0.99 }); // natural 20
    const res = await executeNpcProseCandidate(s.combat, s.combatant, candidate, s.deps);
    expect(res.text).toBe("Drench: extinguished 1, resisted 0");
    expect(s.deps.extinguishFire).toHaveBeenCalledWith(magic);
  });

  it("no lit fire in range: nothing is performed or spent", async () => {
    const s = setup({ fires: [] });
    const res = await executeNpcProseCandidate(s.combat, s.combatant, candidate, s.deps);
    expect(res).toEqual({ performed: false });
    expect(s.item.toMessage).not.toHaveBeenCalled();
    expect(s.deps.announce).not.toHaveBeenCalled();
  });

  it("one fire failing to go out does not stop the others, and the failure is a GM note", async () => {
    const hazard = { id: "token:h", kind: "hazard", magical: false, lit: true, position: { x: 0, y: 0 } };
    const s = setup({ fires: [hazard, torch] });
    s.deps.extinguishFire = vi.fn(async (src) => (src === hazard ? { extinguished: false, note: "a hazard is adjudicated by hand" } : { extinguished: true }));
    const res = await executeNpcProseCandidate(s.combat, s.combatant, candidate, s.deps);
    expect(res.text).toBe("Drench: extinguished 1, resisted 1");
    expect(res.gmNote).toMatch(/hazard is adjudicated by hand/);
    s.deps.extinguishFire = vi.fn(async () => { throw new Error("boom"); });
    const res2 = await executeNpcProseCandidate(s.combat, s.combatant, candidate, s.deps);
    expect(res2.performed).toBe(true);
    expect(res2.gmNote).toMatch(/boom/);
  });
});

// #1592: Drench on a single 5-foot square -- the chosen square is re-resolved live.
describe("Drench single-square execution (#1592)", () => {
  const SQ_HTML = "<p>The wisp puts out all fires in a single 5-foot square.</p>";
  const sqEntry = { ...entry, key: "drench|test-wisp", steps: [{ op: "extinguishFires", squareFeet: 5 }], fixture: { name: "Drench", cost: 1, descriptionHash: descriptionHash(SQ_HTML) } };
  const sqCandidate = { type: "npcSelf", family: "prose", itemId: "i1", entryKey: "drench|test-wisp", mode: "on", point: { x: 600, y: 500 } };
  const big = { id: "token:big", kind: "campfire", magical: false, lit: true, position: { x: 600, y: 500 }, width: 2, height: 2 };
  const bigMagic = { ...big, id: "token:bm", magical: true, spellRank: 3, casterDc: 25 };
  function sqSetup(fires, rng) {
    const s = setup({ fires: [], rng });
    s.item.system.description.value = SQ_HTML;
    s.deps.table = [sqEntry];
    s.deps.fireSourcesInSquare = vi.fn(() => fires);
    s.deps.fireSourcesNear = vi.fn(() => { throw new Error("radius dep must not be used"); });
    return s;
  }
  beforeEach(() => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    vi.spyOn(console, "error").mockImplementation(() => {});
  });

  it("re-resolves the chosen square's fires by its point and puts out a non-magical one", async () => {
    const s = sqSetup([torch]);
    const res = await executeNpcProseCandidate(s.combat, s.combatant, sqCandidate, s.deps);
    expect(s.deps.fireSourcesInSquare).toHaveBeenCalledWith(s.combatant, { x: 600, y: 500 });
    expect(res).toMatchObject({ performed: true, text: "Drench: extinguished 1, resisted 0" });
    expect(s.deps.extinguishFire).toHaveBeenCalledWith(torch);
  });

  it("counteracts a magical fire through the existing path", async () => {
    const win = sqSetup([magic], () => 0.99);
    expect((await executeNpcProseCandidate(win.combat, win.combatant, sqCandidate, win.deps)).text).toBe("Drench: extinguished 1, resisted 0");
    const lose = sqSetup([magic], () => 0);
    const res = await executeNpcProseCandidate(lose.combat, lose.combatant, sqCandidate, lose.deps);
    expect(res.text).toBe("Drench: extinguished 0, resisted 1");
    expect(lose.deps.extinguishFire).not.toHaveBeenCalled();
  });

  it("a magical fire larger than one square is still counteracted, not skipped", async () => {
    const s = sqSetup([bigMagic], () => 0.99);
    const res = await executeNpcProseCandidate(s.combat, s.combatant, sqCandidate, s.deps);
    expect(res.text).toBe("Drench: extinguished 1, resisted 0");
    expect(s.deps.extinguishFire).toHaveBeenCalledWith(bigMagic);
  });

  it("notes and skips an oversized non-magical fire; the others still go out and the action is spent", async () => {
    const s = sqSetup([big, torch]);
    const res = await executeNpcProseCandidate(s.combat, s.combatant, sqCandidate, s.deps);
    expect(res.performed).toBe(true);
    expect(res.text).toBe("Drench: extinguished 1, resisted 0");
    expect(res.gmNote).toMatch(/campfire is larger than a 5-foot square; not put out automatically/);
    expect(s.deps.extinguishFire).toHaveBeenCalledTimes(1);
    expect(s.deps.extinguishFire).toHaveBeenCalledWith(torch);
  });

  it("only an oversized non-magical fire left: nothing is performed or spent", async () => {
    const s = sqSetup([big]);
    expect(await executeNpcProseCandidate(s.combat, s.combatant, sqCandidate, s.deps)).toEqual({ performed: false });
    expect(s.deps.extinguishFire).not.toHaveBeenCalled();
    expect(s.item.toMessage).not.toHaveBeenCalled();
  });

  it("the square's fire went out between candidate and execution: nothing is spent, nothing throws", async () => {
    const s = sqSetup([]);
    expect(await executeNpcProseCandidate(s.combat, s.combatant, sqCandidate, s.deps)).toEqual({ performed: false });
    const none = sqSetup([]);
    delete none.deps.fireSourcesInSquare;
    expect(await executeNpcProseCandidate(none.combat, none.combatant, sqCandidate, none.deps)).toEqual({ performed: false });
    const noPoint = sqSetup([torch]);
    expect(await executeNpcProseCandidate(noPoint.combat, noPoint.combatant, { ...sqCandidate, point: undefined }, noPoint.deps)).toEqual({ performed: false });
  });
});

describe("counteractFireSource", () => {
  const combatant = { actor: { level: 3, system: { attributes: { spellDC: { value: 20 } }, details: { level: { value: 3 } } } } };
  const item = (html) => ({ system: { description: { value: html } } });
  it("uses the item's stated modifier and half the creature's level (rounded up) as the rank", () => {
    // natural 12 + 7 = 19 vs DC 25: failure; rank 2 vs a rank-3 fire -> fails
    const r = counteractFireSource(combatant, item(HTML), magic, () => 11 / 20);
    expect(r.counteracted).toBe(false);
    expect(r.detail).toMatch(/counteract 19 vs DC 25/);
  });
  it("falls back to spell DC - 10 when the item states no modifier", () => {
    // natural 20 + (20 - 10) = 30 vs DC 25: crit success; rank 2 counteracts rank 3 (up to +3)
    const r = counteractFireSource(combatant, item("<p>puts out all fires</p>"), magic, () => 0.99);
    expect(r.counteracted).toBe(true);
    expect(r.detail).toMatch(/counteract 30/);
  });
  it("cannot roll without the fire's DC and rank, or any modifier: reported for the GM", () => {
    expect(counteractFireSource(combatant, item(HTML), { kind: "spellFire", magical: true }, () => 0.5)).toMatchObject({ counteracted: false, unresolved: true });
    const bare = { actor: { level: 3 } };
    expect(counteractFireSource(bare, item("<p>x</p>"), magic, () => 0.5)).toMatchObject({ unresolved: true });
  });
});

describe("shipped Drench entries", () => {
  const table = JSON.parse(readFileSync(new URL("../data/npc-prose-abilities.json", import.meta.url), "utf8"));
  const drenches = table.filter((e) => e.name === "Drench");
  it("six reviewed emanation variants validate, each with its own hash and radius", () => {
    const radius = drenches.filter((e) => e.steps[0].radiusFeet !== undefined);
    expect(validateProseTable(table).problems).toEqual([]);
    expect(radius.map((e) => e.steps[0].radiusFeet).sort((a, b) => a - b)).toEqual([5, 5, 5, 5, 10, 20]);
    expect(new Set(radius.map((e) => e.fixture.descriptionHash)).size).toBe(6);
  });

  // #1592: the Water Wisp and Weak Water Wisp texts differ, so each has its own pinned entry.
  it("the two single-square wisp entries are pinned to the real item texts", () => {
    const wisps = drenches.filter((e) => e.steps[0].squareFeet === 5);
    expect(wisps.map((e) => e.key).sort()).toEqual(["drench|water-wisp", "drench|weak-water-wisp"]);
    expect(wisps.every((e) => e.steps.length === 1 && e.cost === 1 && e.requirements.length === 0)).toBe(true);
    const hash = Object.fromEntries(wisps.map((e) => [e.key, e.fixture.descriptionHash]));
    expect(hash["drench|water-wisp"]).toBe(descriptionHash("<p>The wisp puts out all fires in a single 5-foot square. They extinguish non-magical fire of that size or smaller automatically and attempt to counteract magical fires (counteract modifier [[/r 1d20+6 #Counteract]]{+6}).</p>"));
    expect(hash["drench|weak-water-wisp"]).toBe(descriptionHash("<p>The wisp puts out all fires in a single 5-foot square.</p>\n<p>It extinguishes non-magical fire of that size or smaller automatically and attempts to counteract magical fires (counteract modifier [[/r 1d20+6 #Counteract]]{+6}).</p>"));
    expect(hash["drench|water-wisp"]).not.toBe(hash["drench|weak-water-wisp"]);
  });
});

// #1594: Drench against a detected fire spell Region -- the real `extinguish` is the dep.
describe("Drench against a fire spell Region (#1594)", () => {
  const region = { id: "region:fire1", kind: "spellFire", regionId: "fire1", magical: true, spellRank: 3, casterDc: 25, lit: true, position: { x: 100, y: 200 } };
  const deletedScene = () => ({ id: "s1", deleteEmbeddedDocuments: vi.fn(async () => []), regions: { get: (id) => (id === "fire1" ? { id } : undefined) } });
  function regionSetup(fire, rng) {
    const s = setup({ fires: [fire], rng });
    const scene = deletedScene();
    s.deps.extinguishFire = (source) => extinguish(scene, source);
    return { ...s, scene };
  }
  beforeEach(() => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    vi.spyOn(console, "error").mockImplementation(() => {});
  });

  it("a successful counteract deletes the Region", async () => {
    const s = regionSetup(region, () => 0.99);
    const res = await executeNpcProseCandidate(s.combat, s.combatant, candidate, s.deps);
    expect(res.text).toBe("Drench: extinguished 1, resisted 0");
    expect(s.scene.deleteEmbeddedDocuments).toHaveBeenCalledWith("Region", ["fire1"]);
  });
  it("a failed counteract leaves the Region and notes the result", async () => {
    const s = regionSetup(region, () => 0);
    const res = await executeNpcProseCandidate(s.combat, s.combatant, candidate, s.deps);
    expect(res.text).toBe("Drench: extinguished 0, resisted 1");
    expect(res.gmNote).toMatch(/spellFire: counteract/);
    expect(s.scene.deleteEmbeddedDocuments).not.toHaveBeenCalled();
  });
  it("an unresolved DC gives the by-hand note and deletes nothing", async () => {
    const { casterDc, ...noDc } = region;
    const s = regionSetup(noDc, () => 0.99);
    const res = await executeNpcProseCandidate(s.combat, s.combatant, candidate, s.deps);
    expect(res.text).toBe("Drench: extinguished 0, resisted 1");
    expect(res.gmNote).toMatch(/by hand/);
    expect(s.scene.deleteEmbeddedDocuments).not.toHaveBeenCalled();
  });
  it("a Region that vanished before the counteract resolved is a GM note", async () => {
    const s = regionSetup(region, () => 0.99);
    s.scene.regions = { get: () => undefined };
    const res = await executeNpcProseCandidate(s.combat, s.combatant, candidate, s.deps);
    expect(res.text).toBe("Drench: extinguished 0, resisted 1");
    expect(res.gmNote).toMatch(/the fire's Region is gone/);
  });
});
