import { readFileSync } from "node:fs";
import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { vi } from "vitest";
import { applyAgentDecision, computeNpcMoveEntries, computeNpcStrikeEntries, computeNpcSelfEntries, executeNpcSelfCandidate, getPendingAgentTurn } from "../scripts/dungeon-combat.mjs";
import { grabEntriesOf } from "../scripts/dungeon-strike-riders.mjs";
import { validateFireTable, setFireTable, fireEntryFor, damageTypeOverride } from "../scripts/npc-fire-abilities.mjs";
import { strike, opponent, setup, installStrikeGlobals } from "./helpers/npc-strike-fixture.mjs";
import { G, installGlobals, turnState } from "./helpers/feat-execution-fixture.mjs";
import { TABLE, SLICE, dataOf, fontItem, tendril, setupFont, foeOf, setStrikeLog, selfWorld, saveFoe, setLastAction, tendrilHit } from "./helpers/totum-font-fixture.mjs";

// #1980: Tempest Charge (the real item): "The font Flies 60 feet and makes a tendril Strike against a creature it
// hasn't attacked this turn", gated by the font's own air attunement.
const MODULE = "pf2e-dungeon-crawl";
const AIR = ["elemental-attunement:air"];

beforeEach(() => {
  installGlobals();
  setFireTable(TABLE);
  globalThis.game.settings = { get: (_m, key) => (key === "movementStepDelayMs" ? 0 : undefined) };
  globalThis.game.pf2e = { Modifier: class { constructor(data) { Object.assign(this, data); } } };
});
afterEach(() => setFireTable(null));

const charge = (extra = {}) => ({ items: [fontItem("Tempest Charge", "tc1")], options: AIR, ...extra });
const offered = (w) => computeNpcMoveEntries(w.combat, w.mover, w.combat.combatants.filter((c) => c.id !== "npc"), 3).filter((e) => e.name === "Tempest Charge");
const pick = (target) => [{ type: "npcMove", slug: "tempest-charge", targetId: target, rationale: "x" }];
const lastRecord = (combat) => combat.getFlag(MODULE, "agentLog").at(-1);

describe("Tempest Charge is offered only to an air-attuned font with a fly Speed (#1980)", () => {
  it("is a 1-action 60 ft fly move with a tendril Strike, one option per creature", () => {
    const w = setupFont({ ...charge(), foes: [foeOf("f1", 8), foeOf("f2", 9)] });
    expect(offered(w)).toEqual([expect.objectContaining({ kind: "strike", cost: 1, mode: "fly", feet: 60, strikeOptions: [{ posture: "approach", targetId: "f1" }, { posture: "approach", targetId: "f2" }] })]);
  });
  it("is not offered unattuned, attuned to another element, with unreadable options, or with no fly Speed", () => {
    const foes = () => [foeOf("f1", 8)];
    expect(offered(setupFont({ ...charge({ options: [] }), foes: foes() }))).toEqual([]);
    expect(offered(setupFont({ ...charge({ options: ["elemental-attunement:water"] }), foes: foes() }))).toEqual([]);
    expect(offered(setupFont({ ...charge({ options: null }), foes: foes() }))).toEqual([]);
    expect(offered(setupFont({ ...charge({ flySpeed: 0 }), foes: foes() }))).toEqual([]);
  });
  it("is not offered for a changed description", () => {
    const w = setupFont({ ...charge(), foes: [foeOf("f1", 8)] });
    w.mover.actor.items[0].system.description = { value: w.mover.actor.items[0].system.description.value.replace("60 feet", "70 feet") };
    expect(offered(w)).toEqual([]);
  });
});

describe("Tempest Charge never targets a creature the font already attacked this turn (#1980)", () => {
  const log = (...targetIds) => targetIds.map((targetId) => ({ slug: "tendril", targetId, outcome: "success" }));
  it("leaves out an attacked creature, keeping the others", async () => {
    const w = setupFont({ ...charge(), foes: [foeOf("f1", 8), foeOf("f2", 9)] });
    await setStrikeLog(w.combat, log("f1"));
    expect(offered(w)[0].strikeOptions).toEqual([{ posture: "approach", targetId: "f2" }]);
  });
  it("is not offered when every creature was attacked", async () => {
    const w = setupFont({ ...charge(), foes: [foeOf("f1", 8)] });
    await setStrikeLog(w.combat, log("f1"));
    expect(offered(w)).toEqual([]);
  });
  it("another creature's log, or an earlier round's, does not count", async () => {
    const w = setupFont({ ...charge(), foes: [foeOf("f1", 8)] });
    await setStrikeLog(w.combat, log("f1"), "someone-else");
    expect(offered(w)).toHaveLength(1);
    await w.combat.setFlag(MODULE, "agentStrikeLog", { combatantId: "npc", round: w.combat.round - 1, records: log("f1") });
    expect(offered(w)).toHaveLength(1);
  });
  it("a stale decision against an attacked creature spends nothing", async () => {
    const f1 = foeOf("f1", 8);
    const w = setupFont({ ...charge(), foes: [f1], picks: pick("f1") });
    await setStrikeLog(w.combat, log("f1"));
    await applyAgentDecision(w.combat, "npc", "npcMove:tc1:approach:f1", "r");
    expect(w.mover.token.x).toBe(0);
    expect(turnState(w.combat)).toMatchObject({ actionsRemaining: 3 });
  });
});

describe("using Tempest Charge (#1980)", () => {
  it("flies toward an unattacked creature and Strikes it with the tendril, recording the Strike", async () => {
    const strikes = [tendril("success")];
    const w = setupFont({ ...charge({ strikes }), foes: [foeOf("f1", 8), foeOf("f2", 9)], picks: pick("f2") });
    await setStrikeLog(w.combat, [{ slug: "tendril", targetId: "f1", outcome: "failure" }]);
    await applyAgentDecision(w.combat, "npc", "npcMove:tc1:approach:f2", "r");
    expect(w.mover.token.x).toBeGreaterThan(0);
    expect(strikes[0].variants[0].roll).toHaveBeenCalledTimes(1);
    expect(turnState(w.combat)).toMatchObject({ actionsRemaining: 2 });
    expect(w.combat.getFlag(MODULE, "agentStrikeLog").records.map((r) => r.targetId)).toEqual(["f1", "f2"]);
  });
  it("the Strike is a creature the log grew by, so the next Charge cannot pick it", async () => {
    const w = setupFont({ ...charge(), foes: [foeOf("f1", 3), foeOf("f2", 12)], picks: pick("f1") });
    await applyAgentDecision(w.combat, "npc", "npcMove:tc1:approach:f1", "r");
    expect(offered(w)[0]?.strikeOptions?.map((o) => o.targetId)).toEqual(["f2"]);
  });
  it("a creature already within tendril reach at the start is not offered (the move planner needs a flight to make), a stated limitation", () => {
    const w = setupFont({ ...charge(), foes: [foeOf("f1", 1)] });
    expect(offered(w)).toEqual([]);
  });
  it("a creature the 60 ft flight cannot bring into tendril reach is not offered, so nothing is flown for no Strike", () => {
    const w = setupFont({ ...charge(), foes: [foeOf("f1", 22)] });
    expect(offered(w)).toEqual([]);
  });
  it("a Strike the flight disrupts is skipped and the card says so", async () => {
    const strikes = [tendril("success")];
    const w = setupFont({ ...charge({ strikes }), foes: [foeOf("f1", 8)], picks: pick("f1") });
    // the target moves away before the Strike (a reaction): out of reach at the end of the flight
    const origin = w.combat.combatants[1];
    const real = w.mover.token.move;
    w.mover.token.move = async (to) => { await real.call(w.mover.token, to); origin.token.x = 20 * G; };
    await applyAgentDecision(w.combat, "npc", "npcMove:tc1:approach:f1", "r");
    expect(strikes[0].variants[0].roll).not.toHaveBeenCalled();
    expect(JSON.stringify(lastRecord(w.combat))).toMatch(/out of reach/);
  });
});

describe("the moveThenStrike table entry (#1980)", () => {
  const raw = () => JSON.parse(readFileSync(new URL("../data/npc-fire-abilities.json", import.meta.url), "utf8"));
  const entry = () => TABLE.find((e) => e.name === "Tempest Charge");
  it("is the reviewed entry for the real item", () => {
    expect(entry()).toEqual({ family: "moveThenStrike", name: "Tempest Charge", descriptionHash: "16fdaf3a315a8c", requiresRollOption: "elemental-attunement:air", move: { mode: "fly", feet: 60 }, strike: { limb: "tendril", notAttackedThisTurn: true } });
    expect(fireEntryFor(dataOf("Tempest Charge"), TABLE)).toBe(entry());
    expect(SLICE.find((e) => e.name === "Tempest Charge").descriptionHash).toBe("16fdaf3a315a8c");
  });
  it.each([
    ["no roll option", (e) => { delete e.requiresRollOption; }, /requiresRollOption/],
    ["a non-fly move", (e) => { e.move = { mode: "swim", feet: 60 }; }, /move/],
    ["no strike limb", (e) => { e.strike = { notAttackedThisTurn: true }; }, /strike/],
    ["a strike without the attacked rule", (e) => { e.strike = { limb: "tendril" }; }, /strike/],
  ])("rejects %s", (_n, mutate, message) => {
    const r = raw();
    mutate(r.entries.find((e) => e.name === "Tempest Charge"));
    const out = validateFireTable(r);
    expect(out.entries.some((e) => e.name === "Tempest Charge")).toBe(false);
    expect(out.problems.join("\n")).toMatch(message);
  });
});

// --- Serrated Flurry -------------------------------------------------------------------------------------------
// "The font lashes out with two tendril Strikes, each targeting a different creature within their reach. These
// Strikes deal slashing damage." Frequency once per round; requires the font attuned to metal.
describe("Serrated Flurry (#1980)", () => {
  const METAL = ["elemental-attunement:metal"];
  beforeEach(() => {
    installStrikeGlobals();
    globalThis.Roll = class { constructor(f) { this.formula = f; } async evaluate() { this.total = Number(this.formula); return this; } };
  });

  /** The font with a tendril Strike whose roll records the toggle state at roll time. */
  function flurry({ foes, options = METAL, frequency, picks, strikes, toggle } = {}) {
    const item = fontItem("Serrated Flurry", "ab1");
    if (frequency !== undefined) item.system.frequency = frequency;
    const tendrilStrike = strikes?.[0] ?? strike("tendril", { reach: 10, damageTypes: ["bludgeoning"] });
    const state = { on: false, atRoll: [], calls: [] };
    const w = setup({ item, strikes: [tendrilStrike], opponents: foes, picks });
    if (options !== null) w.npc.actor.getRollOptions = () => options;
    w.npc.actor.toggleRollOption = toggle ?? vi.fn(async (domain, option, itemId, on) => {
      state.calls.push([domain, option, itemId, on]);
      state.on = on;
      return true;
    });
    for (const variant of tendrilStrike.variants) {
      const real = variant.roll;
      variant.roll = vi.fn(async (...args) => {
        state.atRoll.push(state.on);
        return real(...args);
      });
    }
    return { ...w, item, state, tendrilStrike };
  }
  const entries = (w) => computeNpcStrikeEntries(w.combat, w.npc, w.combat.combatants.filter((c) => c.id !== "npc"), 3).filter((e) => e.name === "Serrated Flurry");
  const pair = () => [opponent("a", 2, 1), opponent("b", 2, 2)];

  it("is offered with two creatures in tendril reach: a 1-action multiStrikeVariant, one Strike at each", () => {
    const out = entries(flurry({ foes: pair() }));
    expect(out).toHaveLength(1);
    expect(out[0]).toMatchObject({ cost: 1, shape: "multiStrikeVariant" });
    expect(out[0].descriptor.params).toMatchObject({ limb: "tendril", count: 2, targetMode: "different", mapRule: "normal" });
    expect(out[0].options.map((o) => [...o.targetIds].sort())).toEqual([["a", "b"], ["a", "b"]]);
  });
  it("is not offered with only one creature in reach (a far creature does not count)", () => {
    expect(entries(flurry({ foes: [opponent("a", 2, 1)] }))).toEqual([]);
    expect(entries(flurry({ foes: [opponent("a", 2, 1), opponent("far", 10, 1)] }))).toEqual([]);
  });
  it("is offered only under the metal attunement", () => {
    expect(entries(flurry({ foes: pair(), options: ["elemental-attunement:air"] }))).toEqual([]);
    expect(entries(flurry({ foes: pair(), options: [] }))).toEqual([]);
    expect(entries(flurry({ foes: pair(), options: null }))).toEqual([]);
    expect(entries(flurry({ foes: pair(), options: ["elemental-attunement:metal", "elemental-attunement:air"] }))).toHaveLength(1);
  });
  it("is not offered for a changed description, without a tendril Strike, or without its toggleable roll option", () => {
    const changed = flurry({ foes: pair() });
    changed.item.system.description.value = changed.item.system.description.value.replace("two tendril", "three tendril");
    expect(entries(changed)).toEqual([]);
    expect(entries(flurry({ foes: pair(), strikes: [strike("claw", { reach: 10 })] }))).toEqual([]);
    const noToggle = flurry({ foes: pair() });
    noToggle.item.system.rules = noToggle.item.system.rules.filter((r) => r.key !== "RollOption");
    expect(entries(noToggle)).toEqual([]);
  });
  it("is offered with the compendium frequency shape (no value) and the live one (value 1); once per round is a one-round recharge", () => {
    expect(entries(flurry({ foes: pair(), frequency: { max: 1, per: "round" } }))).toHaveLength(1);
    expect(entries(flurry({ foes: pair(), frequency: { value: 1, max: 1, per: "round" } }))).toHaveLength(1);
  });

  it("uses both Strikes on different creatures at rising MAP, with the toggle on for both and cleared after", async () => {
    const w = flurry({ foes: pair(), picks: [{ type: "npcStrike", slug: "serrated-flurry", targetId: "a" }] });
    const pending = await getPendingAgentTurn(w.combat);
    expect(pending.npcStrikeVocabulary[0]).toMatchObject({ shape: "multiStrikeVariant", targetIds: ["a", "b"] });
    await applyAgentDecision(w.combat, "npc", "npcStrike:ab1:a,b", "r");
    const targets = [...w.tendrilStrike.variants[0].roll.mock.calls, ...w.tendrilStrike.variants[1].roll.mock.calls].map((c) => c[0].target.document);
    expect(targets).toHaveLength(2);
    expect(new Set(targets).size).toBe(2);
    expect(w.tendrilStrike.variants[0].roll).toHaveBeenCalledTimes(1);
    expect(w.tendrilStrike.variants[1].roll).toHaveBeenCalledTimes(1);
    expect(w.state.atRoll).toEqual([true, true]);
    expect(w.state.calls).toEqual([["all", "serrated-flurry", "ab1", true], ["all", "serrated-flurry", "ab1", false]]);
    expect(turnState(w.combat)).toMatchObject({ actionsRemaining: 2, mapIncrement: 2 });
    expect(w.combat.getFlag(MODULE, "agentStrikeLog").records.map((r) => r.targetId).sort()).toEqual(["a", "b"]);
  });
  it("clears the toggle even when a Strike throws", async () => {
    const w = flurry({ foes: pair(), picks: [{ type: "npcStrike", slug: "serrated-flurry", targetId: "a" }] });
    await getPendingAgentTurn(w.combat);
    w.tendrilStrike.variants[1].roll = vi.fn(async () => { throw new Error("boom"); });
    await applyAgentDecision(w.combat, "npc", "npcStrike:ab1:a,b", "r");
    expect(w.state.on).toBe(false);
    expect(w.state.calls.at(-1)).toEqual(["all", "serrated-flurry", "ab1", false]);
  });
  it("when the toggle cannot be set nothing is rolled or spent", async () => {
    const w = flurry({ foes: pair(), picks: [{ type: "npcStrike", slug: "serrated-flurry", targetId: "a" }], toggle: vi.fn(async () => { throw new Error("no toggle"); }) });
    await getPendingAgentTurn(w.combat);
    await applyAgentDecision(w.combat, "npc", "npcStrike:ab1:a,b", "r");
    expect(w.tendrilStrike.variants[0].roll).not.toHaveBeenCalled();
    expect(w.item.toMessage).not.toHaveBeenCalled();
    expect(turnState(w.combat)).toMatchObject({ actionsRemaining: 3 });
  });
  it("once per round: used once it is gone for the round and back the next", async () => {
    const w = flurry({ foes: pair(), frequency: { max: 1, per: "round" }, picks: [{ type: "npcStrike", slug: "serrated-flurry", targetId: "a" }] });
    await getPendingAgentTurn(w.combat);
    await applyAgentDecision(w.combat, "npc", "npcStrike:ab1:a,b", "r");
    expect(entries(w)).toEqual([]);
    w.combat.round = 2;
    expect(entries(w)).toHaveLength(1);
  });
  it("the Strikes deal slashing: the item's own DamageAlteration applies under its toggle and not without it", () => {
    const item = fontItem("Serrated Flurry", "ab1");
    expect(damageTypeOverride(item, ["serrated-flurry"])).toBe("slashing");
    expect(damageTypeOverride(item, [])).toBeNull();
    expect(item.system.rules.find((r) => r.key === "DamageAlteration").selectors).toEqual(["strike-damage"]);
  });
});

describe("the multiStrike table entry (#1980)", () => {
  const raw = () => JSON.parse(readFileSync(new URL("../data/npc-fire-abilities.json", import.meta.url), "utf8"));
  it("is the reviewed entry for the real item", () => {
    expect(TABLE.find((e) => e.name === "Serrated Flurry")).toEqual({
      family: "multiStrike", name: "Serrated Flurry", descriptionHash: "0b7ecb8f7096ab", requiresRollOption: "elemental-attunement:metal",
      strikes: 2, limb: "tendril", distinctTargets: true, rollOption: "serrated-flurry",
    });
    expect(fireEntryFor(dataOf("Serrated Flurry"), TABLE)).toBe(TABLE.find((e) => e.name === "Serrated Flurry"));
  });
  it.each([
    ["one strike", (e) => { e.strikes = 1; }, /strikes/],
    ["no limb", (e) => { delete e.limb; }, /limb/],
    ["no distinct-target rule", (e) => { e.distinctTargets = false; }, /distinctTargets/],
    ["no roll option", (e) => { delete e.rollOption; }, /rollOption/],
    ["no attunement gate", (e) => { delete e.requiresRollOption; }, /requiresRollOption/],
  ])("rejects %s", (_n, mutate, message) => {
    const r = raw();
    mutate(r.entries.find((e) => e.name === "Serrated Flurry"));
    const out = validateFireTable(r);
    expect(out.entries.some((e) => e.name === "Serrated Flurry")).toBe(false);
    expect(out.problems.join("\n")).toMatch(message);
  });
});

// --- Entomb ----------------------------------------------------------------------------------------------------
// "Requirements: The font is attuned to earth, and its last action was a successful tendril Strike. Effect: The
// font attempts an Athletics check to Grapple the target of the Strike." A free action.
describe("Entomb (#1980)", () => {
  const EARTH = ["elemental-attunement:earth"];
  const world = ({ foes = [saveFoe("f1", 1, 1)], options = EARTH, last = tendrilHit("f1"), items = [fontItem("Entomb", "en1")] } = {}) => {
    const w = selfWorld({ items, foes, options });
    if (last !== undefined) setLastAction(w.combat, last);
    return w;
  };
  const offered = async (w) => (await computeNpcSelfEntries(w.combat, w.mover, 3)).filter((e) => e.family === "afterStrikeUse");
  const candidateOf = (entry) => ({ type: "npcSelf", family: "afterStrikeUse", itemId: "en1", targetId: entry.targetId, affectedIds: entry.affectedIds });

  it("is a free action offered straight after a successful tendril Strike, for that Strike's target only", async () => {
    const w = world({ foes: [saveFoe("f1", 1, 1), saveFoe("f2", 1, 2)] });
    expect(await offered(w)).toEqual([expect.objectContaining({ family: "afterStrikeUse", name: "Entomb", cost: 0, targetId: "f1", affectedIds: ["f1"] })]);
  });
  it("is offered after a critical hit too, and with the live lastAction a combat flag stores (plain object, Array of damage types)", async () => {
    const w = world({ last: { type: "npcStrike", index: 1, strike: { limb: "tendril", targetId: "f1", hit: true, degree: "criticalSuccess", dealtDamage: true, damageTypes: ["bludgeoning"], anyHit: true, allHit: true } } });
    expect(await offered(w)).toHaveLength(1);
  });
  it("is not offered after a miss, a Strike with another limb, another kind of action, or no last action", async () => {
    expect(await offered(world({ last: tendrilHit("f1", { hit: false, degree: "failure" }) }))).toEqual([]);
    expect(await offered(world({ last: tendrilHit("f1", { limb: "claw" }) }))).toEqual([]);
    expect(await offered(world({ last: { type: "stride", index: 1, strike: null } }))).toEqual([]);
    expect(await offered(world({ last: { type: "other", index: 1, strike: null } }))).toEqual([]);
    expect(await offered(world({ last: null }))).toEqual([]);
  });
  it("is not offered under another element, with unreadable options, for a changed text, or when the target is gone or already grabbed", async () => {
    expect(await offered(world({ options: ["elemental-attunement:metal"] }))).toEqual([]);
    expect(await offered(world({ options: [] }))).toEqual([]);
    expect(await offered(world({ options: null }))).toEqual([]);
    const changed = [fontItem("Entomb", "en1")];
    changed[0].system.description = { value: changed[0].system.description.value.replace("successful", "any") };
    expect(await offered(world({ items: changed }))).toEqual([]);
    const gone = world({ foes: [saveFoe("f2", 1, 2)] });
    expect(await offered(gone)).toEqual([]);
    const defeated = saveFoe("f1", 1, 1);
    defeated.isDefeated = true;
    expect(await offered(world({ foes: [defeated] }))).toEqual([]);
    const held = world();
    await held.combat.setFlag(MODULE, "grabs", { npc: { targets: [{ targetId: "f1", limb: "tendril" }] } });
    expect(grabEntriesOf(held.combat, "npc").map((e) => e.targetId)).toEqual(["f1"]);
    expect(await offered(held)).toEqual([]);
  });

  it("executing attempts an Athletics Grapple on the Strike's target at the turn's MAP and counts as an attack", async () => {
    installStrikeGlobals();
    const grapple = vi.fn(({ callback }) => callback({ outcome: "success" }));
    globalThis.game.pf2e = { actions: { grapple }, Modifier: class { constructor(d) { Object.assign(this, d); } } };
    const w = world();
    w.mover.actor.skills = { athletics: {} };
    w.mover.actor.items = Object.assign([fontItem("Entomb", "en1")], { get: () => null });
    w.mover.actor.itemTypes.action = w.mover.actor.items;
    w.mover.actor.items[0].id = "en1";
    await w.combat.getFlag(MODULE, "agentTurnState");
    w.combat.getFlag(MODULE, "agentTurnState").mapIncrement = 1;
    const [entry] = await offered(w);
    const result = await executeNpcSelfCandidate(w.combat, w.mover, candidateOf(entry));
    expect(result).toMatchObject({ performed: true, attacks: 1 });
    expect(grapple).toHaveBeenCalledTimes(1);
    expect(grapple.mock.calls[0][0].target().actor).toBe(w.combat.combatants[1].actor);
    expect(grapple.mock.calls[0][0].modifiers?.[0]).toMatchObject({ modifier: -5 });
    expect(grapple.mock.calls[0][0].skill ?? "athletics").toBe("athletics");
    expect(grabEntriesOf(w.combat, "npc").map((e) => e.targetId)).toEqual(["f1"]);
  });
  it("a stale offer (the last action changed) spends nothing and rolls no check", async () => {
    installStrikeGlobals();
    const grapple = vi.fn(({ callback }) => callback({ outcome: "success" }));
    globalThis.game.pf2e = { actions: { grapple } };
    const w = world();
    w.mover.actor.items = Object.assign([fontItem("Entomb", "en1")], { get: () => null });
    w.mover.actor.itemTypes.action = w.mover.actor.items;
    const [entry] = await offered(w);
    setLastAction(w.combat, { type: "stride", index: 2, strike: null });
    expect(await executeNpcSelfCandidate(w.combat, w.mover, candidateOf(entry))).toMatchObject({ performed: false });
    expect(grapple).not.toHaveBeenCalled();
  });
});

describe("the afterStrikeUse table entry (#1980)", () => {
  const raw = () => JSON.parse(readFileSync(new URL("../data/npc-fire-abilities.json", import.meta.url), "utf8"));
  it("is the reviewed entry for the real item", () => {
    expect(TABLE.find((e) => e.name === "Entomb")).toEqual({
      family: "afterStrikeUse", name: "Entomb", descriptionHash: "14c93b0d179551", requiresRollOption: "elemental-attunement:earth",
      afterStrike: { limb: "tendril", outcome: "hit" }, use: "grapple",
    });
    expect(fireEntryFor(dataOf("Entomb"), TABLE)).toBe(TABLE.find((e) => e.name === "Entomb"));
  });
  it.each([
    ["no gate", (e) => { delete e.requiresRollOption; }, /requiresRollOption/],
    ["no strike limb", (e) => { e.afterStrike = { outcome: "hit" }; }, /afterStrike/],
    ["another outcome", (e) => { e.afterStrike.outcome = "miss"; }, /afterStrike/],
    ["an unknown use", (e) => { e.use = "trip"; }, /use/],
  ])("rejects %s", (_n, mutate, message) => {
    const r = raw();
    mutate(r.entries.find((e) => e.name === "Entomb"));
    const out = validateFireTable(r);
    expect(out.entries.some((e) => e.name === "Entomb")).toBe(false);
    expect(out.problems.join("\n")).toMatch(message);
  });
});
