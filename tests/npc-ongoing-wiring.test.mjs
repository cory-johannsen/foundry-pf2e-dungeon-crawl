// #2381 WIRING (lesson #2663: a rule that exists but is never reached passes unit tests and fails live): the ongoing-effect abilities
// through the REAL entry points the game uses. Offering: getPendingAgentTurn -> computeNpcSelfEntries -> buildNpcSelfVocabulary/Candidates.
// Execution: applyAgentDecision -> executeNpcSelfCandidate -> executeOngoing, with the real save roller, degree applier and effect creator.
// The card: recordAgentAction -> describeAgentAction. Real pf2e 8.7.2 items. Nothing here calls an executor or a builder directly.
import { readFileSync } from "node:fs";
import { describe, it, expect, beforeAll, beforeEach, afterEach, vi } from "vitest";
import { setOngoingTable, ongoingOf, validateOngoingTable } from "../scripts/npc-ongoing-effects.mjs";
import { computeReadyNpcAbilities } from "../scripts/combat-leaves-3.mjs";
import { describeAgentAction } from "../scripts/agent-action-display.mjs";
import { wiredBoard, MODULE_ID, Collection } from "./helpers/ongoing-fixture.mjs";
import { turnState } from "./helpers/feat-execution-fixture.mjs";
import { registerOngoingHooks, scheduleDeps } from "../scripts/ongoing-schedule.mjs";

const load = (rel) => JSON.parse(readFileSync(new URL(`../${rel}`, import.meta.url), "utf8"));
const TABLES = { "npc-ongoing-effects": load("data/npc-ongoing-effects.json") };

let api;
beforeAll(async () => {
  globalThis.fetch = vi.fn(async (url) => {
    const hit = Object.entries(TABLES).find(([k]) => String(url).includes(k));
    return { ok: true, json: async () => (hit ? hit[1] : { version: 1, entries: [] }) };
  });
  api = await import("../scripts/dungeon-combat.mjs");
});
beforeEach(() => setOngoingTable(null));
afterEach(() => { setOngoingTable(null); vi.restoreAllMocks(); });

const pending = async (s) => api.getPendingAgentTurn(s.combat);
const ongoing = (p) => p.npcSelfVocabulary.filter((e) => e.family === "ongoing");
const decide = (s, targetId) => api.applyAgentDecision(s.combat, "src", `npcSelf:${s.item.id}:${targetId}`, "r");
const logOf = (s) => s.combat.getFlag(MODULE_ID, "agentLog").at(-1);
const slugOf = (s) => (s.item.slug ?? s.item.name.toLowerCase().replace(/[^a-z0-9]+/g, "-"));

describe.each([[false], [true]])("the real turn builder offers the ongoing abilities (live shape %s)", (live) => {
  it.each([
    ["braincloud", "Braincloud", 1], ["dancers", "Dancer's Curse", 1], ["prediction-hag", "Dreadful Prediction", 1], ["vanth", "Vanth's Curse", 2],
    ["lamia", "Lamia's Caress", 2], ["isolating", "Isolating Words", 1], ["critique", "Hurtful Critique", 1], ["ravener", "All Becomes Flame", 1],
  ])("%s is offered against a foe in reach", async (ability, name, cost) => {
    const s = wiredBoard({ ability, live });
    const out = ongoing(await pending(s));
    expect(out).toHaveLength(1);
    expect(out[0]).toMatchObject({ type: "npcSelf", family: "ongoing", name, cost, targetId: "foe" });
  });
  it("Wrath of Fate is offered as a cone entry", async () => {
    const s = wiredBoard({ ability: "wrath", live, foes: [{ id: "foe", gx: 2 }] });
    const out = ongoing(await pending(s));
    expect(out).toHaveLength(1);
    expect(out[0].cost).toBe(2);
  });
  it("is not offered with too few actions, no foe in reach or a changed text", async () => {
    expect(ongoing(await pending(wiredBoard({ ability: "vanth", live, actions: 1 })))).toEqual([]);
    expect(ongoing(await pending(wiredBoard({ ability: "braincloud", live, foes: [{ id: "foe", gx: 4 }] })))).toEqual([]);
    expect(ongoing(await pending(wiredBoard({ ability: "ravener", live, foes: [{ id: "foe", gx: 12 }] })))).toHaveLength(1); // 60 feet
    expect(ongoing(await pending(wiredBoard({ ability: "ravener", live, foes: [{ id: "foe", gx: 13 }] })))).toEqual([]); // 65 feet
    expect(ongoing(await pending(wiredBoard({ ability: "braincloud", live, itemOver: (i) => { i.system.description.value += "<p>Extra.</p>"; } })))).toEqual([]);
  });
  it("the reviewed texts do not also reach the report-only save reader (no double offer); group C is offered through its own entry too", async () => {
    setOngoingTable(validateOngoingTable(TABLES["npc-ongoing-effects"]).entries);
    for (const ability of ["braincloud", "dancers", "prediction-hag", "vanth", "isolating", "critique", "lamia", "ravener"]) {
      const s = wiredBoard({ ability, live });
      const ready = computeReadyNpcAbilities(s.combat, s.src, s.targets);
      expect([...ready.readySingleTargetAbilities, ...ready.readyAreaAbilities].map((a) => a.name), ability).toEqual([]);
    }
    const wrath = wiredBoard({ ability: "wrath", live });
    expect(computeReadyNpcAbilities(wrath.combat, wrath.src, wrath.targets).readyAreaAbilities).toEqual([]);
    for (const ability of ["fiddle", "trill", "beckoning-29"]) {
      const s = wiredBoard({ ability, live, foes: [{ id: "foe", gx: 2 }] });
      const ready = computeReadyNpcAbilities(s.combat, s.src, s.targets);
      expect([...ready.readySingleTargetAbilities, ...ready.readyAreaAbilities].map((a) => a.name), ability).toEqual([]);
      const out = ongoing(await pending(s));
      expect(out, ability).toHaveLength(1);
      expect(out[0].name).toBe(s.item.name);
      expect((await pending(s)).npcSelfVocabulary.filter((e) => e.name === s.item.name), ability).toHaveLength(1);
    }
  });
});

describe.each([[false], [true]])("the real decision path executes the ongoing abilities (live shape %s)", (live) => {
  it("Braincloud: a failed Will save gives Stupefied 2, a record effect with a daily repeat save, one spent action, the card", async () => {
    const s = wiredBoard({ ability: "braincloud", live, degrees: { foe: "failure" }, picks: [{ type: "npcSelf", slug: "braincloud", targetId: "foe", rationale: "r" }] });
    await pending(s);
    await decide(s, "foe");
    expect(s.byId("foe").actor.getCondition("stupefied").value).toBe(2);
    expect(s.created).toHaveLength(1);
    expect(ongoingOf(s.created[0].doc)).toMatchObject({ sourceAbility: "Braincloud", nextSaveAt: 1000 + 86400, grants: [{ slug: "stupefied", value: 2 }] });
    expect(s.created[0].source.system.duration.unit).toBe("unlimited");
    expect(turnState(s.combat).actionsRemaining).toBe(2);
    const record = logOf(s);
    expect(record.summary).toBe("Braincloud");
    expect(record.result.text).toMatch(/foe fails the Will DC 25 save \(Stupefied 2 \(unlimited duration\); a new save once per day/);
    expect(JSON.stringify(record)).toMatch(/daily preparations/);
  });
  it("the Ravener's All Becomes Flame: offered once, a failed Will DC 42 save makes a 1-hour non-suppressible curse record and the curse card, immunity in the combat flag", async () => {
    const s = wiredBoard({ ability: "ravener", live, degrees: { foe: "failure" }, picks: [{ type: "npcSelf", slug: "all-becomes-flame", targetId: "foe", rationale: "r" }] });
    const p = await pending(s);
    expect(ongoing(p)).toHaveLength(1);
    // the report-only reader and the #915 save path do not also offer it
    expect(p.npcSelfVocabulary.filter((e) => e.name === "All Becomes Flame")).toHaveLength(1);
    s.combat.getFlag(MODULE_ID, "agentTurnState").maneuverPicks = [{ type: "npcSelf", slug: ongoing(p)[0].slug, targetId: "foe", rationale: "r" }];
    await api.getPendingAgentTurn(s.combat);
    await decide(s, "foe");
    const effect = s.created[0].doc;
    expect(effect.flags[MODULE_ID].curse).toMatchObject({ sourceAbility: "All Becomes Flame", suppressible: false });
    expect(effect.flags[MODULE_ID].ongoing).toMatchObject({ expiresAt: 1000 + 3600, save: { dc: 42 } });
    expect(s.combat.getFlag(MODULE_ID, "npcAbilityImmunity")[s.item.id].foe).toBe(1000 + 86400);
    const cards = globalThis.ChatMessage.create.mock.calls.map((c) => c[0]).filter((m) => m?.flags?.[MODULE_ID]?.curseCard);
    expect(cards).toHaveLength(1);
    expect(cards[0].content).toMatch(/foe<\/strong> is cursed \(All Becomes Flame\)/);
  });
  it("Dancer's Curse: the curse record and the card, the immunity in the combat flag", async () => {
    const s = wiredBoard({ ability: "dancers", live, degrees: { foe: "failure" }, picks: [{ type: "npcSelf", slug: "dancer-s-curse", targetId: "foe", rationale: "r" }] });
    const p = await pending(s);
    expect(ongoing(p)).toHaveLength(1);
    s.combat.getFlag(MODULE_ID, "agentTurnState").maneuverPicks = [{ type: "npcSelf", slug: ongoing(p)[0].slug, targetId: "foe", rationale: "r" }];
    await api.getPendingAgentTurn(s.combat);
    await decide(s, "foe");
    const effect = s.created[0].doc;
    expect(effect.flags[MODULE_ID].curse).toMatchObject({ sourceAbility: "Dancer's Curse", counteractDC: 18, suppressible: false });
    expect(s.byId("foe").actor.getCondition("clumsy").value).toBe(1);
    expect(s.byId("foe").actor.getCondition("stupefied").value).toBe(1);
    expect(s.combat.getFlag(MODULE_ID, "npcAbilityImmunity")[s.item.id].foe).toBe(1000 + 86400);
    expect(effect.flags[MODULE_ID].curse.grantedItemIds.sort()).toEqual(["cond-foe-clumsy", "cond-foe-stupefied"]);
    // the curse card (suppress / counteract buttons) is posted for the new effect
    const cards = globalThis.ChatMessage.create.mock.calls.map((c) => c[0]).filter((m) => m?.flags?.[MODULE_ID]?.curseCard);
    expect(cards).toHaveLength(1);
    expect(cards[0].content).toMatch(/foe<\/strong> is cursed \(Dancer's Curse\)/);
  });
  it("the card text through describeAgentAction", () => {
    const d = describeAgentAction({ type: "npcSelf", name: "Braincloud", targetId: "foe" }, { performed: true, text: "Braincloud: foe fails the Will DC 25 save", tone: "success" });
    expect(d.result).toEqual({ text: "Braincloud: foe fails the Will DC 25 save", tone: "success" });
  });
  it("the dispatcher loads the table itself: a cache cleared after the offer does not lose the use", async () => {
    const s = wiredBoard({ ability: "braincloud", live, degrees: { foe: "failure" } });
    const p = await pending(s);
    turnState(s.combat).maneuverPicks = [{ type: "npcSelf", slug: ongoing(p)[0].slug, targetId: "foe", rationale: "r" }];
    await api.getPendingAgentTurn(s.combat);
    setOngoingTable(null);
    await decide(s, "foe");
    expect(s.byId("foe").actor.getCondition("stupefied").value).toBe(2);
  });
  it("a use that went stale after the offer (the foe left reach) spends nothing", async () => {
    const s = wiredBoard({ ability: "braincloud", live, degrees: { foe: "failure" } });
    const p = await pending(s);
    turnState(s.combat).maneuverPicks = [{ type: "npcSelf", slug: ongoing(p)[0].slug, targetId: "foe", rationale: "r" }];
    await api.getPendingAgentTurn(s.combat);
    s.byId("foe").token.x = 900;
    await decide(s, "foe");
    expect(s.created).toEqual([]);
    expect(turnState(s.combat).actionsRemaining).toBe(3);
  });
});

// The clock, through the same registration module.mjs makes (registerOngoingHooks with the real ONGOING_SCHEDULE_CORE from dungeon-combat.mjs),
// after the real decision path made the record. (Written after the code; the mutation table in the PR names what each line pins.)
describe.each([[false], [true]])("the ongoing clock through the real core (live shape %s)", (live) => {
  async function applyThrough(s, slug) {
    const p = await pending(s);
    turnState(s.combat).maneuverPicks = [{ type: "npcSelf", slug: ongoing(p)[0].slug, targetId: "foe", rationale: "r" }];
    await api.getPendingAgentTurn(s.combat);
    await decide(s, "foe");
    void slug;
  }
  function hooksFor(s) {
    const handlers = {};
    registerOngoingHooks({ on: (n, f) => (handlers[n] = f) }, { isActiveGM: () => true, deps: () => scheduleDeps(api.ONGOING_SCHEDULE_CORE) });
    globalThis.game.actors = live ? new Collection(s.targets.map((t) => t.actor)) : s.targets.map((t) => t.actor);
    return handlers;
  }
  const lines = () => globalThis.ChatMessage.create.mock.calls.map((c) => c[0]?.content ?? "").join("\n");
  it("Braincloud: the due save at the target's turn start is rolled through the real save path; a pass lifts the effect and the condition", async () => {
    const s = wiredBoard({ ability: "braincloud", live, degrees: { foe: "failure" } });
    await applyThrough(s);
    const foe = s.byId("foe");
    expect(foe.actor.getCondition("stupefied").value).toBe(2);
    const handlers = hooksFor(s);
    globalThis.game.time.worldTime = 1000 + 86400;
    s.setDegree("foe", "success");
    s.combat.combatant = foe;
    await handlers.updateCombat(s.combat, { turn: 1 });
    expect(foe.actor.saves.will.roll).toHaveBeenCalledTimes(2); // the save against Braincloud, then this one
    expect(foe.actor.getCondition("stupefied")).toBeNull();
    expect(foe.actor.itemTypes.effect).toEqual([]);
    expect(lines()).toMatch(/foe succeeds the new Will DC 25 save: Braincloud ends/);
  });
  it("Braincloud on a player character: a GM whisper, no roll", async () => {
    const s = wiredBoard({ ability: "braincloud", live, degrees: { foe: "failure" } });
    await applyThrough(s);
    const foe = s.byId("foe");
    foe.getFlag = () => false;
    const handlers = hooksFor(s);
    globalThis.game.time.worldTime = 1000 + 86400;
    s.combat.combatant = foe;
    await handlers.updateCombat(s.combat, { turn: 1 });
    expect(foe.actor.saves.will.roll).toHaveBeenCalledTimes(1);
    expect(lines()).toMatch(/foe may attempt a new Will DC 25 save against Braincloud/);
    expect(foe.actor.getCondition("stupefied").value).toBe(2);
  });
  it("the Lamia's Caress steps down by 1 per 24 hours of world time through the real updateWorldTime handler, then ends", async () => {
    const s = wiredBoard({ ability: "lamia", live, degrees: { foe: "failure" } });
    await applyThrough(s);
    const foe = s.byId("foe");
    expect(foe.actor.getCondition("stupefied").value).toBe(1);
    const handlers = hooksFor(s);
    globalThis.game.time.worldTime = 1000 + 43200;
    await handlers.updateWorldTime(1000 + 43200);
    expect(foe.actor.getCondition("stupefied").value).toBe(1);
    globalThis.game.time.worldTime = 1000 + 86400;
    await handlers.updateWorldTime(1000 + 86400);
    expect(foe.actor.getCondition("stupefied")).toBeNull();
    expect(foe.actor.itemTypes.effect).toEqual([]);
    expect(lines()).toMatch(/falls to 0/);
  });
  it("Vanth's Curse rises on a real createItem of dying", async () => {
    const s = wiredBoard({ ability: "vanth", live, degrees: { foe: "failure" } });
    await applyThrough(s);
    const foe = s.byId("foe");
    expect(foe.actor.getCondition("stupefied").value).toBe(2);
    const handlers = hooksFor(s);
    await handlers.createItem({ type: "condition", slug: "dying", actor: foe.actor });
    expect(foe.actor.getCondition("stupefied").value).toBe(3);
  });
});

// #2381 Task 4 WIRING: group C through the same real entries. Offer: getPendingAgentTurn. Execution: applyAgentDecision (real save roller,
// real applyNpcAbilityDegree and its condition-expiry store, real effect creator). Compulsion: the real candidate builder for the carrier's own
// turn. Attacked rule: the real createChatMessage handler. Turn end: the real hook registration with the real core.
describe.each([[false], [true]])("group C through the real entries (live shape %s)", (live) => {
  const expiryOf = (s) => s.combat.getFlag(MODULE_ID, "npcAbilityExpiry") ?? [];
  const pickAndDecide = async (s, targetId) => {
    const p = await pending(s);
    turnState(s.combat).maneuverPicks = [{ type: "npcSelf", slug: ongoing(p)[0].slug, targetId, rationale: "r" }];
    await api.getPendingAgentTurn(s.combat);
    return api.applyAgentDecision(s.combat, "src", `npcSelf:${s.item.id}:${targetId}`, "r");
  };
  const nextRound = (s) => { globalThis.game.time.worldTime += 6; s.combat.round += 1; Object.assign(turnState(s.combat), { round: s.combat.round, actionsRemaining: 3 }); };
  const lines = () => globalThis.ChatMessage.create.mock.calls.map((c) => c[0]?.content ?? "").join("\n");

  it("Beckoning Call: one emanation entry, a failed save gives Fascinated through the real degree path, the record, the card, one action", async () => {
    const s = wiredBoard({ ability: "beckoning-29", live, foes: [{ id: "foe", gx: 2 }, { id: "foe2", gx: 3 }], degrees: { foe: "failure", foe2: "success" } });
    const out = ongoing(await pending(s));
    expect(out).toHaveLength(1);
    expect(out[0]).toMatchObject({ family: "ongoing", name: "Beckoning Call", cost: 1, targetId: "foe" });
    expect(out[0].affectedIds.sort()).toEqual(["foe", "foe2"]);
    await pickAndDecide(s, "foe");
    expect(s.byId("foe").actor.getCondition("fascinated")).toBeTruthy();
    expect(s.byId("foe2").actor.getCondition("fascinated")).toBeFalsy();
    expect(expiryOf(s).filter((e) => e.targetId === "foe" && e.conditionSlug === "fascinated")).toHaveLength(1);
    expect(s.combat.getFlag(MODULE_ID, "npcAbilityImmunity")[s.item.id].foe2).toBe(1000 + 86400);
    expect(ongoingOf(s.created.find((c) => c.target === "foe").doc)).toMatchObject({ outcome: "failure", expiresAt: 1006 });
    expect(turnState(s.combat).actionsRemaining).toBe(2);
    const record = logOf(s);
    expect(record.summary).toBe("Beckoning Call");
    expect(record.result.text).toMatch(/Beckoning Call: foe fails the Will DC 29 save \(Fascinated \(1 round\)/);
    expect(JSON.stringify(record)).toMatch(/moving closer to the rusalka/);
  });
  it("a second use a round later extends the real condition-expiry entry and adds no second record, no second Fascinated", async () => {
    const s = wiredBoard({ ability: "beckoning-29", live, degrees: { foe: "failure" } });
    await pickAndDecide(s, "foe");
    const [first] = expiryOf(s);
    nextRound(s);
    await pickAndDecide(s, "foe");
    const entries = expiryOf(s).filter((e) => e.targetId === "foe" && e.conditionSlug === "fascinated");
    expect(entries).toHaveLength(1);
    expect(entries[0].expiresAtWorldTime).toBe(first.expiresAtWorldTime + 6);
    expect(entries[0].expiry.untilRoundTurn.round).toBe(first.expiry.untilRoundTurn.round + 1);
    expect(s.created).toHaveLength(1);
    expect(ongoingOf(s.created[0].doc)).toMatchObject({ extendRounds: 1, expiresAt: 1012 });
    expect(logOf(s).result.text).toMatch(/extended by 1 round/);
  });
  it("Fiddle: a second use extends the creature that still carries it with no new save", async () => {
    const s = wiredBoard({ ability: "fiddle", live, foes: [{ id: "foe", gx: 2 }], degrees: { foe: "failure" } });
    await pickAndDecide(s, "foe");
    expect(s.byId("foe").actor.getCondition("off-guard")).toBeTruthy();
    const rolls = s.byId("foe").actor.saves.will.roll.mock.calls.length;
    nextRound(s);
    await pickAndDecide(s, "foe");
    expect(s.byId("foe").actor.saves.will.roll.mock.calls.length).toBe(rolls);
    expect(ongoingOf(s.created.find((c) => ongoingOf(c.doc)).doc)).toMatchObject({ extendRounds: 1 });
    expect(logOf(s).result.text).toMatch(/foe: still affected, no new save/);
  });
  it("the carrier's own turn is narrowed by the real candidate builder to the Stride toward the rusalka and ending the turn", async () => {
    const s = wiredBoard({ ability: "beckoning-29", live, foes: [{ id: "foe", gx: 9 }], degrees: { foe: "failure" } });
    await pickAndDecide(s, "foe");
    const foe = s.byId("foe");
    s.combat.combatant = foe;
    turnState(s.combat).combatantId = foe.id;
    turnState(s.combat).actionsRemaining = 3;
    const p = await api.getPendingAgentTurn(s.combat);
    const types = p.candidates.map((c) => c.type);
    expect(types.filter((t) => t !== "stride" && t !== "endTurn")).toEqual([]);
    expect(p.candidates.find((c) => c.type === "stride")).toMatchObject({ targetId: "src", posture: "approach" });
    expect(p.candidates.find((c) => c.type === "stride").summary).toMatch(/^Compelled by Beckoning Call/);
  });
  it("the real attack-roll handler: the rusalka's attack marks the carrier to be freed at the end of her turn; the real pf2e.endTurn hook then frees it", async () => {
    const s = wiredBoard({ ability: "beckoning-29", live, degrees: { foe: "failure" } });
    await pickAndDecide(s, "foe");
    const foe = s.byId("foe");
    globalThis.game.combats = { contents: [s.combat] };
    s.combat.scene.id = "s";
    foe.tokenId = "tok-foe";
    s.src.tokenId = "tok-src";
    const message = { flags: { pf2e: { context: { type: "attack-roll", target: { token: "Scene.s.Token.tok-foe" } } } }, speaker: { scene: "s", token: "tok-src" } };
    await api.handleAttackEndsCompulsion(message);
    expect(ongoingOf(s.created[0].doc).freeAtEndOf).toBe("src");
    expect(foe.actor.getCondition("fascinated")).toBeTruthy();
    const handlers = {};
    registerOngoingHooks({ on: (n, f) => (handlers[n] = f) }, { isActiveGM: () => true, deps: () => scheduleDeps(api.ONGOING_SCHEDULE_CORE) });
    await handlers["pf2e.endTurn"](foe, s.combat);
    expect(foe.actor.getCondition("fascinated")).toBeTruthy(); // the carrier's own turn end is not the rusalka's
    await handlers["pf2e.endTurn"](s.src, s.combat);
    expect(foe.actor.getCondition("fascinated")).toBeFalsy();
    expect(lines()).toMatch(/Beckoning Call on <strong>foe<\/strong> ends/);
  });
  // #3154 (refs #3135): an unlinked rusalka's attack (or a base-actor roll from a script) carries speaker.actor and no speaker.token.
  it.each([[{ scene: "s", token: null, alias: "src" }], [{ scene: "s" }]])("the real attack-roll handler with an unlinked rusalka (speaker %j) still marks the carrier to be freed", async (extra) => {
    const s = wiredBoard({ ability: "beckoning-29", live, degrees: { foe: "failure" } });
    await pickAndDecide(s, "foe");
    globalThis.game.combats = { contents: [s.combat] };
    s.combat.scene.id = "s";
    s.byId("foe").tokenId = "tok-foe";
    s.src.tokenId = "tok-src";
    s.src.actor.id = "act-src";
    await api.handleAttackEndsCompulsion({ flags: { pf2e: { context: { type: "attack-roll", target: { token: "Scene.s.Token.tok-foe" } } } }, speaker: { ...extra, actor: "act-src" } });
    expect(ongoingOf(s.created[0].doc).freeAtEndOf).toBe("src");
  });
  it("an unknown speaker token, or two combatants of the rusalka's actor, marks nothing", async () => {
    const s = wiredBoard({ ability: "beckoning-29", live, degrees: { foe: "failure" } });
    await pickAndDecide(s, "foe");
    globalThis.game.combats = { contents: [s.combat] };
    s.combat.scene.id = "s";
    s.byId("foe").tokenId = "tok-foe";
    s.src.tokenId = "tok-src";
    s.src.actor.id = "act-src";
    const msg = (speaker) => ({ flags: { pf2e: { context: { type: "attack-roll", target: { token: "Scene.s.Token.tok-foe" } } } }, speaker });
    await api.handleAttackEndsCompulsion(msg({ scene: "s", actor: "act-src", token: "elsewhere" }));
    expect(ongoingOf(s.created[0].doc).freeAtEndOf).toBeUndefined();
    const twin = { id: "twin", tokenId: "tok-twin", actor: { id: "act-src" } };
    if (live) s.combat.combatants = new Collection([...s.combat.combatants, twin]);
    else s.combat.combatants.push(twin);
    await api.handleAttackEndsCompulsion(msg({ scene: "s", actor: "act-src" }));
    expect(ongoingOf(s.created[0].doc).freeAtEndOf).toBeUndefined();
  });
  it("an attack by someone other than the rusalka changes nothing through the real handler", async () => {
    const s = wiredBoard({ ability: "beckoning-29", live, degrees: { foe: "failure" } });
    await pickAndDecide(s, "foe");
    globalThis.game.combats = { contents: [s.combat] };
    s.byId("foe").tokenId = "tok-foe";
    await api.handleAttackEndsCompulsion({ flags: { pf2e: { context: { type: "attack-roll", target: { token: "Scene.s.Token.tok-foe" } } } }, speaker: { scene: "s", token: "tok-other" } });
    expect(ongoingOf(s.created[0].doc).freeAtEndOf).toBeUndefined();
  });
  it("Worm Trill: the worm's real attack on a failure ends the fascination now", async () => {
    const s = wiredBoard({ ability: "trill", live, degrees: { foe: "failure" } });
    await pickAndDecide(s, "foe");
    const foe = s.byId("foe");
    globalThis.game.combats = { contents: [s.combat] };
    foe.tokenId = "tok-foe";
    s.src.tokenId = "tok-src";
    await api.handleAttackEndsCompulsion({ flags: { pf2e: { context: { type: "attack-roll", target: { token: "Scene.s.Token.tok-foe" } } } }, speaker: { scene: "s", token: "tok-src" } });
    expect(foe.actor.getCondition("fascinated")).toBeFalsy();
    expect(expiryOf(s)).toEqual([]);
  });
  it("a frost worm ally does not block Worm Trill through the real turn builder and decision path; a non-frost worm ally does", async () => {
    const frost = wiredBoard({ ability: "trill", live, foes: [{ id: "foe", gx: 1 }, { id: "ally", gx: 2, disposition: -1, name: "Frost Worm", traits: ["animal", "cold"] }], degrees: { foe: "failure" } });
    const out = ongoing(await pending(frost));
    expect(out).toHaveLength(1);
    expect(out[0].affectedIds).toEqual(["foe"]);
    await pickAndDecide(frost, "foe");
    expect(frost.byId("foe").actor.getCondition("fascinated")).toBeTruthy();
    expect(frost.byId("ally").actor.saves.will.roll).not.toHaveBeenCalled();
    const other = wiredBoard({ ability: "trill", live, foes: [{ id: "foe", gx: 1 }, { id: "ally", gx: 2, disposition: -1, name: "Giant Worm", traits: ["animal"] }] });
    expect(ongoing(await pending(other))).toEqual([]);
  });
  it("Fiddle: a success gives the 10-minute immunity and nothing else", async () => {
    const s = wiredBoard({ ability: "fiddle", live, foes: [{ id: "foe", gx: 2 }], degrees: { foe: "success" } });
    await pickAndDecide(s, "foe");
    expect(s.combat.getFlag(MODULE_ID, "npcAbilityImmunity")[s.item.id].foe).toBe(1000 + 600);
    expect(s.byId("foe").actor.getCondition("off-guard")).toBeFalsy();
    expect(s.created).toEqual([]);
  });
});
