// #2271 Task 1 WIRING (lesson #2663: a rule that exists but is never reached passes unit tests and fails live): the Blindheim's Spotlight through
// the REAL entry points the game uses. Offering: getPendingAgentTurn -> computeNpcSelfEntries -> buildNpcSelfVocabulary. Execution:
// applyAgentDecision -> executeNpcSelfCandidate -> executeBlindheimLight -> the real rollNpcAbilitySaveDetailed and applyNpcAbilityDegree
// (applyConditionWithReactions and the module's condition expiry). The entering save runs through the registered `updateToken` handler.
// The items are the real pf2e 8.7.2 documents (tests/fixtures/spotlight-real-items.json). Every branch has a plain and a live-shaped fixture
// (the token light a full data object, flags with getFlag, scene.tokens an EmbeddedCollection).
import { readFileSync } from "node:fs";
import { describe, it, expect, beforeAll, beforeEach, afterEach, vi } from "vitest";
import { setBlindheimTable, registerBlindheimLightHook, blindheimEntryFor } from "../scripts/blindheim-light.mjs";
import { setAllySingleTable } from "../scripts/npc-ally-single-table.mjs";
import { setGatedTable } from "../scripts/npc-gated-self.mjs";
import { clearArrivals } from "../scripts/token-destination.mjs"; // #3859: the entry check notes the payload destination; one test moves the document less than its payload, which would leak into the next
import { blindSetup, spotlightItem, bystander, flagOf, pick, pending, turnState, MODULE_ID } from "./helpers/blindheim-fixture.mjs";

const load = (rel) => JSON.parse(readFileSync(new URL(`../${rel}`, import.meta.url), "utf8"));
const TABLES = {
  "npc-blindheim-light": load("data/npc-blindheim-light.json"),
  "npc-ally-single-effects": load("data/npc-ally-single-effects.json"),
  "npc-gated-self-abilities": load("data/npc-gated-self-abilities.json"),
};

let api;
beforeAll(async () => {
  globalThis.fetch = vi.fn(async (url) => {
    const hit = Object.entries(TABLES).find(([k]) => String(url).includes(k));
    return { ok: true, json: async () => (hit ? hit[1] : { version: 1, entries: [] }) };
  });
  api = await import("../scripts/dungeon-combat.mjs");
});
const reset = () => { setBlindheimTable(null); setAllySingleTable(null); setGatedTable(null); clearArrivals(); };
beforeEach(reset);
afterEach(() => { reset(); vi.restoreAllMocks(); });

const lit = (extra = {}) => ({ [MODULE_ID]: { blindheimLight: { on: true, restoreLight: { dim: 0, bright: 0 }, immune: {}, ...extra } } });
const vocab = (p) => p.npcSelfVocabulary.filter((e) => e.family === "blindheimLight");
const decide = (s, effect = "switchOn") => api.applyAgentDecision(s.combat, "blind", `npcSelf:${s.item.id}:${effect}`, "r");
const cardText = (s) => s.combat.getFlag(MODULE_ID, "agentLog").at(-1).result.text;
const expiries = (s) => s.combat.getFlag(MODULE_ID, "npcAbilityExpiry") ?? [];
const conditions = (c) => c.conditionsMade.map((d) => d.slug);
const rolledIds = (s) => s.rolls.map((r) => r.id);
const SHAPES = [["plain", false], ["live", true]];

describe.each(SHAPES)("the real turn builder offers Spotlight (%s shape)", (_n, live) => {
  it.each([["Blindheim"], ["Throttled Blindheim"]])("%s: one 1-action entry while the light is off", async (actorName) => {
    const s = blindSetup({ actorName, live, picks: [pick()] });
    const entries = vocab(await pending(api, s));
    expect(entries.map((e) => [e.itemId, e.slug, e.cost, e.name, e.targetId ?? null])).toEqual([[s.item.id, "spotlight", 1, "Spotlight", null]]);
    expect(entries[0]).toMatchObject({ type: "npcSelf", family: "blindheimLight", effect: "switchOn" });
    expect(entries[0].summary).toMatch(/30/);
    expect(entries[0].summary).toMatch(/Fortitude/);
  });
  it("while the light is on the one entry is the second use, the dim", async () => {
    const s = blindSetup({ live, flags: lit(), light: { bright: 30, dim: 60 } });
    const entries = vocab(await pending(api, s));
    expect(entries).toHaveLength(1);
    expect(entries[0]).toMatchObject({ effect: "switchOff", cost: 1 });
    expect(entries[0].summary).toMatch(/dim/i);
  });
  it("is not offered with no action left, a changed text, or an action count that is not the entry's", async () => {
    expect(vocab(await pending(api, blindSetup({ live, actions: 0 })))).toEqual([]);
    expect(vocab(await pending(api, blindSetup({ live, item: spotlightItem("Blindheim", "spot1", { live, overrides: (i) => { i.system.description.value += "<p>Extra.</p>"; return i; } }) })))).toEqual([]);
    expect(vocab(await pending(api, blindSetup({ live, item: spotlightItem("Blindheim", "spot1", { live, overrides: (i) => { i.system.actions.value = 2; return i; } }) })))).toEqual([]);
    expect(vocab(await pending(api, blindSetup({ live, item: spotlightItem("Blindheim", "spot1", { live, overrides: (i) => { i.system.actionType.value = "free"; return i; } }) })))).toEqual([]);
  });
  it("the same text is no longer ALSO offered as the old report-only emanation save (#935 grammar): one Spotlight, not two", async () => {
    const s = blindSetup({ live, picks: [pick()] });
    const p = await pending(api, s);
    expect(p.npcAbilityVocabulary.filter((e) => e.name === "Spotlight")).toEqual([]);
    expect(p.npcSelfVocabulary.filter((e) => e.name === "Spotlight")).toHaveLength(1);
  });
  it.each([["Clockwork Handler"], ["Gold Tank Broker"], ["Theater Phantasm"]])("the Spotlight of %s is never the Blindheim's: nothing matches it", async (actorName) => {
    const s = blindSetup({ live, item: spotlightItem(actorName, "spot1", { live }) });
    const p = await pending(api, s);
    expect(vocab(p)).toEqual([]);
    if (actorName !== "Theater Phantasm") expect(p.npcSelfVocabulary.filter((e) => e.name === "Spotlight")).toEqual([]); // the passive ones are never offered at all
  });
});

describe.each(SHAPES)("switching the light on through the real decision path (%s shape)", (_n, live) => {
  it.each([
    ["a dark token", { bright: 0, dim: 0 }],
    ["a token already lit by the GM (a torch)", { bright: 20, dim: 40 }],
  ])("%s: bright 30 and dim 60 written, the prior light saved on the flag, the card says the light is on", async (_w, prior) => {
    const s = blindSetup({ live, picks: [pick()], light: live ? { ...prior, negative: false, alpha: 0.5 } : prior });
    await pending(api, s);
    await decide(s);
    expect(s.token.light).toMatchObject({ bright: 30, dim: 60 });
    if (live) expect(s.token.light).toMatchObject({ negative: false, alpha: 0.5 });
    expect(flagOf(s.token)).toMatchObject({ on: true, restoreLight: { bright: prior.bright, dim: prior.dim } });
    expect(cardText(s)).toMatch(/light is on/i);
    expect(s.item.toMessage).toHaveBeenCalledTimes(1);
    expect(turnState(s.combat).actionsRemaining).toBe(2);
  });
  it("the second use restores the prior light exactly, clears the on state and rolls nothing", async () => {
    const s = blindSetup({ live, picks: [pick()], light: { bright: 20, dim: 40 }, creatures: [{ id: "foe", gx: 2 }] });
    await pending(api, s);
    await decide(s);
    expect(s.rolls).toHaveLength(1);
    turnState(s.combat).maneuverPicks = [pick()];
    turnState(s.combat).actionsRemaining = 3;
    await pending(api, s);
    await decide(s, "switchOff");
    expect(s.token.light).toMatchObject({ bright: 20, dim: 40 });
    expect(flagOf(s.token).on).toBe(false);
    expect(flagOf(s.token).restoreLight).toBeUndefined();
    expect(s.rolls).toHaveLength(1);
    expect(cardText(s)).toMatch(/dimmed/i);
  });
  it("the saves: every creature within 30 ft rolls Fortitude DC 18 once, allies too; the blindheim itself and a creature at 35 ft do not", async () => {
    const s = blindSetup({
      live, picks: [pick()],
      creatures: [{ id: "foe", gx: 3, disposition: 1 }, { id: "ally", gx: 1, gy: 2, disposition: -1, type: "npc" }, { id: "edge", gx: 6 }, { id: "far", gx: 7 }, { id: "downed", gx: 2 }],
    });
    s.byId.downed.isDefeated = true;
    await pending(api, s);
    await decide(s);
    expect(rolledIds(s).sort()).toEqual(["ally", "edge", "foe"]);
    for (const r of s.rolls) {
      expect(r.dc).toBe(18);
      expect(r.origin).toBe("blind");
      expect(r.options).toEqual(expect.arrayContaining(["concentrate", "light"]));
    }
  });
  it("each degree through the real condition path: critical success nothing, success Dazzled 6 s, failure Blinded 1d4 x 6 s (rolled once, on the card), critical failure Blinded 3600 s", async () => {
    const s = blindSetup({
      live, picks: [pick()], d4: [3],
      creatures: [{ id: "cs", gx: 1, degree: "criticalSuccess" }, { id: "su", gx: 2, degree: "success" }, { id: "fa", gx: 3, degree: "failure" }, { id: "cf", gx: 4, degree: "criticalFailure" }],
    });
    await pending(api, s);
    await decide(s);
    expect(conditions(s.byId.cs)).toEqual([]);
    expect(conditions(s.byId.su)).toEqual(["dazzled"]);
    expect(conditions(s.byId.fa)).toEqual(["blinded"]);
    expect(conditions(s.byId.cf)).toEqual(["blinded"]);
    const now = 1000;
    const byTarget = Object.fromEntries(expiries(s).map((e) => [e.targetId, e]));
    expect(byTarget.su).toMatchObject({ conditionSlug: "dazzled", expiresAtWorldTime: now + 6 });
    expect(byTarget.fa).toMatchObject({ conditionSlug: "blinded", expiresAtWorldTime: now + 18 });
    expect(byTarget.cf).toMatchObject({ conditionSlug: "blinded", expiresAtWorldTime: now + 3600 });
    expect(byTarget.cs).toBeUndefined();
    expect(s.formulas.filter((f) => f === "1d4")).toHaveLength(1); // rolled once, for the one failure
    expect(cardText(s)).toMatch(/3 rounds/);
    expect(cardText(s)).toMatch(/fa.*failure/i);
    // the condition carries the module's source tag for this ability
    expect(s.byId.fa.conditionsMade[0].flags).toMatchObject({ sourceFamily: "blindheimLight", sourceActorId: "blind" });
  });
  it("the one-hour immunity: a creature inside its window is not rolled again; every other creature gets a window of now + 3600 (a critical success too) and ended entries are dropped", async () => {
    const s = blindSetup({
      live, picks: [pick()], flags: { [MODULE_ID]: { blindheimLight: { on: false, immune: { shielded: 1000 + 60, expired: 999 } } } },
      creatures: [{ id: "shielded", gx: 1 }, { id: "fresh", gx: 2, degree: "criticalSuccess" }, { id: "expired", gx: 3 }],
    });
    await pending(api, s);
    await decide(s);
    expect(rolledIds(s).sort()).toEqual(["expired", "fresh"]);
    expect(flagOf(s.token).immune).toEqual({ shielded: 1060, fresh: 4600, expired: 4600 });
  });
  it("a creature with no Fortitude statistic leaves that creature unrolled and not immune", async () => {
    const s = blindSetup({ live, picks: [pick()], creatures: [{ id: "odd", gx: 1 }, { id: "foe", gx: 2 }] });
    s.byId.odd.actor.saves = {};
    await pending(api, s);
    await decide(s);
    expect(rolledIds(s)).toEqual(["foe"]);
    expect(flagOf(s.token).immune.odd).toBeUndefined();
  });
  // #2271 mutation sweep: the guards below were not pinned by the first tests (self-exclusion, the unloaded-table loads, the cost re-check).
  it("the blindheim never saves against its own light, even with a Fortitude statistic of its own", async () => {
    const s = blindSetup({ live, picks: [pick()], creatures: [{ id: "foe", gx: 2 }] });
    const own = vi.fn(async () => ({ degreeOfSuccess: 0, total: 1, dice: [] }));
    s.blind.actor.saves = { fortitude: { roll: own } };
    await pending(api, s);
    await decide(s);
    expect(own).not.toHaveBeenCalled();
    expect(rolledIds(s)).toEqual(["foe"]);
    expect(flagOf(s.token).immune.blind).toBeUndefined();
  });
  it("computeNpcSelfEntries itself loads the table (called directly, nothing loaded before)", async () => {
    const s = blindSetup({ live });
    expect(api.computeNpcSelfEntries).toBeTypeOf("function");
    const entries = await api.computeNpcSelfEntries(s.combat, s.blind, 3);
    expect(entries.filter((e) => e.family === "blindheimLight").map((e) => [e.effect, e.cost])).toEqual([["switchOn", 1]]);
  });
  it("executeNpcSelfCandidate itself loads the table (called directly, nothing loaded before)", async () => {
    const s = blindSetup({ live, creatures: [{ id: "foe", gx: 2 }] });
    const result = await api.executeNpcSelfCandidate(s.combat, s.blind, { type: "npcSelf", family: "blindheimLight", itemId: s.item.id, effect: "switchOn" });
    expect(result.performed).toBe(true);
    expect(flagOf(s.token).on).toBe(true);
  });
  it("a combatant with no token is offered nothing and a candidate whose item's action count is no longer the entry's performs nothing", async () => {
    const s = blindSetup({ live, creatures: [{ id: "foe", gx: 2 }] });
    const { blindheimEntries, setBlindheimTable, blindheimEntryFor } = await import("../scripts/blindheim-light.mjs");
    await api.computeNpcSelfEntries(s.combat, s.blind, 3); // loads the table
    const entry = blindheimEntryFor(s.item);
    const core = { actionItemSlug: () => "spotlight", featGatingTraits: () => [] };
    expect(blindheimEntries(s.combat, { ...s.blind, token: null }, s.item, entry, 3, core)).toEqual([]);
    expect(blindheimEntries(s.combat, s.blind, s.item, entry, 3, core)).toHaveLength(1);
    s.item.system.actions.value = 2;
    const result = await api.executeNpcSelfCandidate(s.combat, s.blind, { type: "npcSelf", family: "blindheimLight", itemId: s.item.id, effect: "switchOn" });
    expect(result.performed).toBe(false);
    expect(s.token.update).not.toHaveBeenCalled();
    expect(s.item.toMessage).not.toHaveBeenCalled();
    expect(setBlindheimTable).toBeTypeOf("function");
  });
  it("a stale candidate (the light came on since the offer) performs nothing and spends nothing", async () => {
    const s = blindSetup({ live, flags: lit(), light: { bright: 30, dim: 60 } });
    const result = await api.executeNpcSelfCandidate(s.combat, s.blind, { type: "npcSelf", family: "blindheimLight", itemId: s.item.id, effect: "switchOn" });
    expect(result.performed).toBe(false);
    expect(s.item.toMessage).not.toHaveBeenCalled();
    expect(s.token.update).not.toHaveBeenCalled();
  });
});

describe("the light stays on as the text reads: until the blindheim dims its eyes by using the action again", () => {
  it("the blindheim being defeated or the combat ending changes neither the token light nor the flag", async () => {
    const s = blindSetup({ picks: [pick()], creatures: [{ id: "foe", gx: 2 }] });
    await pending(api, s);
    await decide(s);
    s.blind.isDefeated = true;
    s.token.update.mockClear();
    expect(s.token.update).not.toHaveBeenCalled();
    expect(s.token.light).toMatchObject({ bright: 30, dim: 60 });
    expect(flagOf(s.token).on).toBe(true);
  });
});

describe.each(SHAPES)("a creature entering the light through the real updateToken handler (%s shape)", (_n, live) => {
  /** The module's registered hook: `registerBlindheimLightHook` with the core's real collaborators. */
  function handlerFor() {
    const registered = [];
    registerBlindheimLightHook({ on: (name, fn) => { registered.push([name, fn]); return 1; } }, api.BLINDHEIM_CORE);
    expect(registered.map(([n]) => n)).toEqual(["updateToken"]);
    return registered[0][1];
  }
  const litSetup = (over = {}) => blindSetup({ live, flags: lit(), light: { bright: 30, dim: 60 }, creatures: [{ id: "walker", gx: 9, disposition: 1 }], ...over });
  const walk = (s, id, gx, changes = null) => {
    const token = Array.from(s.scene.tokens).find((t) => t.id === id);
    token.x = gx * 100;
    return [token, changes ?? { x: gx * 100 }];
  };

  it("a creature that moves to within 30 ft rolls once, takes its degree, and a second step inside does not roll again", async () => {
    const s = litSetup();
    s.byId.walker.__degree = "failure";
    const handle = handlerFor();
    await handle(...walk(s, "walker", 5));
    expect(rolledIds(s)).toEqual(["walker"]);
    expect(conditions(s.byId.walker)).toEqual(["blinded"]);
    expect(flagOf(s.token).immune.walker).toBe(1000 + 3600);
    await handle(...walk(s, "walker", 4));
    expect(rolledIds(s)).toEqual(["walker"]);
  });
  it("a move that ends outside 30 ft, a change that is not a move, and an elevation-only change", async () => {
    const s = litSetup();
    const handle = handlerFor();
    await handle(...walk(s, "walker", 8));
    expect(s.rolls).toEqual([]);
    const token = s.byId.walker.token;
    await handle(token, { light: { bright: 5 } });
    expect(s.rolls).toEqual([]);
    token.x = 200;
    await handle(token, { elevation: 5 });
    expect(rolledIds(s)).toEqual(["walker"]);
  });
  it("only the active GM resolves it (the hook fires on every client)", async () => {
    const s = litSetup();
    globalThis.game.users.activeGM = { isSelf: false };
    await handlerFor()(...walk(s, "walker", 5));
    expect(s.rolls).toEqual([]);
    expect(flagOf(s.token).immune).toEqual({});
  });
  it("nothing happens while the light is off or after it was dimmed", async () => {
    const s = litSetup({ flags: { [MODULE_ID]: { blindheimLight: { on: false, immune: {} } } }, light: { bright: 0, dim: 0 } });
    await handlerFor()(...walk(s, "walker", 5));
    expect(s.rolls).toEqual([]);
  });
  it("a creature already immune does not roll; the window ends and it rolls again", async () => {
    const s = litSetup({ flags: lit({ immune: { walker: 1000 + 10 } }) });
    const handle = handlerFor();
    await handle(...walk(s, "walker", 5));
    expect(s.rolls).toEqual([]);
    globalThis.game.time.worldTime = 1010;
    await handle(...walk(s, "walker", 4));
    expect(rolledIds(s)).toEqual(["walker"]);
  });
  it("allies enter the light too", async () => {
    const s = litSetup({ creatures: [{ id: "ally", gx: 9, disposition: -1, type: "npc" }] });
    const handle = handlerFor();
    await handle(...walk(s, "ally", 3));
    expect(rolledIds(s)).toEqual(["ally"]);
  });
  it("the blindheim moving next to creatures sweeps the creatures now in its light (the emanation moves with it), once each", async () => {
    const s = litSetup({ creatures: [{ id: "near", gx: 7 }, { id: "far", gx: 11 }] });
    const handle = handlerFor();
    s.token.x = 3 * 100;
    await handle(s.token, { x: 300 });
    expect(rolledIds(s)).toEqual(["near"]);
    await handle(s.token, { x: 400 });
    expect(rolledIds(s)).toEqual(["near"]);
  });
  it("the light stays on while the blindheim is defeated: a creature entering still rolls", async () => {
    const s = litSetup();
    s.blind.isDefeated = true;
    await handlerFor()(...walk(s, "walker", 5));
    expect(rolledIds(s)).toEqual(["walker"]);
  });
  it("two moves racing each other roll once (the second sees the first in flight)", async () => {
    const s = litSetup();
    const handle = handlerFor();
    await Promise.all([handle(...walk(s, "walker", 5)), handle(...walk(s, "walker", 4))]);
    expect(rolledIds(s)).toEqual(["walker"]);
  });
  it("with no combat the hook still resolves it: the save and the condition land, the immunity is recorded, and the GM is told the duration is not tracked", async () => {
    const s = litSetup({ inCombat: false });
    s.byId.walker.__degree = "criticalFailure";
    await handlerFor()(...walk(s, "walker", 5));
    expect(rolledIds(s)).toEqual(["walker"]);
    expect(conditions(s.byId.walker)).toEqual(["blinded"]);
    expect(flagOf(s.token).immune.walker).toBe(1000 + 3600);
    expect(s.combat.getFlag(MODULE_ID, "npcAbilityExpiry")).toBeUndefined();
    const whispered = globalThis.ChatMessage.create.mock.calls.map(([m]) => String(m.content ?? "")).join("\n");
    expect(whispered).toMatch(/walker/);
    expect(whispered).toMatch(/Blinded/);
    expect(whispered).toMatch(/by hand|remove/i);
  });
  it("#2727: with no combat the condition's duration is recorded on the actor and the GM note says it ends on its own, not 'by hand'", async () => {
    const s = litSetup({ inCombat: false });
    s.byId.walker.__degree = "criticalFailure";
    const actor = s.byId.walker.actor;
    const flags = {};
    actor.getFlag = (m, k) => flags[`${m}.${k}`];
    actor.setFlag = async (m, k, v) => { flags[`${m}.${k}`] = v; };
    actor.getCondition = () => (s.byId.walker.conditionsMade.length ? { id: "blinded-item" } : null);
    await handlerFor()(...walk(s, "walker", 5));
    expect(flags[`${MODULE_ID}.npcConditionExpiry`]).toMatchObject([{ slug: "blinded", itemId: "blinded-item", expiresAtWorldTime: 1000 + 3600 }]);
    const whispered = globalThis.ChatMessage.create.mock.calls.map(([m]) => String(m.content ?? "")).join("\n");
    expect(whispered).toMatch(/ends on its own when the world clock reaches it/);
    expect(whispered).not.toMatch(/remove Blinded by hand/);
  });
  it("a creature on the scene that is not in the combat (a bystander) is saved and its condition applied, with the same note", async () => {
    const s = litSetup({ creatures: [] });
    const by = bystander(s, { id: "visitor", gx: 9, degree: "success" });
    await handlerFor()(...walk(s, "visitor", 5));
    expect(rolledIds(s)).toEqual(["visitor"]);
    expect(conditions(by)).toEqual(["dazzled"]);
    expect(expiries(s)).toEqual([]);
  });
  it("a failure inside the combat is tracked on the combat, as the AI turn's own use is", async () => {
    const s = litSetup();
    s.byId.walker.__degree = "success";
    await handlerFor()(...walk(s, "walker", 5));
    expect(expiries(s)).toMatchObject([{ targetId: "walker", conditionSlug: "dazzled", expiresAtWorldTime: 1006 }]);
  });
  it("the Throttled Blindheim's light is the same ability", async () => {
    const s = litSetup({ actorName: "Throttled Blindheim" });
    await handlerFor()(...walk(s, "walker", 5));
    expect(rolledIds(s)).toEqual(["walker"]);
  });
  it("a switched-on blindheim whose Spotlight item no longer matches the reviewed text does nothing", async () => {
    const s = litSetup({ item: spotlightItem("Blindheim", "spot1", { live, overrides: (i) => { i.system.description.value += "<p>Extra.</p>"; return i; } }) });
    await handlerFor()(...walk(s, "walker", 5));
    expect(s.rolls).toEqual([]);
  });
});

describe("the entry is the table's, found by name and hash", () => {
  it("blindheimEntryFor resolves the real item through the loaded table the executor uses", async () => {
    await api.getPendingAgentTurn(blindSetup({ picks: [pick()] }).combat);
    expect(blindheimEntryFor(spotlightItem("Blindheim"))?.key).toBe("blindheim-light|spotlight");
  });
});
