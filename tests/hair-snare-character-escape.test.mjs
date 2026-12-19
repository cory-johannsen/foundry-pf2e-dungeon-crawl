// #2959: a held victim is offered Escape whatever its actor type. A Hair Snare (#2382) on a CHARACTER-type AI hero must offer Escape through the
// real turn builder (getPendingAgentTurn), and the chosen Escape (applyAgentDecision) must free the snare. The npc victim is the control: the
// #2382 wiring tests only ever built npc victims for the Escape, which hid the actor-type gate in computeNpcSummonEntries/computeAreaMoveEntries.
// Real pf2e 8.7.2 Hair Snare (Korred). The character is live-shaped: type "character", items an embedded Collection, system.skills keyed as a
// character's (athletics/acrobatics with a rank, no npc `lore`/`modifier` rows), traits a Set, conditions on actor.itemTypes.condition.
import { readFileSync } from "node:fs";
import { describe, it, expect, beforeAll, beforeEach, afterEach, vi } from "vitest";
import { setEndedByTable } from "../scripts/npc-ended-by.mjs";
import { Collection, endedBoard, MODULE_ID } from "./helpers/ended-by-fixture.mjs";

const load = (rel) => JSON.parse(readFileSync(new URL(`../${rel}`, import.meta.url), "utf8"));
const TABLES = { "npc-ended-by-abilities": load("data/npc-ended-by-abilities.json"), "npc-grab-save-abilities": load("data/npc-grab-save-abilities.json") };

let api;
beforeAll(async () => {
  globalThis.fetch = vi.fn(async (url) => {
    const hit = Object.entries(TABLES).find(([k]) => String(url).includes(k));
    return { ok: true, json: async () => (hit ? hit[1] : { version: 1, entries: [] }) };
  });
  api = await import("../scripts/dungeon-combat.mjs");
});
beforeEach(() => setEndedByTable(null));
afterEach(() => { setEndedByTable(null); vi.restoreAllMocks(); });

const SKILL_OUTCOME = (outcome) => vi.fn(async () => { globalThis.game.messages.contents.push({ flags: { pf2e: { context: { outcome } } } }); });

/** The snare is put on the foe by the real Hair Snare execution, then the turn passes to the held foe (an AI-controlled victim). */
async function heldBoard({ type, live }) {
  const s = endedBoard({ ability: "hair", live, foes: [{ id: "foe", gx: 1, type }], degrees: { foe: "criticalFailure" }, picks: [{ type: "npcSelf", slug: "hair-snare", targetId: "foe", rationale: "r" }] });
  await api.getPendingAgentTurn(s.combat);
  await api.applyAgentDecision(s.combat, "src", `npcSelf:${s.item.id}:foe`, "r");
  const foe = s.byId("foe");
  const actor = foe.actor;
  actor.type = type;
  if (type === "character") {
    actor.items = new Collection([]);
    actor.system.skills = { athletics: { rank: 1, modifier: 8 }, acrobatics: { rank: 1, modifier: 2 } };
    actor.system.details = { level: { value: 5 } };
  }
  actor.skills = { athletics: { mod: 8, roll: SKILL_OUTCOME("failure") }, acrobatics: { mod: 2, roll: vi.fn() } };
  await s.combat.setFlag(MODULE_ID, "agentTurnState", { combatantId: "foe", round: 1, turn: 1, actionsRemaining: 3, mapIncrement: 0, maneuverPicks: [], counter: 2 });
  s.combat.combatant = foe;
  s.combat.turn = 1;
  expect(actor.itemTypes.effect).toHaveLength(1); // the snare record is on the victim
  return { s, foe, actor };
}
const escapeOffers = (p) => (p?.npcSummonVocabulary ?? []).filter((e) => e.type === "escapeWeb");

describe.each([["npc"], ["character"]])("a %s victim held by a Hair Snare", (type) => {
  describe.each([[false], [true]])("live shape %s", (live) => {
    it("is offered Escape by the real turn builder, and the chosen Escape frees the snare on success only", async () => {
      const { s, actor } = await heldBoard({ type, live });
      const pending = await api.getPendingAgentTurn(s.combat);
      const offers = escapeOffers(pending);
      expect(offers, `${type} victim offered Escape`).toHaveLength(1);
      expect(offers[0]).toMatchObject({ cost: 1, dc: 21 });
      expect(offers[0].summary).toMatch(/Hair Snare/);
      const pick = [{ type: "escapeWeb", slug: offers[0].slug, rationale: "r" }];
      const choose = async (n) => {
        await s.combat.setFlag(MODULE_ID, "agentTurnState", { combatantId: "foe", round: 1, turn: 1, actionsRemaining: 3, mapIncrement: 0, maneuverPicks: pick, counter: n });
        const id = (await api.getPendingAgentTurn(s.combat)).candidates.find((c) => c.type === "escapeWeb")?.id;
        expect(id, "the Escape is a decidable candidate").toBeTruthy();
        await api.applyAgentDecision(s.combat, "foe", id, "r");
      };
      await choose(2);
      expect(actor.itemTypes.effect, "a failed Escape leaves the snare").toHaveLength(1);
      actor.skills.athletics.roll = SKILL_OUTCOME("success");
      await choose(3);
      expect(actor.itemTypes.effect, "a successful Escape frees the snare").toEqual([]);
      expect(actor.getCondition("immobilized")).toBeNull();
    });
  });
});

// The other hold sources behind the same gate (#2959): a mist, a rune and a Flash Web hold a character-type creature like an npc.
describe.each([["npc"], ["character"]])("a %s creature held by a mist, a rune or a web", (type) => {
  const heldFoe = async () => {
    const s = endedBoard({ ability: "hair", live: true, foes: [{ id: "foe", gx: 1, type }] });
    const foe = s.byId("foe");
    foe.actor.type = type;
    return { s, foe };
  };
  const offered = async (s, foe, kind, actions = 3) => (await import("../scripts/combat-leaves-4.mjs")).computeNpcSummonEntries(s.combat, foe, actions).then((es) => es.filter((e) => e.type === kind));
  it("is offered Escape the mist and Escape the rune from the token's marker", async () => {
    const { s, foe } = await heldFoe();
    expect(await offered(s, foe, "escapeMist")).toEqual([]);
    foe.token.getFlag = () => ({ zoneRegionId: "reg0", escapeDC: 20 });
    expect(await offered(s, foe, "escapeMist")).toHaveLength(1);
    expect(await offered(s, foe, "escapeRune")).toHaveLength(1);
    expect(await offered(s, foe, "escapeMist", 0)).toEqual([]);
    const { computeAreaMoveEntries } = await import("../scripts/combat-leaves-4.mjs"); // the area-move builder's own gate
    expect(computeAreaMoveEntries(s.combat, foe, 3).filter((e) => e.type === "escapeMist")).toHaveLength(1);
  });
  it("is offered Escape the web from a Flash Web marker", async () => {
    const { s, foe } = await heldFoe();
    foe.actor.itemTypes.effect = [{ id: "web1", type: "effect", isExpired: false, flags: { [MODULE_ID]: { agentSelfEffect: true, flashWeb: { sourceTokenId: "t", lockedCondition: "sickened", escapeDc: 20 } } } }];
    const out = await offered(s, foe, "escapeWeb");
    expect(out).toHaveLength(1);
    expect(out[0]).toMatchObject({ dc: 20, cost: 1 });
  });
});
