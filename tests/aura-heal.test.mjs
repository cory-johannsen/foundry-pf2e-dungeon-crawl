import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { readFileSync } from "node:fs";
import { checkAuraEntry, rememberBeforeMove, runAuraEnterTurnEvents } from "../scripts/npc-aura-enter-hooks.mjs";
import { setAuraEnterTable } from "../scripts/npc-aura-enter.mjs";
import { noteArrival, clearArrivals } from "../scripts/token-destination.mjs";
import { descriptionHash } from "../scripts/npc-prose-table.mjs";
import { checkPf2eDataDir } from "../tools/lib/pf2e-data-dir.mjs";
import {
  validateAuraHealTable, matchAuraHealEntry, setAuraHealTable, resetAuraHealTrace, runAuraHealEnter, runAuraHealTurnStart, isExcluded, STAMP_FLAG,
} from "../scripts/aura-heal.mjs";

// #3815: the Cloak of High Tide heals once per round. Live shapes: an unlinked token's actor keeps its items in an iterable collection,
// the cloak state is `actor.rollOptions.all["cloak-of-high-tide"] === true` (the key is absent while off, #3729 probe), the aura item carries
// the pack's own text, the combat keeps its flags through getFlag/setFlag, a token's x/y is its top-left corner in pixels (grid 100, 5 ft).
const MODULE = "pf2e-dungeon-crawl";
const ITEM_HTML = "<p>10 feet.</p>\n<p>Elemental water magic ebbs and flows into a tide giant. At the start of each of the giant's turns in combat, their cloak of high tide automatically activates if it's inactive or ends if it's already active. Any creature other than a tide giant that enters or starts its turn in the aura while it's active regains @Damage[5[healing,vitality]|shortLabel] HP; this is a healing vitality effect, and a creature can benefit from it only once per round. When active, the cloak appears as a magical, flowing cloak of seafoam that billows from the tidal giant's shoulders and the back of their limbs. The cloak is inactive when the tide giant isn't in combat.</p>";
const shipped = JSON.parse(readFileSync(new URL("../data/npc-aura-heals.json", import.meta.url), "utf8"));
const { entries: ROWS } = validateAuraHealTable(shipped);

const cloak = (html = ITEM_HTML) => ({ id: "c1", name: "Cloak of High Tide", type: "action", system: { description: { value: html } } });
// Edge to edge, as pf2eDistanceFeet measures: the gap between the two squares' rectangles, the larger axis, in feet.
const distanceFeet = (from, tok) => {
  const a = { x: from.x, y: from.y, width: from.width ?? 0, height: from.height ?? 0 };
  const gap = (p, q, lp, lq) => Math.max(0, Math.max(p, q) - Math.min(p + lp * 100, q + lq * 100));
  return (Math.max(gap(a.x, tok.x, a.width, tok.width), gap(a.y, tok.y, a.height, tok.height)) / 100) * 5;
};

function combatOf(round = 1) {
  const flags = {};
  const combat = {
    id: "cb", started: true, round, combatants: [],
    getFlag: (m, k) => flags[`${m}.${k}`],
    setFlag: vi.fn(async (m, k, v) => { flags[`${m}.${k}`] = v; }),
  };
  return combat;
}
function addGiant(combat, { id = "g1", on = true, x = 0, y = 0, name = "Tide Giant", items, slug = "tide-giant" } = {}) {
  const token = { id: `t-${id}`, x, y, width: 2, height: 2 };
  const c = {
    id, name, token, tokenId: token.id, isDefeated: false,
    actor: { id: `a-${id}`, name, slug, rollOptions: { all: on ? { "cloak-of-high-tide": true } : {} }, items: items ?? [cloak()], system: { traits: { value: ["amphibious", "giant", "humanoid", "water"] }, attributes: { hp: { value: 300, max: 300 } } } },
  };
  combat.combatants.push(c);
  return c;
}
function addCreature(combat, { id = "m1", x = 600, y = 0, hp = 10, max = 20, traits = ["humanoid"], name = "Goblin", type = "npc", mode, items = [], slug = "goblin" } = {}) {
  const token = { id: `t-${id}`, x, y, width: 1, height: 1 };
  const c = {
    id, name, token, tokenId: token.id, isDefeated: false,
    actor: { id: `a-${id}`, name, type, slug, modeOfBeing: mode ?? "living", items, system: { traits: { value: traits }, attributes: { hp: { value: hp, max } } }, applyDamage: vi.fn(async function ({ damage }) { this.system.attributes.hp.value = Math.min(this.system.attributes.hp.max, this.system.attributes.hp.value - damage); }) },
  };
  combat.combatants.push(c);
  return c;
}
function depsOf(over = {}) {
  return { isActiveGm: () => true, isModuleCombat: () => true, auraCenterOf: (b) => b.token, distanceFeet, chatLine: vi.fn(async () => {}), whisperGm: vi.fn(async () => {}), ...over };
}
const move = async (combat, who, to, deps) => {
  const before = { x: who.token.x, y: who.token.y };
  who.token.x = to.x; who.token.y = to.y;
  await runAuraHealEnter(combat, who.token, before, deps);
};
const hpOf = (c) => c.actor.system.attributes.hp.value;

beforeEach(() => { setAuraHealTable(ROWS); resetAuraHealTrace(); });

describe("the shipped row (#3815)", () => {
  it("validates, and is the Cloak of High Tide pinned by hash, fixture equal to itself", () => {
    expect(validateAuraHealTable(shipped).problems).toEqual([]);
    expect(ROWS).toHaveLength(1);
    expect(ROWS[0]).toMatchObject({ name: "Cloak of High Tide", radiusFeet: 10, heal: 5, damageType: "vitality", toggle: { domain: "all", option: "cloak-of-high-tide" } });
    expect(ROWS[0].fixture).toEqual({ name: ROWS[0].name, descriptionHash: ROWS[0].descriptionHash });
    expect(descriptionHash(ITEM_HTML)).toBe(ROWS[0].descriptionHash);
  });
  it("the validator drops a bad row and a duplicate with a reason", () => {
    const bad = { ...ROWS[0], heal: 0, damageType: "fire", descriptionHash: "zz" };
    const r = validateAuraHealTable({ entries: [bad, ROWS[0], ROWS[0]] });
    expect(r.entries).toHaveLength(1);
    expect(r.problems.join("|")).toMatch(/heal must be a positive integer/);
    expect(r.problems.join("|")).toMatch(/damageType must be vitality/);
    expect(r.problems.join("|")).toMatch(/descriptionHash must be 14 hex digits/);
    expect(r.problems.join("|")).toMatch(/duplicate/);
  });
  it("changed text keeps the row off, and a text that disagrees with the row's heal does too", () => {
    expect(matchAuraHealEntry(ROWS, cloak())).toBe(ROWS[0]);
    expect(matchAuraHealEntry(ROWS, cloak(ITEM_HTML.replace("only once per round", "twice per round")))).toBeNull();
    const spy = vi.spyOn(console, "error").mockImplementation(() => {});
    const row = { ...ROWS[0], heal: 7 };
    expect(matchAuraHealEntry([row], cloak())).toBeNull();
    spy.mockRestore();
  });
  const data = checkPf2eDataDir();
  it.skipIf(data.missing)("its hash is the real pack item's", () => {
    const actor = JSON.parse(readFileSync(`${data.packsDir}/pathfinder-monster-core-2/tide-giant.json`, "utf8"));
    const item = actor.items.find((i) => i.name === "Cloak of High Tide");
    expect(matchAuraHealEntry(ROWS, item)).toBe(ROWS[0]);
  });
});

describe("entering the aura", () => {
  it("heals a creature that steps in 5 HP, with one chat line", async () => {
    const combat = combatOf(1);
    addGiant(combat);
    const gob = addCreature(combat, { x: 600 });
    const deps = depsOf();
    await move(combat, gob, { x: 300, y: 0 }, deps);
    expect(hpOf(gob)).toBe(15);
    expect(deps.chatLine).toHaveBeenCalledTimes(1);
    expect(deps.chatLine.mock.calls[0][0].html).toMatch(/Goblin 5 HP/);
    expect(combat.getFlag(MODULE, STAMP_FLAG)).toEqual({ "g1:m1": 1 });
  });
  it("heals a creature the moving giant now covers", async () => {
    const combat = combatOf(1);
    const giant = addGiant(combat, { x: 1000 });
    const gob = addCreature(combat, { x: 300 });
    await move(combat, giant, { x: 0, y: 0 }, depsOf());
    expect(hpOf(gob)).toBe(15);
  });
  it("a second event the same round heals nothing more, leaving and re-entering included; the next round heals again", async () => {
    const combat = combatOf(1);
    addGiant(combat);
    const gob = addCreature(combat, { x: 600 });
    const deps = depsOf();
    await move(combat, gob, { x: 300, y: 0 }, deps);
    await runAuraHealTurnStart(combat, gob, deps);
    await move(combat, gob, { x: 900, y: 0 }, deps);
    await move(combat, gob, { x: 300, y: 0 }, deps);
    expect(hpOf(gob)).toBe(15);
    combat.round = 2;
    await runAuraHealTurnStart(combat, gob, deps);
    expect(hpOf(gob)).toBe(20);
    expect(combat.getFlag(MODULE, STAMP_FLAG)).toEqual({ "g1:m1": 2 });
  });
  it("a creature that is already inside and moves within the aura is not 'entering'", async () => {
    const combat = combatOf(1);
    addGiant(combat);
    const gob = addCreature(combat, { x: 300 });
    await move(combat, gob, { x: 400, y: 0 }, depsOf());
    expect(hpOf(gob)).toBe(10);
  });
  it("two giants' cloaks each heal the same creature once per round (the per-cloak gate, a named limit)", async () => {
    const combat = combatOf(1);
    addGiant(combat, { id: "g1", x: 0 });
    addGiant(combat, { id: "g2", x: 0, y: 400 });
    const gob = addCreature(combat, { x: 600, y: 200 });
    await move(combat, gob, { x: 300, y: 200 }, depsOf());
    expect(hpOf(gob)).toBe(20);
  });
});

describe("starting a turn in the aura", () => {
  it("heals 5 and not a creature outside the 10 ft", async () => {
    const combat = combatOf(1);
    addGiant(combat);
    const near = addCreature(combat, { id: "n", x: 300 });
    const far = addCreature(combat, { id: "f", x: 700, name: "Far" });
    const deps = depsOf();
    await runAuraHealTurnStart(combat, near, deps);
    await runAuraHealTurnStart(combat, far, deps);
    expect(hpOf(near)).toBe(15);
    expect(hpOf(far)).toBe(10);
  });
  it("an inactive cloak heals nothing; a cloak whose text changed heals nothing", async () => {
    const combat = combatOf(1);
    addGiant(combat, { on: false });
    const gob = addCreature(combat, { x: 300 });
    await runAuraHealTurnStart(combat, gob, depsOf());
    expect(hpOf(gob)).toBe(10);
    const c2 = combatOf(1);
    addGiant(c2, { items: [cloak(ITEM_HTML.replace("5[healing", "9[healing"))] });
    const g2 = addCreature(c2, { x: 300 });
    const spy = vi.spyOn(console, "error").mockImplementation(() => {});
    await runAuraHealTurnStart(c2, g2, depsOf());
    spy.mockRestore();
    expect(hpOf(g2)).toBe(10);
  });
  it("heals a player character the same way", async () => {
    const combat = combatOf(1);
    addGiant(combat);
    const pc = addCreature(combat, { x: 300, type: "character", name: "Hero", hp: 4, max: 30 });
    await runAuraHealTurnStart(combat, pc, depsOf());
    expect(hpOf(pc)).toBe(9);
  });
  it("only the active GM client in a started module combat heals", async () => {
    const combat = combatOf(1);
    addGiant(combat);
    const gob = addCreature(combat, { x: 300 });
    await runAuraHealTurnStart(combat, gob, depsOf({ isActiveGm: () => false }));
    await runAuraHealTurnStart(combat, gob, depsOf({ isModuleCombat: () => false }));
    combat.started = false;
    await runAuraHealTurnStart(combat, gob, depsOf());
    expect(hpOf(gob)).toBe(10);
  });
});

describe("who is healed", () => {
  it("a tide giant is skipped by item, by slug and by compendium source, and a different giant is not", () => {
    const row = ROWS[0];
    expect(isExcluded(row, { items: [cloak()], slug: "x" })).toBe(true);
    expect(isExcluded(row, { items: [], slug: "tide-giant" })).toBe(true);
    expect(isExcluded(row, { items: [], slug: "renamed", _stats: { compendiumSource: "Compendium.pf2e.pathfinder-monster-core-2.Actor.9u9DrehHJk66ix5B" } })).toBe(true);
    expect(isExcluded(row, { items: [], slug: "cave-giant", _stats: { compendiumSource: "Compendium.pf2e.pathfinder-monster-core.Actor.zzzz" } })).toBe(false);
  });
  it("a second tide giant in the aura is not healed, a cave giant is", async () => {
    const combat = combatOf(1);
    addGiant(combat, { id: "g1" });
    const tide = addCreature(combat, { id: "tg", x: 300, name: "Tide Giant", slug: "tide-giant", items: [cloak()] });
    const cave = addCreature(combat, { id: "cg", x: 300, y: 100, name: "Cave Giant", slug: "cave-giant", traits: ["giant", "humanoid"] });
    const deps = depsOf();
    await runAuraHealTurnStart(combat, tide, deps);
    await runAuraHealTurnStart(combat, cave, deps);
    expect(hpOf(tide)).toBe(10);
    expect(hpOf(cave)).toBe(15);
  });
  it("a creature at full HP is a no-op and is not stamped", async () => {
    const combat = combatOf(1);
    addGiant(combat);
    const gob = addCreature(combat, { x: 300, hp: 20, max: 20 });
    const deps = depsOf();
    await runAuraHealTurnStart(combat, gob, deps);
    expect(deps.chatLine).not.toHaveBeenCalled();
    expect(combat.setFlag).not.toHaveBeenCalled();
    gob.actor.system.attributes.hp.value = 3;
    await runAuraHealTurnStart(combat, gob, deps);
    expect(hpOf(gob)).toBe(8);
  });
  it("healing is capped at max HP and the line names what was healed", async () => {
    const combat = combatOf(1);
    addGiant(combat);
    const gob = addCreature(combat, { x: 300, hp: 18, max: 20 });
    const deps = depsOf();
    await runAuraHealTurnStart(combat, gob, deps);
    expect(hpOf(gob)).toBe(20);
    expect(deps.chatLine.mock.calls[0][0].html).toMatch(/Goblin 2 HP/);
  });
  it("an undead creature is not healed: the GM is whispered once that round; a construct likewise", async () => {
    const combat = combatOf(1);
    addGiant(combat);
    const ghoul = addCreature(combat, { id: "u", x: 300, name: "Ghoul", traits: ["undead"], mode: "undead" });
    const golem = addCreature(combat, { id: "k", x: 300, y: 100, name: "Golem", traits: ["construct"], mode: "construct" });
    const deps = depsOf();
    await runAuraHealTurnStart(combat, ghoul, deps);
    await runAuraHealTurnStart(combat, ghoul, deps);
    await runAuraHealTurnStart(combat, golem, deps);
    expect(hpOf(ghoul)).toBe(10);
    expect(hpOf(golem)).toBe(10);
    expect(deps.chatLine).not.toHaveBeenCalled();
    expect(deps.whisperGm).toHaveBeenCalledTimes(2);
    expect(deps.whisperGm.mock.calls[0][0]).toMatch(/harms an undead creature/);
    expect(deps.whisperGm.mock.calls[1][0]).toMatch(/does not heal a construct/);
  });
  it("modeOfBeing alone decides (the system's own reading), and the traits do when it is unreadable", async () => {
    const combat = combatOf(1);
    addGiant(combat);
    const eidolonLike = addCreature(combat, { id: "e", x: 300, traits: [], mode: "undead", name: "Mode only" });
    const traitOnly = addCreature(combat, { id: "t", x: 300, y: 100, traits: ["undead"], name: "Trait only" });
    traitOnly.actor.modeOfBeing = undefined;
    const deps = depsOf();
    await runAuraHealTurnStart(combat, eidolonLike, deps);
    await runAuraHealTurnStart(combat, traitOnly, deps);
    expect(hpOf(eidolonLike)).toBe(10);
    expect(hpOf(traitOnly)).toBe(10);
    expect(deps.whisperGm).toHaveBeenCalledTimes(2);
  });
  it("a defeated creature is not healed", async () => {
    const combat = combatOf(1);
    addGiant(combat);
    const gob = addCreature(combat, { x: 300 });
    gob.isDefeated = true;
    await runAuraHealTurnStart(combat, gob, depsOf());
    expect(hpOf(gob)).toBe(10);
  });
});

describe("the stamp comes before the heal", () => {
  it("a heal that throws is not retried the same round", async () => {
    const combat = combatOf(1);
    addGiant(combat);
    const gob = addCreature(combat, { x: 300 });
    const spy = vi.spyOn(console, "error").mockImplementation(() => {});
    gob.actor.applyDamage = vi.fn(async () => { throw new Error("boom"); });
    const deps = depsOf();
    await runAuraHealTurnStart(combat, gob, deps);
    await runAuraHealTurnStart(combat, gob, deps);
    spy.mockRestore();
    expect(gob.actor.applyDamage).toHaveBeenCalledTimes(1);
    expect(combat.getFlag(MODULE, STAMP_FLAG)).toEqual({ "g1:m1": 1 });
  });
  it("a stamp that cannot be written means no heal", async () => {
    const combat = combatOf(1);
    addGiant(combat);
    const gob = addCreature(combat, { x: 300 });
    combat.setFlag = vi.fn(async () => { throw new Error("no write"); });
    const spy = vi.spyOn(console, "error").mockImplementation(() => {});
    await runAuraHealTurnStart(combat, gob, depsOf());
    spy.mockRestore();
    expect(hpOf(gob)).toBe(10);
  });
  it("a new combat starts with no stamps and old rounds are dropped on the next write", async () => {
    const combat = combatOf(1);
    addGiant(combat);
    const gob = addCreature(combat, { x: 300 });
    await runAuraHealTurnStart(combat, gob, depsOf());
    combat.round = 3;
    await runAuraHealTurnStart(combat, gob, depsOf());
    expect(combat.getFlag(MODULE, STAMP_FLAG)).toEqual({ "g1:m1": 3 });
    const other = addCreature(combat, { id: "m2", x: 300, y: 100, name: "Other" });
    combat.round = 4;
    await runAuraHealTurnStart(combat, other, depsOf());
    expect(combat.getFlag(MODULE, STAMP_FLAG)).toEqual({ "g1:m2": 4 });
    expect(combatOf(1).getFlag(MODULE, STAMP_FLAG)).toBeUndefined();
  });
});

describe("the call-throughs in npc-aura-enter-hooks.mjs", () => {
  const core = () => ({
    isActiveGmClient: () => true, isModuleCombat: () => true, auraCenterOf: (b) => b.token,
    pf2eDistanceFeet: (center, tok) => distanceFeet(center, tok), whisperGmContent: vi.fn(async () => {}),
  });
  const world = () => {
    const combat = combatOf(1);
    combat.scene = { id: "s1", grid: { size: 100, distance: 5 } };
    addGiant(combat);
    const gob = addCreature(combat, { x: 600 });
    gob.token.parent = combat.scene;
    globalThis.game = { combats: { contents: [combat] }, time: { worldTime: 1 } };
    globalThis.ChatMessage = { create: vi.fn(async () => {}) };
    setAuraEnterTable(null);
    return { combat, gob };
  };
  beforeEach(() => vi.spyOn(console, "error").mockImplementation(() => {}));
  afterEach(() => { delete globalThis.game; delete globalThis.ChatMessage; vi.restoreAllMocks(); });

  it("a token move through updateToken heals the creature that stepped into the aura", async () => {
    const { combat, gob } = world();
    rememberBeforeMove(gob.token, { x: 300 });
    gob.token.x = 300;
    await checkAuraEntry(gob.token, { x: 300 }, core());
    expect(hpOf(gob)).toBe(15);
    expect(globalThis.ChatMessage.create).toHaveBeenCalledTimes(1);
    expect(combat.getFlag(MODULE, STAMP_FLAG)).toEqual({ "g1:m1": 1 });
  });
  it("a turn change through updateCombat heals the creature whose turn began, once per round", async () => {
    const { combat, gob } = world();
    gob.token.x = 300;
    combat.combatant = gob;
    await runAuraEnterTurnEvents(combat, { turn: 1 }, core());
    await runAuraEnterTurnEvents(combat, { turn: 1 }, core());
    expect(hpOf(gob)).toBe(15);
  });
});

describe("every exit that heals nothing is traced once (console.info, behaviour unchanged)", () => {
  const lines = () => info.mock.calls.map((c) => String(c[0]));
  let info;
  beforeEach(() => { info = vi.spyOn(console, "info").mockImplementation(() => {}); });
  afterEach(() => info.mockRestore());

  it("names a closed gate, an empty table, an off cloak, a text that does not match, and no combatant for the token", async () => {
    const combat = combatOf(1);
    addGiant(combat, { on: false });
    const gob = addCreature(combat, { x: 300 });
    await runAuraHealTurnStart(combat, gob, depsOf({ isModuleCombat: () => false }));
    await runAuraHealTurnStart(combat, gob, depsOf());
    const c2 = combatOf(1);
    addGiant(c2, { items: [cloak(ITEM_HTML.replace("5[healing", "9[healing"))] });
    const g2 = addCreature(c2, { x: 300 });
    const spy = vi.spyOn(console, "error").mockImplementation(() => {});
    await runAuraHealTurnStart(c2, g2, depsOf());
    spy.mockRestore();
    setAuraHealTable([]);
    await runAuraHealTurnStart(combat, gob, depsOf());
    setAuraHealTable(ROWS);
    await runAuraHealEnter(combat, { id: "ghost", x: 0, y: 0 }, { x: 0, y: 0 }, depsOf());
    const out = lines().join("\n");
    expect(out).toMatch(/gate closed \(started true, active GM true, module combat false\)/);
    expect(out).toMatch(/Tide Giant's Cloak of High Tide is off \(roll option undefined\)/);
    expect(out).toMatch(/does not match the row \(live text hash [0-9a-f]{14}, row 183293fe8c2972\)/);
    expect(out).toMatch(/the aura-heal table is empty/);
    expect(out).toMatch(/token ghost has no combatant/);
    expect(out).toMatch(/no active heal aura/);
    expect(lines().length).toBe(new Set(lines()).size);
  });
  it("names a creature that reads as outside after a move (the document may still hold the old square) with its positions, once", async () => {
    const combat = combatOf(1);
    addGiant(combat);
    const gob = addCreature(combat, { x: 600 });
    const deps = depsOf();
    await runAuraHealEnter(combat, gob.token, { x: 600, y: 0 }, deps); // the document still holds the old square
    await runAuraHealEnter(combat, gob.token, { x: 600, y: 0 }, deps);
    const hit = lines().filter((l) => l.includes("reads as OUTSIDE"));
    expect(hit).toHaveLength(1);
    expect(hit[0]).toMatch(/Goblin read at x 600, y 0 \(document x 600, y 0\), Tide Giant at x 0, y 0, before x 600, y 0/);
    expect(hpOf(gob)).toBe(10);
  });
  it("names a creature that was already inside, one at full HP, and one already healed this round", async () => {
    const combat = combatOf(1);
    addGiant(combat);
    const inside = addCreature(combat, { id: "in", x: 300, name: "Inside" });
    await move(combat, inside, { x: 400, y: 0 }, depsOf());
    const full = addCreature(combat, { id: "fu", x: 300, y: 100, hp: 20, max: 20, name: "Full" });
    await runAuraHealTurnStart(combat, full, depsOf());
    const gob = addCreature(combat, { id: "hl", x: 300, y: 200, name: "Healed" });
    await runAuraHealTurnStart(combat, gob, depsOf());
    await runAuraHealTurnStart(combat, gob, depsOf());
    const out = lines().join("\n");
    expect(out).toMatch(/Inside was already inside Tide Giant's aura before the move/);
    expect(out).toMatch(/Full is at full HP \(20\/20\)/);
    expect(out).toMatch(/Healed already healed by Tide Giant in round 1/);
  });
});

// #3815 live fail on 574: v14 fires updateToken at the START of a move and the token DOCUMENT keeps its old square until the animation lands
// (token-destination.mjs); the destination is only in the payload. So the entry check must read the mover's destination, not the document.
describe("a move whose document still holds the old square (the live shape: the payload carries x/y)", () => {
  beforeEach(() => clearArrivals());
  afterEach(() => clearArrivals());
  const stage = (over = {}) => {
    const combat = combatOf(1);
    const giant = addGiant(combat);
    const gob = addCreature(combat, { x: 600, hp: 40, max: 100, ...over });
    return { combat, giant, gob };
  };
  it("heals a creature whose payload destination is inside the aura while the document is still outside", async () => {
    const { combat, gob } = stage();
    const deps = depsOf();
    const before = { x: gob.token.x, y: gob.token.y }; // the document is NOT moved
    noteArrival(gob.token, { x: 300, y: 0 });
    await runAuraHealEnter(combat, gob.token, before, deps);
    expect(hpOf(gob)).toBe(45);
    expect(combat.getFlag(MODULE, STAMP_FLAG)).toEqual({ "g1:m1": 1 });
  });
  it("reads the destination from a v14 _movement payload too, and a move that stays outside heals nothing", async () => {
    const { combat, gob } = stage();
    const deps = depsOf();
    noteArrival(gob.token, { _movement: { m1: { destination: { x: 300, y: 0 } } } });
    await runAuraHealEnter(combat, gob.token, { x: 600, y: 0 }, deps);
    expect(hpOf(gob)).toBe(45);
    const s2 = stage();
    noteArrival(s2.gob.token, { x: 500, y: 0 });
    await runAuraHealEnter(s2.combat, s2.gob.token, { x: 600, y: 0 }, depsOf());
    expect(hpOf(s2.gob)).toBe(40);
  });
  it("a vertical move: the y of the destination counts too", async () => {
    const { combat, gob } = stage({ x: 0, y: 600 });
    noteArrival(gob.token, { x: 0, y: 300 });
    await runAuraHealEnter(combat, gob.token, { x: 0, y: 600 }, depsOf());
    expect(hpOf(gob)).toBe(45);
  });
  it("a moving giant whose document still holds the old square heals the creature its destination now covers", async () => {
    const combat = combatOf(1);
    const giant = addGiant(combat, { x: 1000 });
    const gob = addCreature(combat, { x: 300, hp: 40, max: 100 });
    noteArrival(giant.token, { x: 0, y: 0 });
    await runAuraHealEnter(combat, giant.token, { x: 1000, y: 0 }, depsOf());
    expect(hpOf(gob)).toBe(45);
  });
  it("the production path: preUpdateToken then updateToken with a payload while the document is old", async () => {
    const { combat, gob } = stage();
    combat.scene = { id: "s1", grid: { size: 100, distance: 5 } };
    gob.token.parent = combat.scene;
    globalThis.game = { combats: { contents: [combat] }, time: { worldTime: 1 } };
    globalThis.ChatMessage = { create: vi.fn(async () => {}) };
    setAuraEnterTable(null);
    const coreBag = { isActiveGmClient: () => true, isModuleCombat: () => true, auraCenterOf: (b) => b.token, pf2eDistanceFeet: (c, t) => distanceFeet(c, t), whisperGmContent: vi.fn(async () => {}) };
    const err = vi.spyOn(console, "error").mockImplementation(() => {});
    rememberBeforeMove(gob.token, { x: 300 });
    await checkAuraEntry(gob.token, { x: 300, y: 0 }, coreBag); // the document keeps x 600
    err.mockRestore();
    delete globalThis.game; delete globalThis.ChatMessage;
    expect(gob.token.x).toBe(600);
    expect(hpOf(gob)).toBe(45);
  });
  it("a creature at FULL HP leaves one 'full HP' trace line and is not stamped", async () => {
    const info = vi.spyOn(console, "info").mockImplementation(() => {});
    const { combat, gob } = stage({ hp: 100, max: 100 });
    noteArrival(gob.token, { x: 300, y: 0 });
    const deps = depsOf();
    await runAuraHealEnter(combat, gob.token, { x: 600, y: 0 }, deps);
    const lines = info.mock.calls.map((c) => String(c[0])).filter((l) => l.includes("full HP"));
    info.mockRestore();
    expect(lines).toHaveLength(1);
    expect(lines[0]).toMatch(/Goblin is at full HP \(100\/100\)/);
    expect(combat.setFlag).not.toHaveBeenCalled();
    expect(hpOf(gob)).toBe(100);
  });
});
