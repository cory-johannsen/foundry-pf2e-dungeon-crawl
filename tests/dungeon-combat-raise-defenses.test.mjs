import { readFileSync } from "node:fs";
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { applyAgentDecision, getPendingAgentTurn } from "../scripts/dungeon-combat.mjs";
import { validateAllySingleTable, setAllySingleTable } from "../scripts/npc-ally-single-table.mjs";
import { registerTroopDefenceHooks } from "../scripts/troop-defence-hooks.mjs";
import { endAdjacencyEffects } from "../scripts/troop-defence.mjs";
import { installGlobals, makeCombat, MODULE_ID, G } from "./helpers/feat-execution-fixture.mjs";
import { CLOCKWORK, CLOCKWORK_SOURCE, effectDocs, liveItem, member, putTokensOnScene } from "./helpers/troop-defence-fixture.mjs";

// #2270: the Clockwork Infantry's Raise Defenses through the REAL getPendingAgentTurn -> applyAgentDecision path with the REAL pack item and effect,
// and the adjacency end through the REAL registered hooks. The infantry is the pack's Gargantuan troop (a 4 x 4 footprint), so adjacency is
// footprint-based; actors carry the live shape (null slug, id-form compendium source, ActorConditions).
const { entries } = validateAllySingleTable(JSON.parse(readFileSync(new URL("../data/npc-ally-single-effects.json", import.meta.url), "utf8")));
const PICK = (targetId) => [{ type: "npcSelf", slug: "raise-defenses", targetId, rationale: "guard" }];

beforeEach(() => {
  installGlobals();
  globalThis.game.settings = { get: (_m, key) => (key === "movementStepDelayMs" ? 0 : undefined) };
  const docs = effectDocs();
  globalThis.fromUuid = vi.fn(async (uuid) => docs[uuid] ?? null);
  globalThis.Roll = class { constructor(f) { this.formula = f; } async evaluate() { this.total = Number(this.formula); return this; } async toMessage() {} };
  setAllySingleTable(entries);
});
afterEach(() => setAllySingleTable(null));

/** The infantry fills (1,1)-(4,4); `adj` stands at (5,2) (touching), `near2` at (6,2) (one gap square), `diag` at (5,5) (diagonally touching). */
function scene({ target = "adj", round = 1, extra = [] } = {}) {
  const item = liveItem(CLOCKWORK, "Raise Defenses", "ab1", "inf");
  const inf = member("inf", 1, 1, { name: "Clockwork Infantry", source: CLOCKWORK_SOURCE, traits: ["clockwork", "construct", "mindless", "troop"], size: "grg", items: [item], level: 11 });
  inf.token.width = 4;
  inf.token.height = 4;
  inf.initiative = 12;
  const adj = member("adj", 5, 2, { name: "Ally", traits: ["humanoid"] });
  const near2 = member("near2", 6, 2, { name: "Gap", traits: ["humanoid"] });
  const diag = member("diag", 5, 5, { name: "Diagonal", traits: ["humanoid"] });
  const combat = makeCombat(inf, [adj, near2, diag, ...extra], { picks: PICK(target), actionsRemaining: 3, width: 24 });
  combat.round = round;
  combat.turns = [inf, adj, near2, diag, ...extra];
  putTokensOnScene(combat);
  return { inf, adj, near2, diag, combat, item };
}
const offers = async (combat) => (await getPendingAgentTurn(combat)).npcSelfVocabulary.filter((v) => v.slug === "raise-defenses");
const created = (c) => c.actor.createEmbeddedDocuments.mock.calls.flatMap(([, docs]) => docs);
const effects = (c) => c.actor.itemTypes.effect.map((e) => e.name);

describe("the offer (#2270)", () => {
  it("is offered for the infantry itself and each adjacent creature (diagonal included), not one a square away", async () => {
    const s = scene();
    expect((await offers(s.combat)).map((v) => v.targetId).sort()).toEqual(["adj", "diag", "inf"]);
  });
  it("is once per round: spent this round, offered again next round", async () => {
    const s = scene();
    await getPendingAgentTurn(s.combat);
    await applyAgentDecision(s.combat, "inf", "npcSelf:ab1:adj", "guard");
    expect(effects(s.adj)).toEqual(["Effect: Raise Defenses"]);
    expect(await offers(s.combat)).toEqual([]);
    s.combat.round = 2;
    expect((await offers(s.combat)).map((v) => v.targetId)).toContain("inf");
  });
  it("live shape (#2725): a prepared item's counter (value a Number, spent by item.update) is never restored by pf2e, yet it is offered again next round", async () => {
    const s = scene();
    s.item.system.frequency = { max: 1, per: "round", value: 1 };
    s.item.update = vi.fn(async function (changes) { if ("system.frequency.value" in changes) this.system.frequency.value = changes["system.frequency.value"]; });
    await getPendingAgentTurn(s.combat);
    await applyAgentDecision(s.combat, "inf", "npcSelf:ab1:adj", "guard");
    expect(await offers(s.combat)).toEqual([]);
    s.combat.round = 2;
    expect((await offers(s.combat)).map((v) => v.targetId)).toContain("inf");
  });
  it("an ally that already has the effect is not offered it again", async () => {
    const s = scene();
    s.adj.actor.itemTypes.effect.push({ slug: "effect-raise-defenses", system: { context: { origin: { item: "x" } } } });
    expect((await offers(s.combat)).map((v) => v.targetId)).not.toContain("adj");
  });
});

describe("applying it (#2270)", () => {
  it("an adjacent creature gets the real effect, counted from the infantry's initiative, flagged with both token ids and to end when not adjacent", async () => {
    const s = scene();
    await getPendingAgentTurn(s.combat);
    await applyAgentDecision(s.combat, "inf", "npcSelf:ab1:adj", "guard");
    const [doc] = created(s.adj);
    expect(doc.name).toBe("Effect: Raise Defenses");
    expect(doc.system.rules).toEqual([{ key: "FlatModifier", selector: "ac", type: "circumstance", value: 2 }]);
    expect(doc.system.duration).toMatchObject({ expiry: "turn-start", unit: "rounds", value: 1 });
    expect(doc.system.start).toEqual({ value: 1000, initiative: 12 });
    expect(doc.flags[MODULE_ID]).toMatchObject({ agentSelfEffect: true, endsWhenNotAdjacent: { sourceTokenId: "inf", targetTokenId: "adj" } });
    expect(s.item.toMessage).toHaveBeenCalledTimes(1);
    expect(s.combat.getFlag(MODULE_ID, "agentLog").at(-1).result.text).toMatch(/no longer adjacent/);
  });
  it("the infantry itself gets the effect with no adjacency record", async () => {
    const s = scene({ target: "inf" });
    await getPendingAgentTurn(s.combat);
    await applyAgentDecision(s.combat, "inf", "npcSelf:ab1:inf", "guard");
    const [doc] = created(s.inf);
    expect(doc.name).toBe("Effect: Raise Defenses");
    expect(doc.flags[MODULE_ID].endsWhenNotAdjacent).toBeUndefined();
    expect(created(s.adj)).toEqual([]);
  });
});

describe("the adjacency end through the registered hooks (#2270)", () => {
  function hooked(s, { gm = true } = {}) {
    const handlers = {};
    registerTroopDefenceHooks({ on: (name, fn) => { (handlers[name] ??= []).push(fn); } }, { isActiveGm: () => gm });
    return handlers;
  }
  async function raised(target) {
    const s = scene({ target });
    await getPendingAgentTurn(s.combat);
    await applyAgentDecision(s.combat, "inf", `npcSelf:ab1:${target}`, "guard");
    return s;
  }
  const moveAway = (c) => { c.token.x += 3 * G; };

  it("registers createItem, deleteItem (#3224: a can't-act condition ending), updateToken and updateCombat", () => {
    const handlers = hooked(scene());
    expect(Object.keys(handlers).sort()).toEqual(["createItem", "deleteItem", "updateCombat", "updateToken"]);
  });
  it("updateToken: the ally moves out of adjacency and loses the effect; moving within adjacency keeps it", async () => {
    const s = await raised("adj");
    const h = hooked(s);
    s.adj.token.y += G; // (5,3): still touching
    for (const fn of h.updateToken) await fn(s.adj.token, { y: s.adj.token.y });
    expect(effects(s.adj)).toEqual(["Effect: Raise Defenses"]);
    moveAway(s.adj);
    for (const fn of h.updateToken) await fn(s.adj.token, { x: s.adj.token.x });
    expect(effects(s.adj)).toEqual([]);
  });
  it("updateToken: one square of gap is already not adjacent, and a diagonal touch is (the footprint test)", async () => {
    const s = await raised("adj");
    const h = hooked(s);
    s.adj.token.y += 3 * G; // (5,5): touching the troop's corner diagonally
    for (const fn of h.updateToken) await fn(s.adj.token, { y: s.adj.token.y });
    expect(effects(s.adj)).toEqual(["Effect: Raise Defenses"]);
    s.adj.token.x += G; // (6,5): one square of gap
    for (const fn of h.updateToken) await fn(s.adj.token, { x: s.adj.token.x });
    expect(effects(s.adj)).toEqual([]);
  });
  it("updateToken: the infantry moving away ends it too (either token's move counts), and an elevation change is a move", async () => {
    const s = await raised("adj");
    const h = hooked(s);
    s.inf.token.x -= 4 * G; // the 4 x 4 troop steps away from the ally
    for (const fn of h.updateToken) await fn(s.inf.token, { elevation: 0 });
    expect(effects(s.adj)).toEqual([]);
  });
  it("updateToken ignores a change that is not a move", async () => {
    const s = await raised("adj");
    const h = hooked(s);
    moveAway(s.adj);
    for (const fn of h.updateToken) await fn(s.adj.token, { hidden: true });
    expect(effects(s.adj)).toEqual(["Effect: Raise Defenses"]);
  });
  it("updateCombat: a turn or round change ends it for a pair no longer adjacent, keeps one still adjacent", async () => {
    const s = await raised("adj");
    const h = hooked(s);
    for (const fn of h.updateCombat) await fn(s.combat, { turn: 1 });
    expect(effects(s.adj)).toEqual(["Effect: Raise Defenses"]);
    moveAway(s.adj);
    for (const fn of h.updateCombat) await fn(s.combat, { round: 2 });
    expect(effects(s.adj)).toEqual([]);
  });
  it("updateCombat ignores a change that is neither turn nor round", async () => {
    const s = await raised("adj");
    const h = hooked(s);
    moveAway(s.adj);
    for (const fn of h.updateCombat) await fn(s.combat, { flags: {} });
    expect(effects(s.adj)).toEqual(["Effect: Raise Defenses"]);
  });
  it("a self-targeted effect is never touched by a move", async () => {
    const s = await raised("inf");
    const h = hooked(s);
    moveAway(s.inf);
    for (const fn of h.updateToken) await fn(s.inf.token, { x: s.inf.token.x });
    for (const fn of h.updateCombat) await fn(s.combat, { turn: 2 });
    expect(effects(s.inf)).toEqual(["Effect: Raise Defenses"]);
  });
  it("a missing token (the infantry or the ally is gone) ends it", async () => {
    const s = await raised("adj");
    s.combat.scene.tokens.splice(s.combat.scene.tokens.indexOf(s.inf.token), 1);
    const h = hooked(s);
    for (const fn of h.updateCombat) await fn(s.combat, { turn: 1 });
    expect(effects(s.adj)).toEqual([]);
  });
  it("does nothing on a client that is not the active GM", async () => {
    const s = await raised("adj");
    const h = hooked(s, { gm: false });
    moveAway(s.adj);
    for (const fn of h.updateToken) await fn(s.adj.token, { x: s.adj.token.x });
    for (const fn of h.updateCombat) await fn(s.combat, { turn: 1 });
    expect(effects(s.adj)).toEqual(["Effect: Raise Defenses"]);
  });
  it("endAdjacencyEffects returns the count removed, is idempotent and never throws", async () => {
    const s = await raised("adj");
    moveAway(s.adj);
    const isAdjacent = () => false;
    expect(await endAdjacencyEffects(s.combat.scene, { isAdjacent })).toBe(1);
    expect(await endAdjacencyEffects(s.combat.scene, { isAdjacent })).toBe(0);
    expect(await endAdjacencyEffects(null, { isAdjacent })).toBe(0);
    expect(await endAdjacencyEffects({ tokens: [{ actor: { get itemTypes() { throw new Error("boom"); } } }] }, { isAdjacent })).toBe(0);
  });
  it("module.mjs registers the hooks (the one safeRegister line)", () => {
    const text = readFileSync(new URL("../scripts/module.mjs", import.meta.url), "utf8");
    expect(text).toMatch(/safeRegister\("registerTroopDefenceHooks", \(\) => registerTroopDefenceHooks\(Hooks\)\);/);
  });
});
