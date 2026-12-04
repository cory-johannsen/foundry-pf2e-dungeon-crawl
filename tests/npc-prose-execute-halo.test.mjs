import { describe, it, expect, vi, beforeEach } from "vitest";
import { readFileSync } from "node:fs";
import { executeNpcProseCandidate } from "../scripts/npc-prose-execute.mjs";
import { buildNpcProseVocabulary } from "../scripts/npc-prose-abilities.mjs";
import { buildNpcSelfVocabulary, buildNpcSelfCandidates } from "../scripts/agent-candidates.mjs";
import { deployedAuraSource } from "../scripts/aura-source.mjs";
import { validateProseTable, matchProseEntry, descriptionHash } from "../scripts/npc-prose-table.mjs";

// #1078: Direct Halo -- deploy to a chosen square, recall as the toggle's off.
const MODULE_ID = "pf2e-dungeon-crawl";
const table = JSON.parse(readFileSync(new URL("../data/npc-prose-abilities.json", import.meta.url), "utf8"));
const entry = table.find((e) => e.name === "Direct Halo");
const HALO_HTML = "<p>placeholder</p>";
// The shipped fixture hash belongs to the real compendium text; the executor re-matches by hash, so use a copy keyed to the test text.
const testEntry = { ...entry, fixture: { ...entry.fixture, descriptionHash: descriptionHash(HALO_HTML) } };

function setup({ legal = true, squares = [{ gx: 15, gy: 10, x: 1500, y: 1000, allies: 3, enemies: 0, score: 3, distanceFeet: 25 }] } = {}) {
  const store = {};
  const rollOn = { value: false };
  const lights = new Map();
  let n = 0;
  const scene = {
    grid: { size: 100, distance: 5 }, lights,
    createEmbeddedDocuments: vi.fn(async (t, data) => data.map((d) => { const doc = { id: `L${++n}`, ...d }; lights.set(doc.id, doc); return doc; })),
    deleteEmbeddedDocuments: vi.fn(async (t, ids) => { ids.forEach((id) => lights.delete(id)); return []; }),
  };
  const actor = {
    id: "a1", name: "Solara", type: "npc", items: new Map(),
    get rollOptions() { return { all: { "direct-halo": rollOn.value } }; },
    toggleRollOption: vi.fn(async (d, o, id, v) => { rollOn.value = v; }),
    getFlag: (m, k) => store[k],
    setFlag: vi.fn(async (m, k, v) => { store[k] = v; }),
    unsetFlag: vi.fn(async (m, k) => { delete store[k]; }),
    hasCondition: () => false,
  };
  const item = { id: "i1", name: "Direct Halo", system: { description: { value: HALO_HTML }, frequency: null }, toMessage: vi.fn(async () => {}), update: vi.fn() };
  const combatant = { id: "c1", actor, token: { id: "tk", x: 1000, y: 1000 } };
  const deps = {
    table: [testEntry], actorActionItems: () => [item], actionItemSlug: () => "direct-halo", isAbilityRecharged: () => true,
    haloSquares: vi.fn(() => squares), haloSquareLegal: vi.fn(() => legal), announce: vi.fn(async () => {}),
  };
  return { actor, item, combatant, deps, scene, store, combat: { scene, round: 1, turn: 0 }, rollOn };
}

describe("Direct Halo vocabulary", () => {
  beforeEach(() => vi.spyOn(console, "warn").mockImplementation(() => {}));
  it("offers one entry per candidate square, each with a point and an ally/enemy summary", () => {
    const s = setup({
      squares: [
        { gx: 15, gy: 10, x: 1500, y: 1000, allies: 3, enemies: 0, score: 3, distanceFeet: 25 },
        { gx: 20, gy: 12, x: 2000, y: 1200, allies: 2, enemies: 1, score: 1, distanceFeet: 50 },
      ],
    });
    const out = buildNpcProseVocabulary(s.combat, s.combatant, 3, s.deps);
    expect(out.map((e) => e.mode)).toEqual(["on", "on"]);
    expect(out[0]).toMatchObject({ point: { x: 1500, y: 1000 }, cost: 1, summary: "Direct Halo: toss the halo 25 ft away: 3 allies in the aura, 0 enemies" });
    expect(out[1].summary).toBe("Direct Halo: toss the halo 50 ft away: 2 allies in the aura, 1 enemy");
    expect(new Set(out.map((e) => e.slug)).size).toBe(2);
  });

  it("is hidden when no square qualifies (no readable aura radius, nobody to help)", () => {
    const s = setup({ squares: [] });
    expect(buildNpcProseVocabulary(s.combat, s.combatant, 3, s.deps)).toEqual([]);
  });

  it("the squares survive the npcSelf vocabulary and become distinct candidates", () => {
    const s = setup({ squares: [{ gx: 15, gy: 10, x: 1500, y: 1000, allies: 3, enemies: 0, score: 3, distanceFeet: 25 }, { gx: 16, gy: 10, x: 1600, y: 1000, allies: 2, enemies: 0, score: 2, distanceFeet: 30 }] });
    const npcSelfEntries = buildNpcProseVocabulary(s.combat, s.combatant, 3, s.deps);
    const vocab = buildNpcSelfVocabulary({ npcSelfEntries });
    expect(vocab.map((v) => v.point)).toEqual([{ x: 1500, y: 1000 }, { x: 1600, y: 1000 }]);
    const picks = buildNpcSelfCandidates({ npcSelfVocabulary: vocab, picks: vocab.map((v) => ({ type: "npcSelf", slug: v.slug })) });
    expect(picks.map((c) => c.point)).toEqual([{ x: 1500, y: 1000 }, { x: 1600, y: 1000 }]);
    expect(new Set(picks.map((c) => c.id)).size).toBe(2);
  });

  it("once the halo is out the ability is offered only as the recall (off) entry", () => {
    const s = setup();
    s.rollOn.value = true;
    const out = buildNpcProseVocabulary(s.combat, s.combatant, 3, s.deps);
    expect(out).toHaveLength(1);
    expect(out[0]).toMatchObject({ mode: "off", cost: 1 });
    expect(out[0].point).toBeUndefined();
    expect(s.deps.haloSquares).not.toHaveBeenCalled();
  });
});

describe("Direct Halo execution", () => {
  beforeEach(() => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    vi.spyOn(console, "error").mockImplementation(() => {});
  });
  const on = (point) => ({ type: "npcSelf", family: "prose", itemId: "i1", entryKey: entry.key, mode: "on", point });
  const off = { type: "npcSelf", family: "prose", itemId: "i1", entryKey: entry.key, mode: "off" };

  it("deploys the halo to the chosen square: roll option on, marker, flags, public line", async () => {
    const s = setup();
    const res = await executeNpcProseCandidate(s.combat, s.combatant, on({ x: 1500, y: 1000 }), s.deps);
    expect(res.performed).toBe(true);
    expect(s.actor.toggleRollOption).toHaveBeenCalledWith("all", "direct-halo", "i1", true);
    expect(s.store.auraSource).toMatchObject({ x: 1500, y: 1000 });
    expect(s.store.auraDisplaced).toBe(true);
    expect(deployedAuraSource(s.actor, s.scene)).toMatchObject({ x: 1500, y: 1000 });
    expect(s.deps.announce).toHaveBeenCalled();
    expect(res.gmNote).toMatch(/not modeled/);
  });

  it("refuses an illegal square (range or wall): nothing spent, roll option back off, nothing deployed", async () => {
    const s = setup({ legal: false });
    const res = await executeNpcProseCandidate(s.combat, s.combatant, on({ x: 9000, y: 9000 }), s.deps);
    expect(res).toEqual({ performed: false });
    expect(s.rollOn.value).toBe(false);
    expect(s.store.auraSource).toBeUndefined();
    expect(s.scene.lights.size).toBe(0);
    expect(s.item.toMessage).not.toHaveBeenCalled();
  });

  it("refuses a deploy with no chosen square", async () => {
    const s = setup();
    expect(await executeNpcProseCandidate(s.combat, s.combatant, on(undefined), s.deps)).toEqual({ performed: false });
    expect(s.rollOn.value).toBe(false);
  });

  it("recall (the off mode) removes the marker and the flags and turns the roll option off", async () => {
    const s = setup();
    await executeNpcProseCandidate(s.combat, s.combatant, on({ x: 1500, y: 1000 }), s.deps);
    const res = await executeNpcProseCandidate(s.combat, s.combatant, off, s.deps);
    expect(res.performed).toBe(true);
    expect(res.text).toMatch(/recall/);
    expect(s.rollOn.value).toBe(false);
    expect(s.store.auraSource).toBeUndefined();
    expect(s.store.auraDisplaced).toBeUndefined();
    expect(s.scene.lights.size).toBe(0);
  });

  it("recalling when nothing is deployed is not performed", async () => {
    const s = setup();
    expect(await executeNpcProseCandidate(s.combat, s.combatant, off, s.deps)).toEqual({ performed: false });
  });
});

describe("shipped Direct Halo entry", () => {
  it("validates and matches the real compendium text hash", () => {
    expect(validateProseTable(table).problems).toEqual([]);
    expect(entry.fixture.descriptionHash).toBe("0b595dbd25551e");
    const realText = "<p>The dragon tosses their halo to a square within 90 feet. While the halo is deployed in this way, the dragon loses their inspiring presence aura, and the aura instead emanates from the halo with the same emanation radius. The dragon can Sustain to recall the halo from any distance. The halo is made of pure light—it doesn't occupy space and can't be targeted or destroyed in any way.</p>";
    expect(matchProseEntry(table, { name: "Direct Halo", system: { description: { value: realText } } }).entry?.key).toBe(entry.key);
    expect(MODULE_ID).toBe("pf2e-dungeon-crawl");
  });
});
