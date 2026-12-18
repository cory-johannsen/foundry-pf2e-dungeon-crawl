// #2382 WIRING (lesson #2663: a rule that exists but is never reached passes unit tests and fails live): the ended-by abilities through the
// REAL entry points the game uses. Offering: getPendingAgentTurn -> computeNpcSelfEntries -> buildNpcSelfVocabulary/Candidates. Execution:
// applyAgentDecision -> executeNpcSelfCandidate -> executeEndedBy with the real save roller, degree applier and effect creator. Escape: the real
// summon-vocabulary builder, the AI's escapeWeb candidate and the generalised flash-web executor. Real pf2e 8.7.2 items. Nothing here calls the
// executor or a candidate builder of the new files directly.
import { readFileSync } from "node:fs";
import { describe, it, expect, beforeAll, beforeEach, afterEach, vi } from "vitest";
import { setEndedByTable, endedByOf } from "../scripts/npc-ended-by.mjs";
import { computeReadyNpcAbilities } from "../scripts/combat-leaves-3.mjs";
import { computeNpcSummonEntries } from "../scripts/combat-leaves-4.mjs";
import { describeAgentAction } from "../scripts/agent-action-display.mjs";
import { buildNpcSummonVocabulary } from "../scripts/npc-summon-vocabulary.mjs";
import { endedBoard, MODULE_ID } from "./helpers/ended-by-fixture.mjs";
import { turnState } from "./helpers/feat-execution-fixture.mjs";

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

const pending = async (s) => api.getPendingAgentTurn(s.combat);
const ended = (p) => p.npcSelfVocabulary.filter((e) => e.family === "endedBy");
const decide = (s, targetId) => api.applyAgentDecision(s.combat, "src", `npcSelf:${s.item.id}:${targetId}`, "r");
const logOf = (s) => s.combat.getFlag(MODULE_ID, "agentLog").at(-1);
const pick = (slug, targetId = "foe") => [{ type: "npcSelf", slug, targetId, rationale: "r" }];
const cards = () => globalThis.ChatMessage.create.mock.calls.map((c) => c[0]).filter((m) => m?.flags?.[MODULE_ID]?.endedByCard);

describe.each([[false], [true]])("the real turn builder offers the ended-by abilities (live shape %s)", (live) => {
  it("Hair Snare is offered against an adjacent foe and not at 10 feet; a changed text is not offered", async () => {
    const out = ended(await pending(endedBoard({ ability: "hair", live })));
    expect(out).toHaveLength(1);
    expect(out[0]).toMatchObject({ type: "npcSelf", family: "endedBy", name: "Hair Snare", cost: 1, targetId: "foe" });
    expect(ended(await pending(endedBoard({ ability: "hair", live, foes: [{ id: "foe", gx: 2 }] })))).toEqual([]);
    expect(ended(await pending(endedBoard({ ability: "hair", live, itemOver: (i) => { i.system.description.value += "<p>Extra.</p>"; } })))).toEqual([]);
  });
  it("Viscous Choke is offered to 30 feet for an air-breathing foe, not at 35 feet, not for an aquatic one, not with too few actions", async () => {
    expect(ended(await pending(endedBoard({ ability: "choke", live, foes: [{ id: "foe", gx: 6 }] })))).toHaveLength(1);
    expect(ended(await pending(endedBoard({ ability: "choke", live, foes: [{ id: "foe", gx: 7 }] })))).toEqual([]);
    expect(ended(await pending(endedBoard({ ability: "choke", live, foes: [{ id: "foe", gx: 2, traits: ["aquatic"] }] })))).toEqual([]);
    expect(ended(await pending(endedBoard({ ability: "choke", live, actions: 1 })))).toEqual([]);
  });
  it("the reviewed texts do not also reach the report-only save reader (no double offer)", async () => {
    for (const ability of ["hair", "choke", "chalk", "web"]) {
      const s = endedBoard({ ability, live, foes: [{ id: "foe", gx: 1 }] });
      await pending(s);
      const ready = computeReadyNpcAbilities(s.combat, s.src, s.targets);
      expect([...ready.readySingleTargetAbilities, ...ready.readyAreaAbilities].map((a) => a.name), ability).toEqual([]);
      expect((await pending(s)).npcSelfVocabulary.filter((e) => e.name === s.item.name), ability).toHaveLength(1);
    }
  });
});

describe.each([[false], [true]])("the real decision path executes the ended-by abilities (live shape %s)", (live) => {
  it("Hair Snare, failure: the item's own -10 all-speeds penalty on a record effect with Escape DC 21, one spent action, the card", async () => {
    const s = endedBoard({ ability: "hair", live, degrees: { foe: "failure" }, picks: pick("hair-snare") });
    await pending(s);
    await decide(s, "foe");
    expect(s.saved).toEqual([{ target: "foe", stat: "reflex", dc: 21 }]);
    expect(s.created).toHaveLength(1);
    const record = endedByOf(s.created[0].doc);
    expect(record).toMatchObject({ source: { combatantId: "src", itemName: "Hair Snare" }, escape: { dc: 21 }, interact: null });
    expect(s.created[0].source.system.rules).toEqual([{ key: "FlatModifier", selector: "all-speeds", type: "circumstance", value: -10 }]);
    expect(s.created[0].source.system.duration.unit).toBe("unlimited");
    expect(s.byId("foe").actor.getCondition("immobilized")).toBeNull();
    expect(turnState(s.combat).actionsRemaining).toBe(2);
    expect(logOf(s).summary).toBe("Hair Snare");
    expect(logOf(s).result.text).toMatch(/foe fails the Reflex DC 21 save/);
  });
  it("Hair Snare, critical failure: Immobilized, and the record names the condition it applied", async () => {
    const s = endedBoard({ ability: "hair", live, degrees: { foe: "criticalFailure" }, picks: pick("hair-snare") });
    await pending(s);
    await decide(s, "foe");
    expect(s.byId("foe").actor.getCondition("immobilized")).toBeTruthy();
    expect(endedByOf(s.created[0].doc).grantedItemIds).toEqual(["cond-foe-immobilized"]);
  });
  it("Hair Snare, success: nothing happens but the action is spent", async () => {
    const s = endedBoard({ ability: "hair", live, degrees: { foe: "success" }, picks: pick("hair-snare") });
    await pending(s);
    await decide(s, "foe");
    expect(s.created).toEqual([]);
    expect(turnState(s.combat).actionsRemaining).toBe(2);
  });
  it("the AI victim's Escape: the real summon vocabulary offers it, the generalised executor rolls it against the record's DC, a success removes the effect and only its conditions, a failure leaves it", async () => {
    const s = endedBoard({ ability: "hair", live, foes: [{ id: "foe", gx: 1, type: "npc" }], degrees: { foe: "criticalFailure" }, picks: pick("hair-snare") });
    await pending(s);
    await decide(s, "foe");
    const foe = s.byId("foe");
    foe.actor.skills = { athletics: { mod: 8, roll: vi.fn(async () => { globalThis.game.messages.contents.push({ flags: { pf2e: { context: { outcome: "failure" } } } }); }) }, acrobatics: { mod: 2 } };
    const vocab = buildNpcSummonVocabulary({ npcSummonEntries: await computeNpcSummonEntries(s.combat, foe, 3) });
    const escape = vocab.filter((e) => e.type === "escapeWeb");
    expect(escape).toHaveLength(1);
    expect(escape[0]).toMatchObject({ cost: 1, dc: 21 });
    expect(escape[0].summary).toMatch(/Hair Snare/);
    // a failed roll leaves the effect and the condition
    const { executeEscapeWeb } = await import("../scripts/flash-web.mjs");
    const { webDeps } = await import("../scripts/combat-leaves-3.mjs");
    const fail = await executeEscapeWeb(foe, webDeps(s.combat));
    expect(fail).toMatchObject({ performed: true, freed: false });
    expect(foe.actor.itemTypes.effect).toHaveLength(1);
    expect(foe.actor.getCondition("immobilized")).toBeTruthy();
    // a success removes both
    foe.actor.skills.athletics.roll = vi.fn(async () => { globalThis.game.messages.contents.push({ flags: { pf2e: { context: { outcome: "success" } } } }); });
    const ok = await executeEscapeWeb(foe, webDeps(s.combat));
    expect(ok).toMatchObject({ performed: true, freed: true });
    expect(foe.actor.itemTypes.effect).toEqual([]);
    expect(foe.actor.getCondition("immobilized")).toBeNull();
  });
  it("Viscous Choke, failure: Remaining Air, a record effect with 3 Interacts (victim or adjacent), a 1-minute duration; a PLAYER victim gets the GM whisper card, an AI victim does not", async () => {
    const s = endedBoard({ ability: "choke", live, foes: [{ id: "foe", gx: 3, player: true }], degrees: { foe: "failure" }, picks: pick("viscous-choke") });
    await pending(s);
    await decide(s, "foe");
    const foe = s.byId("foe");
    expect(foe.actor.createEmbeddedDocuments.mock.calls.flatMap((c) => c[1]).some((d) => d.flags?.[MODULE_ID]?.saveOutcome?.kind === "remainingAir")).toBe(true);
    const record = endedByOf(s.created.find((c) => endedByOf(c.doc)).doc);
    expect(record).toMatchObject({ escape: null, interact: { needed: 3, done: 0, by: "victimOrAdjacent", then: { saveStat: "reflex", dc: 17, bonus: 2 } } });
    expect(s.created.find((c) => endedByOf(c.doc)).source.system.duration).toMatchObject({ value: 1, unit: "minutes" });
    expect(cards()).toHaveLength(1);
    expect(cards()[0].whisper).toEqual(["gm1"]);
    expect(cards()[0].content).toMatch(/Interact done \(1 of 3\)/);
    // the AI victim: no card
    globalThis.ChatMessage.create.mockClear();
    const a = endedBoard({ ability: "choke", live, foes: [{ id: "foe", gx: 3 }], degrees: { foe: "failure" }, picks: pick("viscous-choke") });
    await pending(a);
    await decide(a, "foe");
    expect(cards()).toEqual([]);
  });
  it("the card text through describeAgentAction", () => {
    const d = describeAgentAction({ type: "npcSelf", name: "Hair Snare", targetId: "foe" }, { performed: true, text: "Hair Snare: foe fails the Reflex DC 21 save", tone: "success" });
    expect(d.result).toEqual({ text: "Hair Snare: foe fails the Reflex DC 21 save", tone: "success" });
  });
  it("the dispatcher loads the table itself: a cache cleared after the offer does not lose the use", async () => {
    const s = endedBoard({ ability: "hair", live, degrees: { foe: "failure" }, picks: pick("hair-snare") });
    await pending(s);
    setEndedByTable(null);
    await decide(s, "foe");
    expect(s.created).toHaveLength(1);
  });
  it("a use that went stale after the offer (the foe left reach) spends nothing", async () => {
    const s = endedBoard({ ability: "hair", live, degrees: { foe: "failure" }, picks: pick("hair-snare") });
    await pending(s);
    s.byId("foe").token.x = 900;
    await decide(s, "foe");
    expect(s.created).toEqual([]);
    expect(turnState(s.combat).actionsRemaining).toBe(3);
  });
});
