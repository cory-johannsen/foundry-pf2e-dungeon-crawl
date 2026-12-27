import { readFileSync } from "node:fs";
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { onTemplateCreated, registerGuardianDefenseHooks, resetWhisperDedupe } from "../scripts/guardian-defenses.mjs";
import { computeNpcSelfEntries, executeNpcSelfCandidate, computeAreaMoveEntries, resolveAllyBuffTargets, resolveHearCommandTargets } from "../scripts/dungeon-combat.mjs";
import { triggerTrap, setTrapSaveCover } from "../scripts/trap-combat.mjs";
import { validateAllyAreaTable, setAllyAreaTable, descriptorFromEntry } from "../scripts/npc-ally-area-table.mjs";
import { setFireTable } from "../scripts/npc-fire-abilities.mjs";
import { parseSelfAbility } from "../scripts/npc-self-parse.mjs";
import { Collection } from "./helpers/pf2e-statistics.mjs";
import { guardianWorld, fakeHooks, installFoundry, GUARDIAN_BOND } from "./helpers/guardian-world.mjs";
import { installGlobals, makeCombatant, MODULE_ID, G } from "./helpers/feat-execution-fixture.mjs";
import { TABLE, fontItem, selfWorld, saveFoe, installDamageRoll } from "./helpers/totum-font-fixture.mjs";

// #2857 (#2360 follow-up). Pack text (pf2e 8.7.2), Chakanaj Bond with Host (Tattoo and Thorn Guardian say the same with "ward"): "Area effects apply to
// both the chakanaj and the host, as normal for an area of effect." The guardian "occupies the same space as its host and moves with its host".
// Every area path, decided: INCLUDED (new): foeAreaDamage (Manipulate Flames), the Elemental Eruption of Overflowing Tide (the damage and the save);
// a player-placed MeasuredTemplate whispers the GM. PINNED (already included): the trap area scan, the area-move scans (Hurricane Blast, Entangling Rune,
// Solidify Mist), the ally-buff area and the hear-command pool (combatantAllies keeps the hidden guardian). NOT moved: the Overflowing Tide PUSH
// (the guardian travels with its host). Live shapes: scene.tokens a Collection, hidden bonded guardian token on the host's square, bond flag behind getFlag.
const load = (rel) => JSON.parse(readFileSync(new URL(`../${rel}`, import.meta.url), "utf8"));

/** Marks `guardian` (a combatant) as a hidden bonded guardian of `host` and gives the scene its tokens Collection. */
function bondPair(scene, host, guardian, { state = "bonded" } = {}) {
  const flagsOf = (c, flags) => { c.actor.getFlag = (m, k) => (m === MODULE_ID ? flags[k] : undefined); };
  for (const c of [host, guardian]) { c.token.id = `t-${c.id}`; c.tokenId = c.token.id; c.token.actor = c.actor; c.token.hidden = false; c.token.parent = scene; c.token.getFlag ??= () => undefined; flagsOf(c, {}); }
  guardian.token.hidden = state === "bonded";
  flagsOf(guardian, { bond: GUARDIAN_BOND(host.token.id, state) });
  return [host, guardian];
}
const withTokens = (scene, members) => { scene.tokens = new Collection(members.map((c) => [c.token.id, c.token])); };

describe("foeAreaDamage (Manipulate Flames): the guardian is judged like any foe in the area", () => {
  const SLICE = load("tests/fixtures/npc-fire-abilities-slice.json").entries;
  let applied;
  beforeEach(() => {
    installGlobals();
    setFireTable(TABLE);
    applied = [];
    globalThis.game.users = { activeGM: { isSelf: true } };
    globalThis.CONFIG.Dice.rolls = [class DamageRoll { constructor(f) { this.formula = f; } async evaluate() { this.total = 17; return this; } async toMessage() {} }];
  });
  afterEach(() => setFireTable(null));
  const persistent = (type) => [{ slug: "persistent-damage", system: { persistent: { damageType: type } } }];
  function foe(id, squares, conditions) {
    const actor = {
      id, uuid: `Actor.${id}`, type: "npc", flags: {}, items: [], conditions: [], itemTypes: { effect: [], condition: conditions },
      system: { attributes: { hp: { value: 50, max: 50 } }, traits: { value: [] } },
      applyDamage: vi.fn(async ({ damage }) => { applied.push({ id, formula: damage.formula }); }),
    };
    return { id, name: id, isDefeated: false, actor, token: { x: squares * 100, y: 0, width: 1, height: 1, disposition: 1, uuid: `Token.${id}` } };
  }
  function world({ hostFire = true, guardianFire = true } = {}) {
    const item = { ...structuredClone(SLICE.find((e) => e.name === "Manipulate Flames").item), id: "mf1", uuid: "Actor.a1.Item.mf1", type: "action", toMessage: vi.fn(async () => {}), update: vi.fn(async () => {}) };
    item.slug = item.system?.slug ?? null;
    const host = foe("host", 6, hostFire ? persistent("fire") : []);
    const guardian = foe("guard", 6, guardianFire ? persistent("fire") : []);
    const items = [item];
    const actor = { id: "a1", uuid: "Actor.a1", type: "npc", flags: {}, items, conditions: [], itemTypes: { action: items, effect: [] }, system: { attributes: { hp: { value: 100, max: 100 } }, traits: { value: [] }, actions: [] }, createEmbeddedDocuments: vi.fn(async () => []) };
    actor.items.get = (id) => items.find((i) => i.id === id);
    const npc = { id: "c1", name: "Ravener", isDefeated: false, actor, token: { id: "t-npc", x: 0, y: 0, width: 1, height: 1, disposition: -1, uuid: "Token.t1" } };
    const flags = { agentTurnState: { combatantId: "c1", round: 2, turn: 0, mapIncrement: 0, actionsRemaining: 3, lastAction: null }, creatureEvents: { c1: { current: [], previous: [], heldHpAtTurnEnd: {} } } };
    const scene = { id: "scene1", grid: { size: 100, distance: 5 }, createEmbeddedDocuments: vi.fn(async () => []), deleteEmbeddedDocuments: vi.fn(async () => {}) };
    globalThis.game.scenes = { viewed: { id: "scene1" } };
    const combat = { id: "combat1", round: 2, turn: 0, scene, combatants: [npc, host, guardian], getFlag: (_m, k) => flags[k], setFlag: vi.fn(async (_m, k, v) => { flags[k] = v; }), unsetFlag: vi.fn(async () => {}) };
    combat.turns = combat.combatants;
    bondPair(scene, host, guardian);
    withTokens(scene, [host, guardian]);
    return { combat, npc, items };
  }
  const offered = async (w) => (await computeNpcSelfEntries(w.combat, w.npc, 3)).filter((e) => e.family === "foeAreaDamage");
  const candidateOf = (w, entry) => ({ type: "npcSelf", family: "foeAreaDamage", itemId: w.items[0].id, targetId: null, affectedIds: entry?.affectedIds ?? [] });

  it("a host taking persistent fire brings its hidden guardian that is also burning: both are offered and both take the damage", async () => {
    const w = world();
    const [entry] = await offered(w);
    expect(entry.affectedIds).toEqual(["host", "guard"]);
    await executeNpcSelfCandidate(w.combat, w.npc, candidateOf(w, entry));
    expect(applied.map((a) => a.id)).toEqual(["host", "guard"]);
  });
  it("a guardian with no persistent fire is NOT a target (the persistent-fire filter judges it), the host still is", async () => {
    const w = world({ guardianFire: false });
    const [entry] = await offered(w);
    expect(entry.affectedIds).toEqual(["host"]);
    await executeNpcSelfCandidate(w.combat, w.npc, candidateOf(w, entry));
    expect(applied.map((a) => a.id)).toEqual(["host"]);
  });
  it("a burning guardian whose host is not burning is not missed (judged on its own fire)", async () => {
    const [entry] = await offered(world({ hostFire: false }));
    expect(entry.affectedIds).toEqual(["guard"]);
  });
});

describe("Overflowing Tide: the Eruption's save and damage include the guardian, the push moves the host only", () => {
  let applied;
  const WATER = ["elemental-attunement:water"];
  beforeEach(() => {
    installGlobals();
    installDamageRoll();
    setFireTable(TABLE);
    applied = [];
    globalThis.game.settings = { get: (_m, key) => (key === "movementStepDelayMs" ? 0 : undefined) };
  });
  afterEach(() => setFireTable(null));
  function world({ state = "bonded" } = {}) {
    const host = saveFoe("host", 2, 1, { outcome: "failure", applied });
    const guardian = saveFoe("guard", 2, 1, { outcome: "failure", applied });
    const w = selfWorld({ items: [fontItem("Overflowing Tide", "ot1"), fontItem("Elemental Eruption", "eru1")], foes: [host, guardian], options: WATER });
    bondPair(w.combat.scene, host, guardian, { state });
    withTokens(w.combat.scene, [host, guardian]);
    return { ...w, host, guardian };
  }
  const offered = async (w) => (await computeNpcSelfEntries(w.combat, w.mover, 3)).filter((e) => e.family === "eruptionPush");
  const use = async (w) => {
    const [entry] = await offered(w);
    return { entry, out: await executeNpcSelfCandidate(w.combat, w.mover, { type: "npcSelf", family: "eruptionPush", itemId: "ot1", targetId: null, affectedIds: entry?.affectedIds ?? [] }) };
  };
  it("the offer lists the host and its guardian", async () => {
    expect((await offered(world()))[0].affectedIds).toEqual(["host", "guard"]);
  });
  it("both roll the Reflex save and take the damage; only the host is pushed (20 feet), the guardian token never moves", async () => {
    const w = world();
    await use(w);
    expect(w.host.actor.saves.reflex.roll).toHaveBeenCalledTimes(1);
    expect(w.guardian.actor.saves.reflex.roll).toHaveBeenCalledTimes(1);
    expect(applied.map((a) => a.id).sort()).toEqual(["guard", "host"]);
    expect(w.host.token.x).toBe(6 * G);
    expect(w.guardian.token.x).toBe(2 * G);
  });
  it("a FREE (visible) guardian is an ordinary creature: damaged and pushed on its own", async () => {
    const w = world({ state: "free" });
    await use(w);
    expect(w.guardian.token.x).toBeGreaterThan(2 * G); // moved on its own (stopped short of the host's new square)
    expect(applied.map((a) => a.id).sort()).toEqual(["guard", "host"]);
  });
  it("with no bonded guardian nothing changes: the host alone is rolled and pushed", async () => {
    const host = saveFoe("host", 2, 1, { outcome: "failure", applied });
    const w = selfWorld({ items: [fontItem("Overflowing Tide", "ot1"), fontItem("Elemental Eruption", "eru1")], foes: [host], options: WATER });
    bondPair(w.combat.scene, host, saveFoe("other", 9, 9, { applied }), { state: "free" });
    withTokens(w.combat.scene, [host]);
    await use({ ...w });
    expect(applied.map((a) => a.id)).toEqual(["host"]);
    expect(host.token.x).toBe(6 * G);
  });
});

describe("pinned: the trap area scan already includes the hidden guardian", () => {
  const AREA_DESC = `<p><strong>Effect</strong> Steam erupts, dealing @Damage[3d6[fire]] (@Check[reflex|dc:24|basic]) to all creatures within 15 feet.</p>`;
  const actor = (id) => ({ id, name: id, saves: { reflex: { roll: vi.fn(async () => ({ degreeOfSuccess: 2 })) } }, applyDamage: vi.fn(async () => {}) });
  const tok = (a, gx, id, extra = {}) => ({ id, actor: a, x: gx * 100, y: 0, width: 1, height: 1, object: { id: `obj-${id}` }, ...extra });
  beforeEach(() => {
    globalThis.game = { user: { update: vi.fn(async () => {}), flags: {} }, messages: { contents: [] }, i18n: { format: (k) => k } };
    globalThis.ChatMessage = { create: vi.fn(async () => {}), getWhisperRecipients: vi.fn(() => []), getSpeaker: vi.fn(() => ({})) };
    globalThis.CONST = { WALL_MOVEMENT_TYPES: { NONE: 0, NORMAL: 20 }, WALL_DOOR_TYPES: { NONE: 0, DOOR: 1 }, WALL_DOOR_STATES: { CLOSED: 0, OPEN: 1 } };
    class DamageRoll { constructor(f) { this.formula = f; this.total = 5; this.toMessage = vi.fn(async () => {}); } async evaluate() { return this; } alter() { return this; } }
    globalThis.CONFIG = { Dice: { rolls: [DamageRoll] } };
    setTrapSaveCover(null);
  });
  it("the host's token and its hidden bonded guardian token (same square) both save and take the damage", async () => {
    const h = actor("host");
    const g = actor("guard");
    g.getFlag = (m, k) => (m === MODULE_ID && k === "bond" ? GUARDIAN_BOND("tok-host") : undefined);
    const hz = tok({ id: "hz" }, 0, "hz");
    const scene = { grid: { size: 100, distance: 5 }, tokens: [hz, tok(h, 1, "tok-host"), tok(g, 1, "tok-guard", { hidden: true })], walls: { contents: [] } };
    const hazard = { id: "h", name: "Trap", system: { actions: [] }, getFlag: () => undefined, setFlag: vi.fn(), items: [{ type: "action", name: "Steam", system: { description: { value: AREA_DESC } } }] };
    await triggerTrap(hazard, { actor: h, token: {} }, { hazardToken: hz, scene });
    expect(h.saves.reflex.roll).toHaveBeenCalledTimes(1);
    expect(g.saves.reflex.roll).toHaveBeenCalledTimes(1);
    expect(g.applyDamage).toHaveBeenCalledTimes(1);
  });
});

describe("pinned: the area-move scans (Entangling Rune and Solidify Mist hold a creature, they do not move it: the hidden guardian is included)", () => {
  const { entries: slice } = load("tests/fixtures/npc-save-ability-slice.json");
  const item = (actorName, name, id, over = {}) => {
    const e = slice.find((x) => x.actor === actorName && x.name === name);
    return { id, name, slug: name.toLowerCase().replace(/\s+/g, "-"), type: "action", system: { ...e.item.system, ...over }, update: vi.fn(async () => {}) };
  };
  const mk = ({ id, gx, gy, disposition, traits = [], size = "med", items = [] }) => ({
    id, name: id, isDefeated: false,
    token: { x: gx * G, y: gy * G, width: size === "lg" ? 2 : 1, height: size === "lg" ? 2 : 1, disposition, getFlag: () => undefined, hidden: false },
    getFlag: () => undefined,
    actor: { type: "npc", itemTypes: { action: items }, system: { traits: { value: traits, size: { value: size } }, actions: [] }, getFlag: () => undefined },
  });
  function board(source, hostAt) {
    const host = mk({ id: "host", gx: hostAt[0], gy: hostAt[1], disposition: 1 });
    const guardian = mk({ id: "guard", gx: hostAt[0], gy: hostAt[1], disposition: 1 });
    const scene = { id: "s", grid: { size: G, distance: 5 }, width: 30 * G, height: 30 * G, walls: { contents: [] }, regions: [], tokens: [] };
    const combat = { id: "c", round: 1, turn: 0, combatants: [source, host, guardian], getFlag: () => undefined, scene };
    bondPair(scene, host, guardian);
    withTokens(scene, [host, guardian]);
    return combat;
  }
  beforeEach(() => {
    globalThis.game = { time: { worldTime: 0 } };
    globalThis.CONST = { WALL_MOVEMENT_TYPES: { NONE: 0, NORMAL: 20 }, WALL_DOOR_TYPES: { NONE: 0, DOOR: 1, SECRET: 2 }, WALL_DOOR_STATES: { CLOSED: 0, OPEN: 1, LOCKED: 2 } };
    vi.spyOn(console, "warn").mockImplementation(() => {});
  });
  it("Hurricane Blast: the guardian is NOT in the move set (it moves with its host, #2857 follow-up; tests/area-move-hidden-guardian.test.mjs)", () => {
    const djinni = mk({ id: "djinni", gx: 10, gy: 10, disposition: -1, size: "lg", traits: ["air", "elemental"], items: [item("Djinni", "Hurricane Blast", "hb1", { frequency: { value: 1, max: 1, per: "round" } })] });
    const combat = board(djinni, [12, 10]);
    const [entry] = computeAreaMoveEntries(combat, djinni, 3);
    expect(entry.affectedIds).toEqual(["host"]);
  });
  it("Entangling Rune: the burst around the host catches the guardian", () => {
    const rune = mk({ id: "dragon", gx: 10, gy: 10, disposition: -1, size: "lg", traits: ["dragon"], items: [item("Rune Dragon (Adult)", "Entangling Rune", "er1")] });
    const combat = board(rune, [12, 10]);
    const entry = computeAreaMoveEntries(combat, rune, 3).find((e) => e.type === "entanglingRune");
    expect(entry?.affectedIds.sort()).toEqual(["guard", "host"]);
  });
  it("Solidify Mist: both are Medium creatures in the cloud", () => {
    const mist = mk({ id: "stalker", gx: 10, gy: 10, disposition: -1, traits: ["mist"], items: [item("Mist Stalker", "Solidify Mist", "sm1")] });
    const combat = board(mist, [11, 10]);
    const entry = computeAreaMoveEntries(combat, mist, 3).find((e) => e.type === "solidifyMist");
    expect(entry?.affectedIds.sort()).toEqual(["guard", "host"]);
  });
});

describe("pinned: ally-buff areas and the hear-command pool already reach the hidden guardian", () => {
  it("an allyEffectArea (Dire Warning) resolves to the host and its guardian beside the user", () => {
    installGlobals();
    const area = load("tests/fixtures/npc-ally-area-slice.json");
    const table = validateAllyAreaTable(load("data/npc-ally-area-effects.json")).entries;
    setAllyAreaTable(table);
    const DIRE = "0a76193ab204bf";
    const f = area.entries.find((x) => x.descriptionHash === DIRE);
    const item = { ...structuredClone(f.item), id: "ab1", slug: null, uuid: "Actor.npc.Item.ab1", getOriginData: () => ({ rollOptions: [] }) };
    const mkAlly = (id, gx) => {
      const c = makeCombatant({ id, gx, gy: 1, disposition: -1 });
      c.actor.system.traits.value = ["orc"];
      c.actor.system.details = { level: { value: 1 }, languages: { value: ["common"] } };
      c.actor.system.attributes.hp = { value: 10, max: 20, temp: 0 };
      c.actor.attributes.immunities = [];
      c.actor.conditions = [];
      return c;
    };
    const npc = mkAlly("npc", 1);
    const host = mkAlly("host", 3);
    const guardian = mkAlly("guard", 3);
    const scene = { id: "s", grid: { size: 100, distance: 5 }, walls: { contents: [] } };
    const combat = { id: "c", round: 1, turn: 0, scene, combatants: [npc, host, guardian], getFlag: () => undefined };
    bondPair(scene, host, guardian);
    withTokens(scene, [host, guardian]);
    const entry = table.find((e) => e.descriptionHash === DIRE);
    const ids = resolveAllyBuffTargets(combat, npc, descriptorFromEntry(entry, item), item, "effect-dire-warning").map((c) => c.id);
    expect(ids).toEqual(expect.arrayContaining(["host", "guard"]));
    setAllyAreaTable(null);
  });
  it("a hear-command (Bellowing Command) pool keeps the hidden guardian, and its own filters still judge it (a non-ogre guardian is out)", () => {
    const fx = load("tests/fixtures/npc-hear-command-items.json");
    const bellowing = { ...structuredClone(fx.bellowing.item), id: "bc1", uuid: "Actor.boss.Item.bc1", slug: "bellowing-command" };
    globalThis.CONST = { WALL_MOVEMENT_TYPES: { NONE: 0, NORMAL: 20 }, WALL_DOOR_TYPES: { NONE: 0, DOOR: 1, SECRET: 2 }, WALL_DOOR_STATES: { CLOSED: 0, OPEN: 1, LOCKED: 2 } };
    globalThis.game = { time: { worldTime: 1000 } };
    const actorOf = (traits) => ({ type: "npc", name: "x", items: [], itemTypes: { action: [], effect: [], melee: [] }, conditions: [], flags: {}, traits: new Set(traits), system: { traits: { value: traits }, details: { level: { value: 1 }, languages: { value: ["common", "jotun"], details: "" } }, attributes: { hp: { value: 10, max: 10 } } } });
    const at = (gx) => ({ x: gx * 100, y: 0, width: 1, height: 1, disposition: -1 });
    const mate = (id, gx, traits) => ({ id, name: id, actor: actorOf(traits), isDefeated: false, token: at(gx) });
    const boss = { id: "cmd", name: "cmd", actor: actorOf(["giant", "humanoid"]), token: at(0), isDefeated: false };
    const host = mate("host", 2, ["giant", "humanoid", "ogre"]);
    const guardian = mate("guard", 2, ["ogre", "construct"]);
    const scene = { grid: { size: 100, distance: 5 }, walls: { contents: [] } };
    const combat = { round: 1, scene, combatants: [boss, host, guardian], getFlag: () => undefined };
    bondPair(scene, host, guardian);
    withTokens(scene, [host, guardian]);
    const ids = resolveHearCommandTargets(combat, boss, parseSelfAbility(bellowing)).map((c) => c.id);
    expect(ids).toEqual(["host", "guard"]);
  });
});

describe("a placed MeasuredTemplate over a bonded host whispers the GM once", () => {
  let whispers;
  beforeEach(() => {
    resetWhisperDedupe();
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-12-27T10:00:00Z"));
  });
  afterEach(() => vi.useRealTimers());
  const board = () => {
    const w = guardianWorld();
    whispers = installFoundry({ scenes: [w.scene] });
    globalThis.game.users.get = (id) => ({ id, isGM: id === "gm1" });
    return w;
  };
  // the module's own live template shape: canvas.templates.get(id).shape.contains(dx, dy) in template-local pixels (combat-leaves.mjs computeAreaPlacements)
  const over = (w, { id = "mt1", radiusFt = 20, at = { x: 50, y: 50 } } = {}) => {
    const radius = (radiusFt / 5) * 100;
    globalThis.canvas = { templates: { get: () => ({ shape: { contains: (dx, dy) => Math.hypot(dx, dy) <= radius } }) } };
    return { id, x: at.x, y: at.y, t: "circle", distance: radiusFt, parent: w.scene };
  };
  it("a player's template over the host: one whisper naming the host and the guardian; a second within 10 seconds is deduped", async () => {
    const w = board();
    const tpl = over(w);
    await onTemplateCreated(tpl, {}, "player1");
    expect(whispers).toHaveLength(1);
    expect(whispers[0].content).toMatch(/Chakanaj/);
    expect(whispers[0].content).toMatch(/Host/);
    await onTemplateCreated(tpl, {}, "player1");
    expect(whispers).toHaveLength(1);
    vi.advanceTimersByTime(11000);
    await onTemplateCreated(tpl, {}, "player1");
    expect(whispers).toHaveLength(2);
  });
  it("a GM-placed template, a template away from the host, no bonded guardian, a non-GM client and a bad payload do nothing", async () => {
    const w = board();
    await onTemplateCreated(over(w), {}, "gm1");
    await onTemplateCreated(over(w, { at: { x: 2000, y: 2000 }, radiusFt: 5 }), {}, "player1");
    await onTemplateCreated(null, {}, "player1");
    await onTemplateCreated({ id: "x", x: 0, y: 0, parent: null }, {}, "player1");
    globalThis.game.users.activeGM.isSelf = false;
    await onTemplateCreated(over(w), {}, "player1");
    expect(whispers).toHaveLength(0);
    const free = guardianWorld({ state: "free" });
    installFoundry({ scenes: [free.scene] });
    globalThis.game.users.get = () => ({ isGM: false });
    await onTemplateCreated(over(free), {}, "player1");
    expect(globalThis.ChatMessage.create).not.toHaveBeenCalled();
  });
  it("a template with no readable canvas shape is not guessed at: no whisper, no throw", async () => {
    const w = board();
    globalThis.canvas = { templates: { get: () => undefined } };
    await expect(onTemplateCreated({ id: "mt9", x: 50, y: 50, parent: w.scene }, {}, "player1")).resolves.toBeUndefined();
    expect(whispers).toHaveLength(0);
  });
  it("registerGuardianDefenseHooks registers createMeasuredTemplate beside createRegion", () => {
    const hooks = fakeHooks();
    registerGuardianDefenseHooks(hooks);
    expect([...hooks.handlers.keys()]).toEqual(expect.arrayContaining(["createRegion", "createMeasuredTemplate"]));
  });
});
