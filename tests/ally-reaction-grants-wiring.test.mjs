// #1949 Task 4 WIRING (lesson #2663: a rule that exists but is never reached passes unit tests and fails live): I Am the Law!, Bark Orders and
// Artificer's Command through the REAL entry points the game uses. Offering: getPendingAgentTurn -> computeNpcSelfEntries -> buildNpcSelfVocabulary.
// Execution: applyAgentDecision -> executeNpcSelfCandidate -> executeAllyReactionGrant -> the real npcStrikeSeries / rollAndApplyStrikeAtVariantMarked
// (the allies' Strikes), the real strideByPosture (the Step) and the real markReactionUsed (the live `reactionUsed` record). The card: recordAgentAction.
// Real pf2e 8.7.2 items (the Grand Inquisitor, Laslunn, the Kholo Sergeant, Ulistul). Nothing here calls an executor or a builder directly.
import { readFileSync } from "node:fs";
import { describe, it, expect, beforeAll, beforeEach, afterEach, vi } from "vitest";
import { setGrantTable } from "../scripts/ally-reaction-grants.mjs";
import { setAllySingleTable } from "../scripts/npc-ally-single-table.mjs";
import { grantSetup, turnState, MODULE_ID, G } from "./helpers/ally-reaction-grants-fixture.mjs";
import { pending } from "./helpers/word-of-advice-fixture.mjs";

const load = (rel) => JSON.parse(readFileSync(new URL(`../${rel}`, import.meta.url), "utf8"));
const TABLES = { "npc-ally-reaction-grants": load("data/npc-ally-reaction-grants.json"), "npc-ally-single-effects": load("data/npc-ally-single-effects.json") };
const SINGLE = load("tests/fixtures/npc-ally-single-slice.json");

let api;
beforeAll(async () => {
  globalThis.fetch = vi.fn(async (url) => {
    const hit = Object.entries(TABLES).find(([k]) => String(url).includes(k));
    return { ok: true, json: async () => (hit ? hit[1] : { version: 1, entries: [] }) };
  });
  api = await import("../scripts/dungeon-combat.mjs");
});
beforeEach(() => {
  setGrantTable(null);
  setAllySingleTable(null);
  const docs = {};
  for (const e of SINGLE.effects) {
    docs[`Compendium.pf2e.bestiary-effects.Item.${e.id}`] = {
      slug: e.name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/(^-|-$)/g, ""), name: e.name, system: { rules: e.system.rules, duration: e.system.duration },
      toObject() { return { _id: "orig", name: this.name, type: "effect", system: { rules: structuredClone(e.system.rules), duration: { ...e.system.duration } } }; },
    };
  }
  globalThis.__effectDocs = docs;
});
afterEach(() => { setGrantTable(null); setAllySingleTable(null); vi.restoreAllMocks(); });

const grants = (p) => p.npcSelfVocabulary.filter((e) => e.family === "allyReactionGrant");
const pick = (slug) => ({ type: "npcSelf", slug, rationale: "grant" });
const decide = (s, id = s.item.id) => api.applyAgentDecision(s.combat, "user", `npcSelf:${id}`, "r");
const logOf = (s) => s.combat.getFlag(MODULE_ID, "agentLog").at(-1);
const ONE_FOE = [{ id: "foe", gx: 4 }];

describe("the real turn builder offers I Am the Law!", () => {
  it.each([[false], [true]])("one 2-action entry naming the three best lower-level AI allies, none for a player's character, a spent ally or a higher-level one (live shape %s)", async (live) => {
    const s = grantSetup({
      which: "law", live, foes: ONE_FOE, spent: ["spent"],
      allies: [{ id: "a", gx: 3, mod: 12 }, { id: "b", gx: 5, mod: 11 }, { id: "c", gx: 3, mod: 10 }, { id: "d", gx: 5, mod: 9 }, { id: "player", gx: 3, agent: false }, { id: "spent", gx: 3, mod: 30 }, { id: "boss", gx: 3, level: 15, mod: 30 }],
    });
    const out = grants(await pending(api, s));
    expect(out).toHaveLength(1);
    expect(out[0]).toMatchObject({ type: "npcSelf", family: "allyReactionGrant", cost: 2, name: "I Am the Law!", slug: "i-am-the-law", itemId: s.item.id, affectedIds: ["a", "b", "c"] });
  });
  it("is not offered with one action left, a changed text or a character actor", async () => {
    expect(grants(await pending(api, grantSetup({ which: "law", foes: ONE_FOE, actions: 1 })))).toEqual([]);
    const changed = grantSetup({ which: "law", foes: ONE_FOE });
    changed.item.system.description.value += "<p>Extra.</p>";
    expect(grants(await pending(api, changed))).toEqual([]);
    const pc = grantSetup({ which: "law", foes: ONE_FOE });
    pc.user.actor.type = "character";
    expect(grants(await pending(api, pc))).toEqual([]);
  });
});

describe("the real decision path executes I Am the Law!", () => {
  it.each([[false], [true]])("each chosen ally Strikes at variant 0 with a +2 status modifier on the roll and its reaction is recorded; the user spends 2 actions and no MAP (live %s)", async (live) => {
    const s = grantSetup({ which: "law", live, foes: ONE_FOE, allies: [{ id: "a", gx: 3 }, { id: "b", gx: 5 }], picks: [pick("i-am-the-law")] });
    await pending(api, s);
    await decide(s);
    expect(s.rolled.map((r) => [r.allyId, r.variant])).toEqual([["a", 0], ["b", 0]]);
    for (const r of s.rolled) expect(r.args.modifiers?.map((m) => [m.type, m.modifier])).toContainEqual(["status", 2]);
    expect(s.combat.getFlag(MODULE_ID, "reactionUsed")).toEqual({ a: 1, b: 1 });
    expect(turnState(s.combat).actionsRemaining).toBe(1);
    expect(turnState(s.combat).mapIncrement).toBe(0);
    const record = logOf(s);
    expect(record.summary).toBe("I Am the Law!");
    expect(record.result.text).toMatch(/a Strikes foe: hit.*b Strikes foe: hit/);
    expect(record.cost).toBe(2);
  });
  it("a player-controlled ally is named on the card and takes no action", async () => {
    const s = grantSetup({ which: "law", foes: ONE_FOE, allies: [{ id: "a", gx: 3 }, { id: "pc", gx: 3, name: "Valeros", agent: false }], picks: [pick("i-am-the-law")] });
    await pending(api, s);
    await decide(s);
    expect(s.rolled.map((r) => r.allyId)).toEqual(["a"]);
    expect(logOf(s).result.text).toMatch(/Valeros.*player-controlled.*not granted/);
    expect(s.combat.getFlag(MODULE_ID, "reactionUsed")).toEqual({ a: 1 });
  });
  it("a use that went stale (the only ally died after the offer) spends nothing and records nothing", async () => {
    const s = grantSetup({ which: "law", foes: ONE_FOE, picks: [pick("i-am-the-law")] });
    await pending(api, s);
    s.allies[0].isDefeated = true;
    await decide(s);
    expect(s.rolled).toEqual([]);
    expect(turnState(s.combat).actionsRemaining).toBe(3);
    expect(s.combat.getFlag(MODULE_ID, "reactionUsed")).toEqual({});
  });
});

describe("the real turn builder and decision path run Bark Orders", () => {
  it.each([["laslunn"], ["kholo"]])("%s: one 1-action entry per use; each hearing ally with no foe in reach really Steps one square and its reaction is recorded; the user spends 1 action", async (which) => {
    const s = grantSetup({ which, foes: [{ id: "foe", gx: 9 }], allies: [{ id: "a", gx: 3 }, { id: "engaged", gx: 8 }, { id: "deaf", gx: 3, conditions: ["deafened"] }, { id: "pc", gx: 3, agent: false }], picks: [pick("bark-orders")] });
    const offer = grants(await pending(api, s));
    expect(offer).toHaveLength(1);
    expect(offer[0]).toMatchObject({ cost: 1, name: "Bark Orders", affectedIds: ["a"] });
    const startX = s.allies[0].token.x;
    await decide(s);
    expect(s.allies[0].token.x).toBe(startX + G); // a Step is one square, through the real stride planner
    expect(s.allies[1].token.x).toBe(8 * G);
    expect(s.combat.getFlag(MODULE_ID, "reactionUsed")).toEqual({ a: 1 });
    expect(turnState(s.combat).actionsRemaining).toBe(2);
    expect(logOf(s).result.text).toMatch(/a Steps toward foe/);
  });
});

describe("Artificer's Command through the real turn builder", () => {
  it("Ulistul offers it as a free action to a lower-level construct that perceives her, and to no one else", async () => {
    const s = grantSetup({
      which: "artificer", foes: ONE_FOE, actions: 3,
      allies: [{ id: "ok", gx: 3, level: 10, traits: ["construct"] }, { id: "equal", gx: 3, level: 11, traits: ["construct"] }, { id: "flesh", gx: 3, level: 3 }, { id: "unseen", gx: 3, level: 3, traits: ["construct"] }],
      detection: { user: { unseen: "undetected" } },
    });
    globalThis.fromUuid = vi.fn(async (uuid) => globalThis.__effectDocs[uuid] ?? null); // installGlobals (inside grantSetup) resets it
    const p = await pending(api, s);
    const offered = p.npcSelfVocabulary.filter((e) => e.name === "Artificer's Command");
    expect(offered.map((e) => [e.family, e.cost, e.targetId])).toEqual([["allyEffectSingle", 0, "ok"]]);
  });
});
