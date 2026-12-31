import { readFileSync } from "node:fs";
import { areaDamageOptionsFor } from "../scripts/area-damage-option.mjs";
import { describe, it, expect, vi } from "vitest";
import { hazardTurn, validateRoutineTable, routineFor } from "../scripts/hazard-turn.mjs";
import { validateRoomStep, roomRowProblems, applyLavaTurnStart, roomStepsProblems, roomStepsUnwired } from "../scripts/hazard-routine-room.mjs";
import { playHazardLavaTurnStart } from "../scripts/hazard-turn-runtime.mjs";
import { setHazardSaveCore } from "../scripts/hazard-turn-runtime.mjs";
import { readRoomState, readSinkSteps } from "../scripts/hazard-room-state.mjs";
import { createRemainingAir } from "../scripts/save-outcome-effects.mjs";
import { descriptionHash } from "../scripts/npc-prose-table.mjs";
import { checkPf2eDataDir, requirePf2eDataDir } from "../tools/lib/pf2e-data-dir.mjs";

// #3448 capability E: room state across rounds (Drowning Pit, Lava Flume Tube, Quicksand) through the real hazardTurn -> runRoutine path.
// Live shapes (hazard-area.mjs, hazard-room-state.mjs, hazard-turn-move.test.mjs): the hazard actor is `type: "hazard"`, `system.details.isComplex`,
// `system.details.routine` HTML, the module's flags read with getFlag(scope, key) / written with setFlag (never a diff: v14 unsetFlag is a
// ForcedDeletion there); a Combatant carries `token` (a TokenDocument: numeric x/y in pixels, width/height in squares, elevation in feet) and
// `actor` (traits a Set, itemTypes.effect and items.contents for the Remaining Air seam); the room is a scene Tile flagged dungeonRoomBuilt.
const SCOPE = "pf2e-dungeon-crawl";
const table = JSON.parse(readFileSync(new URL("../data/hazard-routines.json", import.meta.url), "utf8"));
const SHIPPED = Object.fromEntries(table.entries.map((e) => [e.name, e]));
const textOf = (name) => `<p>(test text of ${name})</p>`;
const rowFor = (name) => { const t = textOf(name), h = descriptionHash(t); return { ...structuredClone(SHIPPED[name]), descriptionHash: h, fixture: { name, descriptionHash: h } }; };

const hazardActor = (name, flags = {}) => {
  const store = { ...flags };
  return { id: `a-${name}`, name, type: "hazard", system: { details: { isComplex: true, routine: textOf(name) } }, getFlag: vi.fn((s, k) => (s === SCOPE ? store[k] : undefined)), setFlag: vi.fn(async (s, k, v) => { store[k] = v; }), _store: store };
};
const mkToken = (id, x, y, w = 1, h = 1, elevation = 0) => ({ id, x, y, width: w, height: h, elevation, update: vi.fn() });
const mkHazard = (name, { flags = {}, x = 400, y = 400, w = 1, h = 1 } = {}) => ({ id: "hz", name, actor: hazardActor(name, flags), token: mkToken(`tok-${name}`, x, y, w, h), isDefeated: false, getFlag: (s, k) => (s === SCOPE && k === "hazardCombatant" ? true : undefined) });
const mkActor = (id, { aquatic = false, noBreath = false } = {}) => ({
  id: `a-${id}`, name: id, type: "character", traits: new Set(aquatic ? ["aquatic"] : ["humanoid"]), system: { traits: { value: aquatic ? ["aquatic"] : ["humanoid"] }, attributes: { immunities: noBreath ? [{ type: "suffocation" }] : [] } },
  items: { contents: [] }, itemTypes: { effect: [] }, increaseCondition: vi.fn(async () => {}), hasCondition: vi.fn(() => false),
});
const mkCreature = (id, x, y, opts = {}) => ({ id, name: id, actor: mkActor(id, opts), token: mkToken(`tok-${id}`, x, y, 1, 1, opts.elevation ?? 0), isDefeated: false, getFlag: () => undefined });
const roomTile = { id: "room", x: 0, y: 0, width: 1000, height: 1000, getFlag: (m, k) => (m === SCOPE && k === "dungeonRoomBuilt" ? "r1" : undefined), flags: { [SCOPE]: { dungeonRoomBuilt: "r1" } } };
const mkCombat = (combatants, tiles = [roomTile]) => ({ id: "cb", round: 1, turn: 0, scene: { id: "sc", grid: { size: 100, distance: 5 }, walls: { contents: [] }, tokens: { contents: combatants.map((c) => c.token) }, tiles: { contents: tiles } }, combatants: { contents: combatants } });
const saveCore = (outcome = "failure") => ({
  rollSave: vi.fn(async () => outcome), applyDegree: vi.fn(async () => "no effect"), applyBasicSaveDamage: vi.fn(async () => {}), getImmunityUntil: () => 0,
  rollDamage: vi.fn(async (formula, type) => ({ formula, type })),
});
const mkDeps = (name, extra = {}) => ({ trigger: vi.fn(async () => {}), whisper: vi.fn(), post: vi.fn(), gmActive: () => true, endTurn: vi.fn(async () => {}), createAir: vi.fn(async () => ({ created: true, rounds: 7 })), table: [rowFor(name)], ...extra });
const cards = (deps) => deps.post.mock.calls.map((c) => c[0]).join("\n");

describe("validation of the room steps and rows", () => {
  const ok = (name) => validateRoutineTable({ entries: [rowFor(name)] });
  it("the three shipped rows validate", () => {
    for (const n of ["Drowning Pit", "Lava Flume Tube", "Quicksand"]) expect(ok(n).problems, n).toEqual([]);
  });
  it("accepts raise, startOfTurn and sink; rejects a raise with no feet, a bad target, an unknown key", () => {
    expect(validateRoomStep({ action: "raise", feet: 5, targets: "hazardArea" })).toEqual([]);
    expect(validateRoomStep({ action: "raise", feet: 5, targets: "hazardFootprint" })).toEqual([]);
    expect(validateRoomStep({ action: "startOfTurn" })).toEqual([]);
    expect(validateRoomStep({ action: "sink", targets: "hazardFootprint" })).toEqual([]);
    expect(validateRoomStep({ action: "raise", targets: "hazardArea" }).join("|")).toMatch(/feet/);
    expect(validateRoomStep({ action: "raise", feet: 5, targets: "allCreatures" }).join("|")).toMatch(/targets/);
    expect(validateRoomStep({ action: "sink", targets: "hazardArea" }).join("|")).toMatch(/targets/);
    expect(validateRoomStep({ action: "startOfTurn", feet: 1 }).join("|")).toMatch(/feet/);
  });
  it("a channelBurst is a save step with a radius and no targets", () => {
    const burst = SHIPPED["Lava Flume Tube"].steps[1].channelBurst;
    expect(validateRoomStep({ action: "raise", feet: 1, targets: "hazardArea", channelBurst: burst })).toEqual([]);
    expect(validateRoomStep({ action: "raise", feet: 1, targets: "hazardArea", channelBurst: { ...burst, radiusFeet: 7 } }).join("|")).toMatch(/radiusFeet/);
    expect(validateRoomStep({ action: "raise", feet: 1, targets: "hazardArea", channelBurst: { ...burst, targets: "hazardArea" } }).join("|")).toMatch(/targets/);
    expect(validateRoomStep({ action: "raise", feet: 1, targets: "hazardArea", channelBurst: { ...burst, degrees: {} } }).join("|")).toMatch(/channelBurst/);
  });
  it("a room block needs maxFeet above startFeet, a known kind and as many raise steps as actions", () => {
    const base = rowFor("Drowning Pit");
    const bad = (patch) => roomRowProblems({ ...base, ...patch }).join("|");
    expect(bad({})).toBe("");
    expect(bad({ room: { kind: "water", startFeet: 30, maxFeet: 30 } })).toMatch(/maxFeet/);
    expect(bad({ room: { kind: "mud", startFeet: 5, maxFeet: 30 } })).toMatch(/kind/);
    expect(bad({ room: undefined })).toMatch(/room/);
    expect(bad({ actions: 3 })).toMatch(/actions/);
    expect(bad({ actions: undefined })).toMatch(/actions/);
    expect(bad({ needsChannels: "yes" })).toMatch(/needsChannels/);
  });
  it("a water room's raises target the pit's own footprint and a lava room's the room (the pack: \"creatures in the pit\" / \"in the room\")", () => {
    const water = rowFor("Drowning Pit");
    expect(roomRowProblems({ ...water, steps: water.steps.map((s) => ({ ...s, targets: "hazardArea" })) }).join("|")).toMatch(/water.*hazardFootprint/);
    const lava = rowFor("Lava Flume Tube");
    expect(roomRowProblems({ ...lava, steps: lava.steps.map((s) => (s.action === "raise" ? { ...s, targets: "hazardFootprint" } : s)) }).join("|")).toMatch(/lava.*hazardArea/);
  });
  it("startOfTurn is lava only and a channelBurst needs needsChannels", () => {
    const water = rowFor("Drowning Pit");
    expect(roomRowProblems({ ...water, steps: [{ action: "startOfTurn" }, ...water.steps] }).join("|")).toMatch(/startOfTurn/);
    const lava = rowFor("Lava Flume Tube");
    expect(roomRowProblems({ ...lava, needsChannels: false }).join("|")).toMatch(/channelBurst/);
  });
  it("validateRoutineTable carries the row-level room problems too (a row whose steps are fine but whose actions or room block is not)", () => {
    const bad = { ...rowFor("Drowning Pit"), actions: 3 };
    const { entries, problems } = validateRoutineTable({ entries: [bad, rowFor("Quicksand")] });
    expect(entries.map((e) => e.name)).toEqual(["Quicksand"]);
    expect(problems.join("|")).toMatch(/entries\[0\] \(Drowning Pit\): actions must equal/);
  });
  it("validateRoutineTable drops a bad room row with the step index and loads the rest", () => {
    const good = rowFor("Quicksand");
    const bad = { ...rowFor("Drowning Pit"), steps: [{ action: "raise", targets: "hazardFootprint" }] };
    const { entries, problems } = validateRoutineTable({ entries: [good, bad] });
    expect(entries.map((e) => e.name)).toEqual(["Quicksand"]);
    expect(problems.join("|")).toMatch(/entries\[1\] \(Drowning Pit\)/);
  });
});

describe("Drowning Pit (through hazardTurn)", () => {
  const NAME = "Drowning Pit";
  // The pit is "a 10-foot-square pit" (pack): the live hazard token covers 2x2 squares, pixels 400..600 on both axes. The room tile covers 0..1000.
  const PIT = { w: 2, h: 2 };
  it("raises the water 5 ft on each of its 4 actions from the 5 ft start and ends its turn", async () => {
    const pit = mkHazard(NAME, PIT);
    const pc = mkCreature("pc", 400, 400);
    const deps = mkDeps(NAME);
    expect(await hazardTurn(mkCombat([pit, pc]), pit, deps)).toEqual({ ran: true });
    expect(readRoomState(pit.actor)).toEqual({ kind: "water", depthFeet: 25, maxFeet: 30, hardenedFeet: 0 });
    expect(pit.actor.setFlag).toHaveBeenCalledTimes(4);
    expect(cards(deps)).toMatch(/10 ft/);
    expect(cards(deps)).toMatch(/25 ft/);
    expect(deps.createAir).not.toHaveBeenCalled(); // below full, how deep a creature is stays the GM's call
    expect(deps.endTurn).toHaveBeenCalledTimes(1);
  });
  it("each disabled spout costs an action: 1 disabled gives three raises, more than 4 gives none and never below 0", async () => {
    for (const [disabled, depth] of [[1, 20], [2, 15], [4, 5], [9, 5]]) {
      const pit = mkHazard(NAME, { ...PIT, flags: { disabledParts: disabled } });
      const deps = mkDeps(NAME);
      await hazardTurn(mkCombat([pit]), pit, deps);
      expect(readRoomState(pit.actor)?.depthFeet ?? 5, `disabled ${disabled}`).toBe(depth);
    }
  });
  it("a turn that reaches 30 ft stops raising and starts Remaining Air for each breather ON THE PIT's footprint, never an aquatic or non-breathing one, one in the room beside the pit, or one outside the room", async () => {
    const pit = mkHazard(NAME, { ...PIT, flags: { hazardRoomState: { kind: "water", depthFeet: 25, maxFeet: 30, hardenedFeet: 0 } } });
    const human = mkCreature("human", 400, 400); // a footprint square (the corner)
    const fish = mkCreature("fish", 500, 500, { aquatic: true }); // on the pit
    const golem = mkCreature("golem", 500, 400, { noBreath: true }); // on the pit
    const inRoom = mkCreature("inRoom", 300, 300); // in the module room, one square off the pit: NOT in the pit
    const beside = mkCreature("beside", 600, 400); // touching the pit's east edge only: NOT in the pit
    const away = mkCreature("away", 1500, 300);
    const deps = mkDeps(NAME);
    await hazardTurn(mkCombat([pit, human, fish, golem, inRoom, beside, away]), pit, deps);
    expect(readRoomState(pit.actor).depthFeet).toBe(30);
    expect(deps.createAir.mock.calls.map((c) => c[0].id)).toEqual(["a-human"]);
    expect(cards(deps)).toMatch(/human/);
    expect(cards(deps)).toMatch(/30 ft/);
  });
  it("a later turn at full raises nothing, writes nothing and does not stack a second counter", async () => {
    const pit = mkHazard(NAME, { ...PIT, flags: { hazardRoomState: { kind: "water", depthFeet: 30, maxFeet: 30, hardenedFeet: 0 } } });
    const human = mkCreature("human", 500, 500);
    human.actor.itemTypes.effect.push({ flags: { [SCOPE]: { saveOutcome: { kind: "remainingAir" } } } }); // already holding its breath (live shape: itemTypes.effect)
    const packs = { get: () => ({ index: { find: () => ({ _id: "e1" }) }, getDocument: async () => ({ toObject: () => ({ name: "Effect: Remaining Air", system: {} }) }) }) };
    const saved = globalThis.game;
    globalThis.game = { packs };
    try {
      const deps = mkDeps(NAME, { createAir: (actor) => createRemainingAir(actor) });
      await hazardTurn(mkCombat([pit, human]), pit, deps);
    } finally { globalThis.game = saved; }
    expect(pit.actor.setFlag).not.toHaveBeenCalled();
    expect(human.actor.createEmbeddedDocuments).toBeUndefined();
  });
  it("the real Remaining Air seam creates the counter once, flagged remainingAir, not region-bound", async () => {
    const pit = mkHazard(NAME, { ...PIT, flags: { hazardRoomState: { kind: "water", depthFeet: 30, maxFeet: 30, hardenedFeet: 0 } } });
    const human = mkCreature("human", 500, 500);
    human.actor.createEmbeddedDocuments = vi.fn(async (_t, docs) => { for (const d of docs) human.actor.itemTypes.effect.push(d); });
    human.actor.system.abilities = { con: { mod: 2 } };
    const packs = { get: () => ({ index: { find: () => ({ _id: "e1" }) }, getDocument: async () => ({ toObject: () => ({ name: "Effect: Remaining Air", system: {} }) }) }) };
    const saved = globalThis.game;
    globalThis.game = { packs };
    try {
      for (let i = 0; i < 2; i += 1) await hazardTurn(mkCombat([pit, human]), pit, mkDeps(NAME, { createAir: undefined }));
    } finally { globalThis.game = saved; }
    expect(human.actor.createEmbeddedDocuments).toHaveBeenCalledTimes(1);
    const made = human.actor.createEmbeddedDocuments.mock.calls[0][1][0];
    expect(made.flags[SCOPE].saveOutcome).toEqual({ kind: "remainingAir", whileGrabbed: false });
  });
  it("the pit needs no module room: its own footprint is the area", async () => {
    const pit = mkHazard(NAME, PIT);
    expect(await hazardTurn(mkCombat([pit, mkCreature("pc", 400, 400)], []), pit, mkDeps(NAME))).toEqual({ ran: true });
    expect(readRoomState(pit.actor).depthFeet).toBe(25);
  });
  it("a hazard token whose footprint cannot be read (no token, no position, no size) stays a GM card with the reason and writes nothing, never the whole room", async () => {
    const broken = [["no token", (p) => { p.token = null; }], ["no position", (p) => { p.token.x = undefined; }], ["no size", (p) => { p.token.width = undefined; p.token.height = undefined; }], ["zero size", (p) => { p.token.width = 0; }]];
    for (const [label, breakIt] of broken) {
      const pit = mkHazard(NAME, { ...PIT, flags: { hazardRoomState: { kind: "water", depthFeet: 25, maxFeet: 30, hardenedFeet: 0 } } });
      breakIt(pit);
      const deps = mkDeps(NAME);
      expect(await hazardTurn(mkCombat([pit, mkCreature("pc", 400, 400)]), pit, deps), label).toEqual({ ran: false, reason: "noArea" });
      expect(pit.actor.setFlag, label).not.toHaveBeenCalled();
      expect(deps.createAir, label).not.toHaveBeenCalled();
      expect(deps.whisper.mock.calls.join(" "), label).toMatch(/footprint/);
    }
  });
  it("a changed routine text matches no row and stays a GM card", async () => {
    const pit = mkHazard(NAME);
    pit.actor.system.details.routine = "<p>changed</p>";
    const deps = mkDeps(NAME);
    expect(await hazardTurn(mkCombat([pit]), pit, deps)).toEqual({ ran: false, reason: "gmCard" });
    expect(pit.actor.setFlag).not.toHaveBeenCalled();
  });
});

describe("Lava Flume Tube (through hazardTurn)", () => {
  const NAME = "Lava Flume Tube";
  // four channel points in pixels, one in each corner region of the 1000 px room (the pack gives none: the GM sets them)
  const CHANNELS = [{ x: 150, y: 150 }, { x: 850, y: 150 }, { x: 150, y: 850 }, { x: 850, y: 850 }];
  const withChannels = (extra = {}) => ({ channels: CHANNELS, ...extra });
  it("with no channels flag (or fewer than 4 points) the row stays a GM card and nothing is written", async () => {
    for (const flags of [{}, { channels: CHANNELS.slice(0, 3) }, { channels: [{ x: 1 }, ...CHANNELS.slice(1)] }]) {
      const lava = mkHazard(NAME, { flags });
      const deps = mkDeps(NAME, { saveCore: saveCore() });
      expect(await hazardTurn(mkCombat([lava]), lava, deps)).toEqual({ ran: false, reason: "gmCard" });
      expect(lava.actor.setFlag).not.toHaveBeenCalled();
    }
  });
  it("a missing channels flag puts the Set button on the GM card beside the hint, with the card bound to its scene and token (#3757)", async () => {
    for (const flags of [{}, { channels: CHANNELS.slice(0, 3) }]) {
      const lava = mkHazard(NAME, { flags });
      const deps = mkDeps(NAME, { saveCore: saveCore() });
      const combat = mkCombat([lava]);
      await hazardTurn(combat, lava, deps);
      const [content, msgFlags] = deps.whisper.mock.calls[0];
      expect(content).toContain("GM flag <code>channels</code>");
      expect(content).toMatch(/<button type="button" data-pf2edc-channels>Set the channels from the selected tokens or drawings<\/button>/);
      expect(msgFlags["pf2e-dungeon-crawl"].channelsCard).toEqual({ sceneId: combat.scene?.id ?? null, hazardTokenId: lava.token?.id ?? null });
    }
  });
  it("with the four channels set (the hint is gone) the card has no button and no channels card flag (#3757)", async () => {
    const lava = mkHazard(NAME, { flags: withChannels() });
    const deps = mkDeps(NAME); // no save core: still a GM card, but not for the channels
    await hazardTurn(mkCombat([lava]), lava, deps);
    const [content, msgFlags] = deps.whisper.mock.calls[0];
    expect(content).not.toContain("data-pf2edc-channels");
    expect(msgFlags?.["pf2e-dungeon-crawl"]?.channelsCard).toBeUndefined();
  });
  it("with no save core wired the row stays a GM card", async () => {
    const lava = mkHazard(NAME, { flags: withChannels() });
    expect((await hazardTurn(mkCombat([lava]), lava, mkDeps(NAME))).reason).toBe("gmCard");
  });
  it("each action spews a different channel (4d6 Reflex DC 27 basic within 10 ft) and raises the lava 1 ft: 4 ft in a turn", async () => {
    const lava = mkHazard(NAME, { flags: withChannels() });
    const a = mkCreature("a", 100, 100); // within 10 ft of channel 0 only
    const b = mkCreature("b", 800, 100); // channel 1
    const mid = mkCreature("mid", 500, 500); // none
    const core = saveCore();
    const deps = mkDeps(NAME, { saveCore: core });
    expect(await hazardTurn(mkCombat([lava, a, b, mid]), lava, deps)).toEqual({ ran: true });
    expect(readRoomState(lava.actor)).toEqual({ kind: "lava", depthFeet: 4, maxFeet: 15, hardenedFeet: 0 });
    expect(core.rollSave.mock.calls.map((c) => c[1].id)).toEqual(["a", "b"]); // channel 0 hit a, channel 1 hit b, channels 2 and 3 nobody
    expect(core.rollSave.mock.calls[0][3]).toMatchObject({ save: "reflex", dc: 27 });
    expect(core.rollDamage.mock.calls[0].slice(0, 2)).toEqual(["4d6", "fire"]);
    expect(core.applyBasicSaveDamage.mock.calls.map((c) => [c[1], c[2].id])).toEqual([["failure", "a"], ["failure", "b"]]);
  });
  it("the burst reaches 10 ft by the 5/10/5 count: 2 squares away straight is in, a 2-square diagonal (15 ft) is out", async () => {
    const lava = mkHazard(NAME, { flags: { channels: [{ x: 150, y: 150 }, { x: 850, y: 850 }, { x: 850, y: 850 }, { x: 850, y: 850 }], disabledParts: 3 } });
    const straight = mkCreature("straight", 300, 100); // cell 3, channel cell 1: gap 2 squares = 10 ft
    const diagonal = mkCreature("diagonal", 300, 300); // gap 2,2 = 15 ft
    const core = saveCore();
    await hazardTurn(mkCombat([lava, straight, diagonal]), lava, mkDeps(NAME, { saveCore: core }));
    expect(core.rollSave.mock.calls.map((c) => c[1].id)).toEqual(["straight"]);
  });
  describe("a troop in the burst saves once per segment (#4431)", () => {
    const troop = (id, lead, other) => {
      const seg = (suffix, [x, y]) => ({ ...mkToken(`tok-${id}-${suffix}`, x, y), actor: { ...mkActor(`${id}-${suffix}`), type: "npc", system: { traits: { value: ["troop"] }, attributes: { immunities: [] } } } });
      const t1 = seg("1", lead);
      const t2 = seg("2", other);
      const c = { id, name: id, actor: t1.actor, token: t1, isDefeated: false, getFlag: () => undefined };
      Object.defineProperty(c, "tokens", { get: () => [t1, t1, t2], configurable: true });
      return c;
    };
    const one = () => mkHazard(NAME, { flags: { channels: [{ x: 150, y: 150 }, { x: 850, y: 850 }, { x: 850, y: 850 }, { x: 850, y: 850 }], disabledParts: 3 } });
    it("only a NON-lead segment within 10 ft of the channel: the troop is saved against once, as that segment", async () => {
      const lava = one();
      const core = saveCore();
      await hazardTurn(mkCombat([lava, troop("troop", [800, 800], [100, 100])]), lava, mkDeps(NAME, { saveCore: core }));
      expect(core.rollSave.mock.calls.map((c) => `${c[1].id}:${c[1].token.id}`)).toEqual(["troop:tok-troop-2"]);
      expect(core.applyBasicSaveDamage.mock.calls.map((c) => c[2].token.id)).toEqual(["tok-troop-2"]);
    });
    it("both segments within 10 ft: two saves, one per segment token", async () => {
      const lava = one();
      const core = saveCore();
      await hazardTurn(mkCombat([lava, troop("troop", [100, 100], [200, 100])]), lava, mkDeps(NAME, { saveCore: core }));
      expect(core.rollSave.mock.calls.map((c) => c[1].token.id).sort()).toEqual(["tok-troop-1", "tok-troop-2"]);
    });
  });
  describe("the burst's radius is the text's area: every creature of the combat within 10 ft of the channel, in the room or not (#3448)", () => {
    // one action only (disabledParts 3): channel 0 at cell (8,1), pixel (850,150), at the room's east edge (the room tile is 0..1000)
    const oneChannel = () => mkHazard(NAME, { flags: { channels: [{ x: 850, y: 150 }, { x: 150, y: 850 }, { x: 150, y: 850 }, { x: 150, y: 850 }], disabledParts: 3 } });
    const burned = async (lava, others) => {
      const core = saveCore();
      await hazardTurn(mkCombat([lava, ...others]), lava, mkDeps(NAME, { saveCore: core }));
      return core;
    };
    it("a creature outside the module room but within 10 ft of the channel IS burned; one in the room beyond 10 ft of every channel is NOT", async () => {
      const outside = mkCreature("outside", 1000, 100); // cell 10, outside the room tile (0..1000), gap 2 squares = 10 ft
      const farOutside = mkCreature("farOutside", 1100, 100); // gap 3 squares = 15 ft
      const inside = mkCreature("inside", 800, 100); // in the room, 1 square away
      const roomFar = mkCreature("roomFar", 500, 500); // in the room, beyond 10 ft of every channel
      const core = await burned(oneChannel(), [outside, farOutside, inside, roomFar]);
      expect(core.rollSave.mock.calls.map((c) => c[1].id).sort()).toEqual(["inside", "outside"]);
      expect(core.applyBasicSaveDamage.mock.calls.map((c) => c[2].id).sort()).toEqual(["inside", "outside"]);
    });
    it("a defeated creature and a hazard combatant are skipped", async () => {
      const dead = mkCreature("dead", 800, 100);
      dead.isDefeated = true;
      const other = mkHazard("Other Trap", { x: 800, y: 200 });
      other.id = "hz2";
      const alive = mkCreature("alive", 900, 100);
      const core = await burned(oneChannel(), [dead, other, alive]);
      expect(core.rollSave.mock.calls.map((c) => c[1].id)).toEqual(["alive"]);
    });
    it("a creature with no readable token position (no token, undefined or null x/y) is skipped", async () => {
      const noToken = mkCreature("noToken", 800, 100);
      noToken.token = null;
      const noX = mkCreature("noX", 800, 100);
      noX.token.x = undefined;
      const nullY = mkCreature("nullY", 800, 100);
      nullY.token.y = null;
      const alive = mkCreature("alive", 800, 100);
      const core = await burned(oneChannel(), [noToken, noX, nullY, alive]);
      expect(core.rollSave.mock.calls.map((c) => c[1].id)).toEqual(["alive"]);
    });
    it("a creature in reach of two channels is burned once per spewing channel (each action is its own burst and its own save), never twice in one burst", async () => {
      const lava = mkHazard(NAME, { flags: { channels: [{ x: 850, y: 150 }, { x: 850, y: 350 }, { x: 150, y: 850 }, { x: 150, y: 850 }], disabledParts: 2 } }); // two actions: channel 0 then channel 1
      const both = mkCreature("both", 850, 250); // between them: 1 square from each
      const core = await burned(lava, [both]);
      expect(core.rollSave.mock.calls.map((c) => c[1].id)).toEqual(["both", "both"]);
      expect(core.rollDamage).toHaveBeenCalledTimes(2);
    });
    it("the burst's damage goes through applyBasicSaveDamage with no roll options: the pack's @Damage[4d6[fire]] has no options:area-damage (#3385)", async () => {
      const core = await burned(oneChannel(), [mkCreature("a", 800, 100)]);
      expect(core.applyBasicSaveDamage).toHaveBeenCalledTimes(1);
      expect(core.applyBasicSaveDamage.mock.calls[0].length).toBe(5); // roll, outcome, target, source, { reactions: false } (#4318): no rollOptions, so no "area-damage"
      expect(core.applyBasicSaveDamage.mock.calls[0][4]).toEqual({ reactions: false });
      expect(areaDamageOptionsFor({ text: "@Damage[4d6[fire]] damage to each creature within 10 feet of the channel" })).toEqual([]);
      expect(areaDamageOptionsFor({ text: "@Damage[4d6[fire]|options:area-damage]" })).toEqual(["area-damage"]);
    });
  });
  it("last round's lava hardens at the START of the next turn, before this turn's raises", async () => {
    const lava = mkHazard(NAME, { flags: withChannels({ hazardRoomState: { kind: "lava", depthFeet: 4, maxFeet: 15, hardenedFeet: 0 } }) });
    const deps = mkDeps(NAME, { saveCore: saveCore() });
    await hazardTurn(mkCombat([lava]), lava, deps);
    expect(readRoomState(lava.actor)).toEqual({ kind: "lava", depthFeet: 8, maxFeet: 15, hardenedFeet: 4 });
    expect(cards(deps)).toMatch(/harden/i);
  });
  it("a disabled channel is skipped and each disabled part costs an action", async () => {
    const flags = withChannels({ disabledParts: 1 });
    flags.channels = CHANNELS.map((c, i) => (i === 0 ? { ...c, disabled: true } : c));
    const lava = mkHazard(NAME, { flags });
    const a = mkCreature("a", 100, 100); // beside the disabled channel
    const b = mkCreature("b", 800, 100);
    const core = saveCore();
    await hazardTurn(mkCombat([lava, a, b]), lava, mkDeps(NAME, { saveCore: core }));
    expect(readRoomState(lava.actor).depthFeet).toBe(3);
    expect(core.rollSave.mock.calls.map((c) => c[1].id)).toEqual(["b"]);
  });
  it("a room full at 15 ft stops taking actions: no raise, no burst", async () => {
    const lava = mkHazard(NAME, { flags: withChannels({ hazardRoomState: { kind: "lava", depthFeet: 15, maxFeet: 15, hardenedFeet: 14 } }) });
    const a = mkCreature("a", 100, 100);
    const core = saveCore();
    await hazardTurn(mkCombat([lava, a]), lava, mkDeps(NAME, { saveCore: core }));
    expect(readRoomState(lava.actor).depthFeet).toBe(15);
    expect(core.rollSave).not.toHaveBeenCalled();
  });
});

describe("a creature that starts its turn in lava (applyLavaTurnStart / playHazardLavaTurnStart)", () => {
  const NAME = "Lava Flume Tube";
  const LAVA = { kind: "lava", depthFeet: 4, maxFeet: 15, hardenedFeet: 0 };
  const run = async (state, creature, { hazardFlags = {}, extra = {}, row = rowFor(NAME) } = {}) => {
    const lava = mkHazard(NAME, { flags: { hazardRoomState: state, ...hazardFlags } });
    const combat = mkCombat([lava, creature]);
    const deps = { applyBasicSaveDamage: vi.fn(async () => {}), rollDamage: vi.fn(async (f, t) => ({ formula: f, type: t })), post: vi.fn(), ...extra };
    const n = await applyLavaTurnStart(combat, creature, lava, { ...deps, row });
    return { n, deps, lava, combat };
  };
  it("takes 8d6 fire (no save, full damage, rolled once) and is Immobilized", async () => {
    const pc = mkCreature("pc", 300, 300);
    const { n, deps } = await run(LAVA, pc);
    expect(n).toBe(1);
    expect(deps.rollDamage.mock.calls[0].slice(0, 2)).toEqual(["8d6", "fire"]);
    expect(deps.applyBasicSaveDamage).toHaveBeenCalledTimes(1);
    expect(deps.applyBasicSaveDamage.mock.calls[0][1]).toBe("failure");
    expect(deps.applyBasicSaveDamage.mock.calls[0][2]).toBe(pc);
    expect(pc.actor.increaseCondition).toHaveBeenCalledWith("immobilized");
    expect(deps.post.mock.calls.join(" ")).toMatch(/Escape/);
  });
  it("a creature already Immobilized is not given a second condition, but still takes the damage", async () => {
    const pc = mkCreature("pc", 300, 300);
    pc.actor.hasCondition = vi.fn(() => true);
    const { deps } = await run(LAVA, pc);
    expect(deps.applyBasicSaveDamage).toHaveBeenCalledTimes(1);
    expect(pc.actor.increaseCondition).not.toHaveBeenCalled();
  });
  it("one standing above the live lava, embedded in the hardened floor, outside the room, or with no lava yet takes nothing", async () => {
    const cases = [
      ["above the surface", LAVA, mkCreature("c1", 300, 300, { elevation: 4 })],
      ["embedded in the hardened lava", { ...LAVA, depthFeet: 8, hardenedFeet: 4 }, mkCreature("c2", 300, 300)],
      ["on a fully hardened floor", { ...LAVA, hardenedFeet: 4 }, mkCreature("c3", 300, 300, { elevation: 4 })],
      ["outside the room", LAVA, mkCreature("c4", 1500, 300)],
      ["no lava yet", { ...LAVA, depthFeet: 0 }, mkCreature("c5", 300, 300)],
    ];
    for (const [label, state, creature] of cases) {
      const { n, deps } = await run(state, creature);
      expect(n, label).toBe(0);
      expect(deps.applyBasicSaveDamage, label).not.toHaveBeenCalled();
    }
  });
  it("a creature standing on the hardened floor with live lava over it is in lava", async () => {
    const { n } = await run({ ...LAVA, depthFeet: 5, hardenedFeet: 4 }, mkCreature("pc", 300, 300, { elevation: 4 }));
    expect(n).toBe(1);
  });
  // #4466: a troop is on the grid as several segment tokens; each one standing in lava takes the damage and is Immobilized on its own actor (Troop Defenses,
  // NPC Core p. 231). LIVE SHAPE: one combatant (`token` = the lead), `tokens` = [lead, lead, other], and every segment's synthetic actor SHARES the base actor's id.
  describe("a troop starting its turn in lava (#4466)", () => {
    const troopIn = (lead, other, elevations = [0, 0]) => {
      const seg = (suffix, [x, y], elevation) => ({ ...mkToken(`tok-troop-${suffix}`, x, y, 1, 1, elevation), actor: { ...mkActor("troop"), type: "npc", system: { traits: { value: ["troop"] }, attributes: { immunities: [] } } } });
      const t1 = seg("1", lead, elevations[0]);
      const t2 = seg("2", other, elevations[1]);
      const c = { id: "troop", name: "troop", actor: t1.actor, token: t1, isDefeated: false, getFlag: () => undefined };
      Object.defineProperty(c, "tokens", { get: () => [t1, t1, t2], configurable: true });
      return { c, t1, t2 };
    };
    it("both segments in lava: two damage applications (one per segment, keyed by token) and Immobilized on each segment's own actor", async () => {
      const { c, t1, t2 } = troopIn([300, 300], [400, 300]);
      const { n, deps } = await run(LAVA, c);
      expect(n).toBe(2);
      expect(deps.applyBasicSaveDamage.mock.calls.map((x) => x[2].token.id).sort()).toEqual(["tok-troop-1", "tok-troop-2"]);
      expect(t1.actor.increaseCondition).toHaveBeenCalledWith("immobilized");
      expect(t2.actor.increaseCondition).toHaveBeenCalledWith("immobilized");
      expect(t1.actor).not.toBe(t2.actor);
    });
    it("only the NON-lead segment in lava (the lead is outside the room): damage and Immobilized on that segment only", async () => {
      const { c, t1, t2 } = troopIn([1500, 300], [300, 300]);
      const { n, deps } = await run(LAVA, c);
      expect(n).toBe(1);
      expect(deps.applyBasicSaveDamage.mock.calls.map((x) => x[2].token.id)).toEqual(["tok-troop-2"]);
      expect(t2.actor.increaseCondition).toHaveBeenCalledWith("immobilized");
      expect(t1.actor.increaseCondition).not.toHaveBeenCalled();
    });
    it("one segment already Immobilized takes the damage but gets no second condition; the other still does", async () => {
      const { c, t1, t2 } = troopIn([300, 300], [400, 300]);
      t1.actor.hasCondition = vi.fn(() => true);
      const { deps } = await run(LAVA, c);
      expect(deps.applyBasicSaveDamage).toHaveBeenCalledTimes(2);
      expect(t1.actor.increaseCondition).not.toHaveBeenCalled();
      expect(t2.actor.increaseCondition).toHaveBeenCalledWith("immobilized");
    });
  });
  it("a defeated creature, a hazard combatant and a hazard with no room-state flag are skipped", async () => {
    const dead = mkCreature("dead", 300, 300);
    dead.isDefeated = true;
    expect((await run(LAVA, dead)).n).toBe(0);
    const pc = mkCreature("pc", 300, 300);
    const lava = mkHazard(NAME); // never ran its routine: no state
    const deps = { applyBasicSaveDamage: vi.fn(), rollDamage: vi.fn(), post: vi.fn() };
    expect(await applyLavaTurnStart(mkCombat([lava, pc]), pc, lava, { ...deps, row: rowFor(NAME) })).toBe(0);
    expect(deps.applyBasicSaveDamage).not.toHaveBeenCalled();
  });
  it("a failing damage write never throws and the card says to apply it by hand", async () => {
    const pc = mkCreature("pc", 300, 300);
    const { n, deps } = await run(LAVA, pc, { extra: { applyBasicSaveDamage: vi.fn(async () => { throw new Error("boom"); }) } });
    expect(n).toBe(0);
    expect(deps.post.mock.calls.join(" ")).toMatch(/by hand/);
  });
  it("playHazardLavaTurnStart finds the lava hazard of the creature's combat and uses the wired core; a non-lava hazard is ignored", async () => {
    const lava = mkHazard(NAME, { flags: { hazardRoomState: LAVA } });
    const pit = { ...mkHazard("Drowning Pit", { flags: { hazardRoomState: { kind: "water", depthFeet: 5, maxFeet: 30, hardenedFeet: 0 } } }), id: "hz2" };
    const pc = mkCreature("pc", 300, 300);
    const combat = mkCombat([lava, pit, pc]);
    pc.combat = combat;
    const core = saveCore();
    setHazardSaveCore(core);
    try {
      expect(await playHazardLavaTurnStart(pc, { table: [rowFor(NAME), rowFor("Drowning Pit")], post: vi.fn(), rollDamage: core.rollDamage })).toBe(1);
      expect(core.applyBasicSaveDamage).toHaveBeenCalledTimes(1);
      setHazardSaveCore(null);
      const quiet = vi.fn();
      expect(await playHazardLavaTurnStart(pc, { table: [rowFor(NAME)], post: quiet })).toBe(0);
      expect(quiet).not.toHaveBeenCalled(); // with no core wired it does nothing at all, not even a "by hand" card
      expect(await playHazardLavaTurnStart({ ...lava, combat }, { table: [rowFor(NAME)] })).toBe(0); // a hazard combatant's own turn start
    } finally { setHazardSaveCore(null); }
  });
});

describe("Quicksand (through hazardTurn)", () => {
  const NAME = "Quicksand";
  const patch = { x: 500, y: 500, w: 3, h: 3 }; // a 15-foot patch: pixels 500..800
  const setup = () => {
    const sand = mkHazard(NAME, patch);
    const inA = mkCreature("inA", 600, 600);
    const inB = mkCreature("inB", 700, 500);
    const fish = mkCreature("fish", 500, 700, { aquatic: true });
    const out = mkCreature("out", 100, 100);
    return { sand, inA, inB, fish, out, combat: mkCombat([sand, inA, inB, fish, out]) };
  };
  it("pulls each creature in the patch down one step per turn (1 waist, 2 neck, 3 under) and leaves the others alone", async () => {
    const { sand, combat } = setup();
    const deps = mkDeps(NAME);
    await hazardTurn(combat, sand, deps);
    expect([...readSinkSteps(sand.actor)]).toEqual([["tok-inA", 1], ["tok-inB", 1], ["tok-fish", 1]]);
    expect(cards(deps)).toMatch(/waist/);
    await hazardTurn(combat, sand, deps);
    expect([...readSinkSteps(sand.actor)].map(([, s]) => s)).toEqual([2, 2, 2]);
    expect(cards(deps)).toMatch(/neck/);
    expect(deps.createAir).not.toHaveBeenCalled(); // not under yet
    await hazardTurn(combat, sand, deps);
    expect([...readSinkSteps(sand.actor)].map(([, s]) => s)).toEqual([3, 3, 3]);
    expect(deps.createAir.mock.calls.map((c) => c[0].id)).toEqual(["a-inA", "a-inB"]); // the aquatic creature does not hold its breath
    await hazardTurn(combat, sand, deps);
    expect([...readSinkSteps(sand.actor)].map(([, s]) => s)).toEqual([3, 3, 3]); // capped at 3
  });
  it("a creature that left the patch is forgotten and starts again at waist if it returns", async () => {
    const { sand, inA, combat } = setup();
    const deps = mkDeps(NAME);
    await hazardTurn(combat, sand, deps);
    await hazardTurn(combat, sand, deps);
    inA.token.x = 100; // swam out
    await hazardTurn(combat, sand, deps);
    expect(readSinkSteps(sand.actor).has("tok-inA")).toBe(false);
    inA.token.x = 600;
    await hazardTurn(combat, sand, deps);
    expect(readSinkSteps(sand.actor).get("tok-inA")).toBe(1);
  });
  it("whispers the GM what stays with them, and needs no module room", async () => {
    const { sand } = setup();
    const deps = mkDeps(NAME);
    expect(await hazardTurn(mkCombat([sand, mkCreature("c", 600, 600)], []), sand, deps)).toEqual({ ran: true });
    const gm = deps.whisper.mock.calls.map((c) => c[0]).join("\n");
    expect(gm).toMatch(/Swim/);
    expect(gm).toMatch(/Athletics DC 20/);
  });
  it("a patch token whose footprint cannot be read stays a GM card with the reason", async () => {
    const { sand, combat } = setup();
    sand.token.width = undefined;
    const deps = mkDeps(NAME);
    expect(await hazardTurn(combat, sand, deps)).toEqual({ ran: false, reason: "noArea" });
    expect(sand.actor.setFlag).not.toHaveBeenCalled();
    expect(deps.whisper.mock.calls.join(" ")).toMatch(/footprint/);
  });
  it("an empty patch still ends the turn", async () => {
    const sand = mkHazard(NAME, patch);
    const deps = mkDeps(NAME);
    expect(await hazardTurn(mkCombat([sand]), sand, deps)).toEqual({ ran: true });
  });
  it("a changed routine text stays a GM card", async () => {
    const { sand, combat } = setup();
    sand.actor.system.details.routine = "<p>changed</p>";
    expect((await hazardTurn(combat, sand, mkDeps(NAME))).reason).toBe("gmCard");
    expect(sand.actor.setFlag).not.toHaveBeenCalled();
  });
});

describe("the shipped rows against the pf2e pack text", () => {
  const pack = checkPf2eDataDir();
  const HASHES = { "Drowning Pit": "08215cfa9181f5", "Lava Flume Tube": "014534e36af37d", Quicksand: "1e7d0cb172ba04" };
  it("the shipped rows carry the recorded hashes", () => {
    for (const [n, h] of Object.entries(HASHES)) expect(SHIPPED[n].descriptionHash, n).toBe(h);
  });
  it.skipIf(!pack.ok)("each hash is the hash of the real pack routine text, and the routine matches the row through routineFor", () => {
    const { packsDir } = requirePf2eDataDir();
    for (const [file, name] of [["drowning-pit", "Drowning Pit"], ["lava-flume-tube", "Lava Flume Tube"], ["quicksand", "Quicksand"], ["perilous-flash-flood", "Perilous Flash Flood"]]) {
      const j = JSON.parse(readFileSync(`${packsDir}/hazards/${file}.json`, "utf8"));
      const actor = { name: j.name, type: "hazard", system: { details: { isComplex: true, routine: j.system.details.routine } } };
      if (name === "Perilous Flash Flood") expect(routineFor(actor, table.entries), name).toBeNull();
      else expect(routineFor(actor, table.entries)?.name, name).toBe(name);
    }
  });
  it.skipIf(!pack.ok)("the pack text says what the rows model: 5 feet per action, 1 foot, 8d6, 4d6 within 10 feet, DC 27, the 1-action quicksand", () => {
    const { packsDir } = requirePf2eDataDir();
    const text = (f) => JSON.parse(readFileSync(`${packsDir}/hazards/${f}.json`, "utf8")).system.details.routine;
    expect(text("drowning-pit")).toMatch(/\(4 actions\).*increasing the depth of the water by 5 feet/);
    const lava = text("lava-flume-tube");
    expect(lava).toMatch(/\(4 actions\)/);
    expect(lava).toMatch(/@Damage\[4d6\[fire\]\].*within 10 feet.*reflex\|dc:27\|basic/);
    expect(lava).toMatch(/increasing the depth of the lava in the room by 1 foot/);
    expect(lava).toMatch(/@Damage\[8d6\[fire\]\]/);
    expect(lava).toMatch(/hardens fully at the start of the trap's turn/);
    expect(text("quicksand")).toMatch(/^<p>\(1 action\) On its initiative, the quicksand pulls down each creature within it/);
  });
});

// #3678: the GM card names the missing flag (roomStepsProblems) and carries the paste-able line for the hazard token's own actor.
describe("roomStepsProblems (#3678) and the GM card's flag hint", () => {
  const LAVA = "Lava Flume Tube", PITN = "Drowning Pit";
  const CH = [{ x: 150, y: 150 }, { x: 850, y: 150 }, { x: 150, y: 850 }, { x: 850, y: 850 }];
  const decode = (str) => str.replace(/&#(\d+);/g, (_, n) => String.fromCharCode(Number(n))).replace(/&quot;/g, '"').replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&amp;/g, "&");
  const whispered = (deps) => deps.whisper.mock.calls.map((c) => decode(c[0])).join("\n");
  const withPlain = (name, flags) => { const h = mkHazard(name, { flags }); const a = h.actor; const fl = { [SCOPE]: flags }; return { ...h, actor: { ...a, getFlag: undefined, flags: fl } }; };
  const sc = { rollSave: () => {} };

  it("returns channels, saveCore, both, or nothing; roomStepsUnwired is exactly 'problems.length > 0' over every case", () => {
    const lava = rowFor(LAVA), pit = rowFor(PITN);
    const cases = [];
    for (const row of [lava, pit]) for (const flags of [{}, { channels: CH.slice(0, 3) }, { channels: [{ x: 1 }, ...CH.slice(1)] }, { channels: CH }, { channels: "no" }]) for (const deps of [{}, { saveCore: sc }]) cases.push([row, flags, deps]);
    const seen = new Set();
    for (const [row, flags, deps] of cases) for (const actor of [hazardActor(row.name, flags), { flags: { [SCOPE]: flags } }]) {
      const problems = roomStepsProblems(row, actor, deps);
      expect(roomStepsUnwired(row, actor, deps)).toBe(problems.length > 0);
      seen.add(problems.join("+"));
    }
    expect([...seen].sort()).toEqual(["", "channels", "channels+saveCore", "saveCore"].sort());
    expect(roomStepsProblems(rowFor(LAVA), hazardActor(LAVA, { channels: CH }), { saveCore: sc })).toEqual([]);
    expect(roomStepsProblems(rowFor(LAVA), hazardActor(LAVA), { saveCore: sc })).toEqual(["channels"]);
    expect(roomStepsProblems(rowFor(LAVA), hazardActor(LAVA, { channels: CH }), {})).toEqual(["saveCore"]);
    expect(roomStepsProblems(rowFor(LAVA), hazardActor(LAVA), {})).toEqual(["channels", "saveCore"]);
    expect(roomStepsProblems(rowFor("Quicksand"), hazardActor("Quicksand"), {})).toEqual([]);
  });

  for (const [shape, make] of [["getFlag (live)", (n, f) => mkHazard(n, { flags: f })], ["plain flags", withPlain]]) {
    it(`an unlinked Lava Flume Tube with no channels: the GM card carries the hint with the token id, '0 of 4' and the paste-able line (${shape})`, async () => {
      const lava = make(LAVA, {});
      const deps = mkDeps(LAVA, { saveCore: saveCore() });
      expect(await hazardTurn(mkCombat([lava]), lava, deps)).toEqual({ ran: false, reason: "gmCard" });
      const w = whispered(deps);
      expect(w).toContain("0 of 4");
      expect(w).toContain(`canvas.scene.tokens.get("tok-${LAVA}").actor.setFlag("${SCOPE}", "channels", [{ x: 0, y: 0 }`);
      expect(w).toContain("run it and end the hazard's turn"); // the card's own wording is unchanged
      expect(w).toMatch(/disabledParts/);
    });
    it(`two valid points and one malformed one say '2 of 4' (${shape})`, async () => {
      const lava = make(LAVA, { channels: [CH[0], { x: "a" }, CH[1]] });
      const deps = mkDeps(LAVA, { saveCore: saveCore() });
      await hazardTurn(mkCombat([lava]), lava, deps);
      expect(whispered(deps)).toContain("2 of 4");
    });
  }
  it("with no save core but four valid channels the card names disabledParts but not channels (saveCore is not a flag)", async () => {
    const lava = mkHazard(LAVA, { flags: { channels: CH } });
    const deps = mkDeps(LAVA);
    await hazardTurn(mkCombat([lava]), lava, deps);
    const w = whispered(deps);
    expect(w).not.toMatch(/GM flag <code>channels/);
    expect(w).toMatch(/GM flag <code>disabledParts/);
  });
  it("four valid channels run the routine and post no hint", async () => {
    const lava = mkHazard(LAVA, { flags: { channels: CH } });
    const deps = mkDeps(LAVA, { saveCore: saveCore() });
    expect(await hazardTurn(mkCombat([lava]), lava, deps)).toEqual({ ran: true });
    expect(deps.whisper).not.toHaveBeenCalled();
    expect(cards(deps)).not.toMatch(/GM flag|setFlag/);
  });
  it("the Drowning Pit card (GM card path) names disabledParts with its value, not channels", async () => {
    const pit = mkHazard(PITN, { w: 2, h: 2, flags: { disabledParts: 2 } });
    pit.token.width = 0; // a pit's turn needs no flag: force the GM card with an unreadable footprint (the row is reviewed, the area is not)
    const deps = mkDeps(PITN);
    await hazardTurn(mkCombat([pit]), pit, deps);
    expect(deps.whisper).toHaveBeenCalledTimes(1);
    const w = whispered(deps);
    expect(w).toMatch(/GM flag <code>disabledParts[\s\S]*currently 2/);
    expect(w).not.toMatch(/GM flag <code>channels/);
  });
  it("a hazard that is not a room routine gets no flag hint", async () => {
    const qs = mkHazard("Quicksand", {});
    qs.token.width = 0; // the GM card path again: an unreadable footprint
    const deps = mkDeps("Quicksand");
    await hazardTurn(mkCombat([qs]), qs, deps);
    expect(deps.whisper).toHaveBeenCalledTimes(1);
    expect(whispered(deps)).not.toMatch(/GM flag|setFlag/);
  });
  it("an unreadable channels flag (getFlag throws) never stalls the turn: the existing error path ends it, as before #3678", async () => {
    const lava = mkHazard(LAVA, {});
    lava.actor.getFlag = vi.fn(() => { throw new Error("boom"); });
    const deps = mkDeps(LAVA, { saveCore: saveCore() });
    const out = await hazardTurn(mkCombat([lava]), lava, deps);
    expect(out).toEqual({ ran: false, reason: "error" });
    expect(deps.endTurn).toHaveBeenCalledTimes(1);
  });
});

// #4552: a Tiny (0.5 x 0.5) creature fills its whole square when the channel burst measures its distance (live shape: token x/y on the 100-px grid, width/height 0.5).
describe("a Tiny creature in the Lava Flume Tube's channel burst (#4552)", () => {
  const NAME = "Lava Flume Tube";
  const channelCell = [5, 5]; // channel 0 at the centre of cell (5,5); the other three far away (cell 9,9)
  const lavaWith = () => mkHazard(NAME, { flags: { channels: [{ x: 550, y: 550 }, { x: 950, y: 950 }, { x: 950, y: 950 }, { x: 950, y: 950 }], disabledParts: 3 } });
  const tiny = (id, col, row) => { const c = mkCreature(id, col * 100, row * 100); c.token.width = 0.5; c.token.height = 0.5; return c; };
  const hit = async (creature) => {
    const lava = lavaWith(); const core = saveCore();
    await hazardTurn(mkCombat([lava, creature]), lava, mkDeps(NAME, { saveCore: core }));
    return core.rollSave.mock.calls.length === 1;
  };
  it.each([
    ["left", 3, 5], ["right", 7, 5], ["above", 5, 3], ["below", 5, 7], ["up-left, 2 across and 1 down", 3, 4], ["up-left, 1 across and 2 down", 4, 3], ["down-right, 2 across and 1 down", 7, 6],
  ])("a 0.5 creature %s of the channel (10 ft, in) is caught", async (_, col, row) => {
    expect(await hit(tiny("t", col, row))).toBe(true);
  });
  it.each([["left", 2, 5], ["right", 8, 5], ["above", 5, 2], ["below", 5, 8]])("and 3 squares %s (15 ft, out) is not", async (_, col, row) => {
    expect(await hit(tiny("t", col, row))).toBe(false);
  });
  it("a 2-square diagonal (15 ft) is out for a 0.5 creature, as for a whole-square one", async () => {
    expect(await hit(tiny("t", 7, 7))).toBe(false);
    expect(await hit(mkCreature("w", 700, 700))).toBe(false);
  });
  it("whole-square baseline unchanged: 2 squares in every direction is in, 3 is out", async () => {
    for (const [c, r] of [[3, 5], [7, 5], [5, 3], [5, 7]]) expect(await hit(mkCreature("w", c * 100, r * 100))).toBe(true);
    for (const [c, r] of [[2, 5], [8, 5], [5, 2], [5, 8]]) expect(await hit(mkCreature("w", c * 100, r * 100))).toBe(false);
  });
});
