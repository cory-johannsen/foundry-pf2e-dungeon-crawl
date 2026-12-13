import { describe, it, expect, vi, beforeEach } from "vitest";
import { readFileSync } from "node:fs";

vi.mock("../scripts/dungeon-runner.mjs", () => ({ applyTrapRoomState: vi.fn(), getRunState: vi.fn() }));

const { attemptTrapDisableForScene } = await import("../scripts/trap-combat.mjs");
const dungeonRunner = await import("../scripts/dungeon-runner.mjs");
const { roomRect } = await import("../scripts/dungeon-layout.mjs");
const runtime = await import("../scripts/hazard-reaction-runtime.mjs");
const { setHazardReactionTable, validateHazardReactionTable, resetHazardDriftWarnings } = await import("../scripts/hazard-reactions.mjs");
const { liveHazard } = await import("./helpers/hazard-pack.mjs");
const env = await import("./helpers/hazard-runtime-env.mjs");
const { installGlobals, whispers, creature, tokenDoc, makeScene, hazardToken, card, MODULE_ID } = env;

const TABLE = validateHazardReactionTable(JSON.parse(readFileSync(new URL("../data/hazard-reactions.json", import.meta.url), "utf8"))).entries;
const REACTION = "PF2EDC.Dungeon.Trap.Reaction.";
const keysOf = (created) => whispers(created).map((w) => w.key);

let g;
beforeEach(() => {
  g = installGlobals();
  resetHazardDriftWarnings();
  setHazardReactionTable(TABLE);
  runtime.installHazardReactions();
  dungeonRunner.getRunState.mockReset();
});

/** The furnace's ready Boiling Toxin Strike in the live prepared-strike shape (type "strike", variants[0].roll). */
function toxinStrike(outcome = "success") {
  return {
    type: "strike",
    ready: true,
    slug: "boiling-toxin",
    variants: [{ roll: vi.fn(async () => { g.messages.push({ flags: { pf2e: { context: { outcome } } } }); }) }],
    damage: vi.fn(async () => ({ total: 12 })),
    critical: vi.fn(async () => ({ total: 24 })),
  };
}

describe("#2311 Spew Toxins: a visible living creature enters the furnace's room", () => {
  function setup({ outcome = "success", actorOver = {}, hazardFlags = {}, hazardActorFlags = {} } = {}) {
    const furnace = liveHazard("spew-toxins", { flags: hazardActorFlags });
    furnace.system.actions = [toxinStrike(outcome)];
    const furnaceTok = hazardToken(furnace, 12, 2, { flags: { dungeonSlot: "room-a", ...hazardFlags } });
    const pc = Object.assign(creature("pc1", "Valeros"), actorOver);
    const pcTok = tokenDoc(pc, 11, 3); // inside the room block below
    const scene = makeScene([furnaceTok, pcTok]);
    dungeonRunner.getRunState.mockReturnValue({ seed: "s", layoutPositionByRoomId: { "room-a": { rank: 0, col: 0 } } });
    const deps = { isPartyActor: () => true, roomRect: () => ({ gx: 10, gy: 0, gw: 8, gh: 8 }) };
    return { furnace, furnaceTok, pc, pcTok, scene, deps };
  }
  const move = (t) => ({ x: t.x });

  it("fires the Boiling Toxin Strike at the entering creature through the real triggerTrap, and says the furnace rolls initiative", async () => {
    const { furnace, pc, pcTok, deps } = setup();
    await runtime.handleHazardRoomEntry(pcTok, move(pcTok), deps);
    expect(furnace.system.actions[0].variants[0].roll).toHaveBeenCalledOnce();
    const args = furnace.system.actions[0].variants[0].roll.mock.calls[0][0];
    expect(args.target.document).toBe(pcTok.object);
    expect(pc.applyDamage).toHaveBeenCalledOnce(); // the strike hit
    const keys = keysOf(g.created);
    expect(keys).toContain(`${REACTION}SpewToxinsNote`);
    expect(keys.filter((k) => k === `${REACTION}InitiativeNote`)).toHaveLength(1);
  });

  it("a missed Strike deals no damage", async () => {
    const { pc, pcTok, deps } = setup({ outcome: "failure" });
    await runtime.handleHazardRoomEntry(pcTok, move(pcTok), deps);
    expect(pc.applyDamage).not.toHaveBeenCalled();
  });

  it("fires once per creature and the initiative note once per hazard", async () => {
    const { furnace, pcTok, scene, deps } = setup();
    const second = creature("pc2", "Seoni");
    const secondTok = tokenDoc(second, 12, 4);
    scene.tokens.set(secondTok.id, secondTok);
    secondTok.parent = scene;
    await runtime.handleHazardRoomEntry(pcTok, move(pcTok), deps);
    await runtime.handleHazardRoomEntry(pcTok, move(pcTok), deps); // moving inside the room again
    await runtime.handleHazardRoomEntry(secondTok, move(secondTok), deps);
    expect(furnace.system.actions[0].variants[0].roll).toHaveBeenCalledTimes(2);
    expect(keysOf(g.created).filter((k) => k === `${REACTION}InitiativeNote`)).toHaveLength(1);
  });

  it("works with the real roomRect and run-state shape", async () => {
    const { furnace, pcTok } = setup();
    const rect = roomRect("s", "room-a", 0, 0);
    pcTok.x = rect.gx * 100;
    pcTok.y = rect.gy * 100;
    await runtime.handleHazardRoomEntry(pcTok, move(pcTok), { isPartyActor: () => true });
    expect(furnace.system.actions[0].variants[0].roll).toHaveBeenCalledOnce();
  });

  it.each([
    ["a creature outside the room", (s) => { s.pcTok.x = 3000; }],
    ["a defeated creature", (s) => { s.pc.statuses.add("dead"); }],
    ["a non-living creature", (s) => { s.pc.modeOfBeing = "undead"; }],
    ["a non-party token", (s) => { s.deps.isPartyActor = () => false; }],
    ["a disabled hazard", (s) => { s.furnace.flags.trapDisabled = true; }],
    ["a hazard in another room", (s) => { s.furnaceTok.flags.dungeonSlot = "room-b"; }],
    ["a hazard with no room (hand-placed)", (s) => { delete s.furnaceTok.flags.dungeonSlot; }],
  ])("%s does not fire it", async (_label, tweak) => {
    const s = setup();
    tweak(s);
    const err = vi.spyOn(console, "error").mockImplementation(() => {});
    await runtime.handleHazardRoomEntry(s.pcTok, move(s.pcTok), s.deps);
    expect(s.furnace.system.actions[0].variants[0].roll).not.toHaveBeenCalled();
    expect(g.created).toEqual([]); // not even an announcement or a note
    expect(err).not.toHaveBeenCalled(); // declined cleanly, not by a swallowed error
    err.mockRestore();
  });

  it("a non-position change, a non-GM client or a missing run does not fire it", async () => {
    const { furnace, pcTok, deps } = setup();
    await runtime.handleHazardRoomEntry(pcTok, { hidden: false }, deps);
    await runtime.handleHazardRoomEntry(pcTok, move(pcTok), { ...deps, isGM: () => false });
    const err = vi.spyOn(console, "error").mockImplementation(() => {});
    deps.getRunState = () => null;
    await runtime.handleHazardRoomEntry(pcTok, move(pcTok), deps);
    expect(furnace.system.actions[0].variants[0].roll).not.toHaveBeenCalled();
    expect(err).not.toHaveBeenCalled();
    err.mockRestore();
  });

  it("a creature Avoiding Notice is not counted as visible: no Strike, a GM note instead", async () => {
    const { furnace, pc, pcTok, deps } = setup();
    pc.system.exploration = ["ex1"];
    pc.items = [{ id: "ex1", slug: "avoid-notice" }];
    await runtime.handleHazardRoomEntry(pcTok, move(pcTok), deps);
    expect(furnace.system.actions[0].variants[0].roll).not.toHaveBeenCalled();
    expect(keysOf(g.created)).toContain(`${REACTION}SneakingChat`);
  });

  it("a failed Stealth check is not a trigger the module can read (no detection state against a hazard)", async () => {
    const { furnace, pcTok } = setup();
    await runtime.handleHazardSkillCheck(card({ tokenId: pcTok.id, outcome: "failure", statistic: "stealth", options: ["action:sneak"] }));
    expect(furnace.system.actions[0].variants[0].roll).not.toHaveBeenCalled();
  });

  it("a drifted text fires nothing", async () => {
    const { furnace, pcTok, deps } = setup();
    for (const i of furnace.items) if (i.name === "Spew Toxins") i.system = { ...i.system, description: { value: "changed" } };
    await runtime.handleHazardRoomEntry(pcTok, move(pcTok), deps);
    expect(furnace.system.actions[0].variants[0].roll).not.toHaveBeenCalled();
    expect(keysOf(g.created)).toContain(`${REACTION}DriftChat`);
  });

  it("never throws into the hook", async () => {
    const { pcTok, deps } = setup();
    const err = vi.spyOn(console, "error").mockImplementation(() => {});
    await expect(runtime.handleHazardRoomEntry(pcTok, move(pcTok), { ...deps, triggerTrap: async () => { throw new Error("boom"); } })).resolves.toBeUndefined();
    expect(err).toHaveBeenCalled();
    err.mockRestore();
  });
});

describe("#2311 Toss: a skill check to disable By the Horns", () => {
  function setup({ outcome = "failure", hazardActorFlags = {} } = {}) {
    const ox = liveHazard("toss-by-the-horns", { flags: hazardActorFlags });
    const oxTok = hazardToken(ox, 5, 5);
    const pc = creature("pc1", "Valeros", { outcome, mods: { fortitude: 8 } });
    const pcTok = tokenDoc(pc, 6, 5);
    const bystander = creature("pc2", "Seoni", { mods: { fortitude: 1 } });
    const scene = makeScene([oxTok, pcTok, tokenDoc(bystander, 5, 6)]);
    globalThis.game.actors.get = (id) => (id === pc.id ? pc : null);
    globalThis.game.pf2e = { ConditionManager: { getCondition: () => ({ toObject: () => ({ type: "condition", system: { slug: "persistent-damage", persistent: { formula: "", damageType: "", dc: 0 } } }) }) } };
    const order = [];
    const roll = vi.fn(async () => { order.push("disable-roll"); return { disabled: false, outcome: "failure", dc: 27, skill: "athletics" }; });
    const deps = { rollTrapDisableAttempt: roll, announce: vi.fn(async () => {}), playTrapSound: vi.fn() };
    pc.saves.fortitude.roll.mockImplementation(async () => { order.push("toss-save"); return { degreeOfSuccess: env.DEGREE[outcome] }; });
    return { ox, oxTok, pc, bystander, scene, deps, roll, order };
  }
  const attempt = (s) => attemptTrapDisableForScene("scene1", "pc1", "athletics", s.deps);

  it("fires before the check resolves: Fortitude DC 29 against (2d12+13) bludgeoning, on the triggering creature only", async () => {
    const s = setup({ outcome: "failure" });
    await attempt(s);
    expect(s.order).toEqual(["toss-save", "disable-roll"]);
    expect(s.pc.saves.fortitude.roll.mock.calls[0][0].dc).toEqual({ value: 29 });
    expect(s.bystander.saves.fortitude.roll).not.toHaveBeenCalled();
    expect(g.damageRolls[0].formula).toBe("(2d12+13)[bludgeoning]");
  });

  it("critical success: unaffected", async () => {
    const s = setup({ outcome: "criticalSuccess" });
    await attempt(s);
    expect(s.pc.applyDamage).not.toHaveBeenCalled();
    expect(s.pc.increaseCondition).not.toHaveBeenCalled();
    expect(s.pc.createEmbeddedDocuments).not.toHaveBeenCalled();
  });

  it("success: half damage, not Prone", async () => {
    const s = setup({ outcome: "success" });
    await attempt(s);
    expect(s.pc.applyDamage).toHaveBeenCalledOnce();
    expect(s.pc.applyDamage.mock.calls[0][0].damage).toMatchObject({ altered: true, multiplier: 0.5 });
    expect(s.pc.increaseCondition).not.toHaveBeenCalled();
  });

  it("failure: full damage and Prone", async () => {
    const s = setup({ outcome: "failure" });
    await attempt(s);
    expect(s.pc.applyDamage.mock.calls[0][0].damage).toBe(g.damageRolls[0]);
    expect(s.pc.increaseCondition).toHaveBeenCalledWith("prone");
    expect(s.pc.createEmbeddedDocuments).not.toHaveBeenCalled();
  });

  it("critical failure: double damage, Prone and the persistent bleed the text names", async () => {
    const s = setup({ outcome: "criticalFailure" });
    await attempt(s);
    expect(s.pc.applyDamage.mock.calls[0][0].damage).toMatchObject({ altered: true, multiplier: 2 });
    expect(s.pc.increaseCondition).toHaveBeenCalledWith("prone");
    expect(s.pc.createEmbeddedDocuments).toHaveBeenCalledOnce();
    const [type, [condition]] = s.pc.createEmbeddedDocuments.mock.calls[0];
    expect(type).toBe("Item");
    expect(condition.system.persistent).toEqual({ formula: "1d12", damageType: "bleed", dc: 15 });
  });

  it("fires on a successful disable check too (it fires before the check resolves)", async () => {
    const s = setup({ outcome: "failure" });
    s.roll.mockResolvedValue({ disabled: true, outcome: "success", dc: 27, skill: "athletics" });
    await attempt(s);
    expect(s.order[0]).toBe("toss-save");
    expect(s.pc.saves.fortitude.roll).toHaveBeenCalledOnce();
  });

  it("each attempt fires Toss again, and the hazard rolls initiative once", async () => {
    const s = setup({ outcome: "failure" });
    await attempt(s);
    await attempt(s);
    expect(s.pc.saves.fortitude.roll).toHaveBeenCalledTimes(2);
    const keys = keysOf(g.created);
    expect(keys).toContain(`${REACTION}TossNote`);
    expect(keys.filter((k) => k === `${REACTION}InitiativeNote`)).toHaveLength(1);
  });

  it("a disabled hazard or a drifted text fires nothing, and the disable attempt still resolves", async () => {
    const s = setup({ hazardActorFlags: { trapDisabled: true } });
    await attempt(s);
    expect(s.pc.saves.fortitude.roll).not.toHaveBeenCalled();
    expect(s.roll).toHaveBeenCalledOnce();
    const d = setup();
    for (const i of d.ox.items) if (i.name === "Toss") i.system = { ...i.system, description: { value: "changed" } };
    await attempt(d);
    expect(d.pc.saves.fortitude.roll).not.toHaveBeenCalled();
    expect(d.roll).toHaveBeenCalledOnce();
  });

  it("an error in the reaction never breaks the disable attempt", async () => {
    const s = setup();
    const err = vi.spyOn(console, "error").mockImplementation(() => {});
    s.pc.saves.fortitude.roll.mockRejectedValue(new Error("boom"));
    await expect(attempt(s)).resolves.toBeTruthy();
    expect(s.roll).toHaveBeenCalledOnce();
    err.mockRestore();
  });
});

describe("#2311 wiring", () => {
  const src = readFileSync(new URL("../scripts/module.mjs", import.meta.url), "utf8");
  it("module.mjs registers the room-entry handler on updateToken once", () => {
    expect(src.match(/handleHazardRoomEntry\(tokenDoc, changes\)/g)).toHaveLength(1);
  });
});
