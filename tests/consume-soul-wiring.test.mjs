// #2832 Task 3 WIRING (lesson #2663: a rule that exists but is never reached passes unit tests and fails live): Consume Soul through the REAL
// entry points the game uses. Offering: getPendingAgentTurn -> computeNpcSelfEntries -> buildNpcSelfVocabulary/Candidates. Execution:
// applyAgentDecision -> executeNpcSelfCandidate -> executeConsumeSoul -> the real applyNpcSelfHeal. The card: recordAgentAction ->
// describeAgentAction. The real Obcisidaemon item from the pf2e 8.7.2 pack. Nothing here calls an executor or a builder directly.
import { readFileSync } from "node:fs";
import { describe, it, expect, beforeAll, beforeEach, afterEach, vi } from "vitest";
import { setSoulTable } from "../scripts/consume-soul.mjs";
import { describeAgentAction } from "../scripts/agent-action-display.mjs";
import { soulSetup, pending, turnState, soulPick, MODULE_ID } from "./helpers/consume-soul-fixture.mjs";
import { checkPf2eDataDir } from "../tools/lib/pf2e-data-dir.mjs";

const load = (rel) => JSON.parse(readFileSync(new URL(`../${rel}`, import.meta.url), "utf8"));
const TABLES = { "npc-consume-soul": load("data/npc-consume-soul.json") };
const pack = checkPf2eDataDir();

let api;
beforeAll(async () => {
  globalThis.fetch = vi.fn(async (url) => {
    const hit = Object.entries(TABLES).find(([k]) => String(url).includes(k));
    return { ok: true, json: async () => (hit ? hit[1] : { version: 1, entries: [] }) };
  });
  api = await import("../scripts/dungeon-combat.mjs");
});
beforeEach(() => setSoulTable(null));
afterEach(() => { setSoulTable(null); vi.restoreAllMocks(); });

const soul = (p) => p.npcSelfVocabulary.filter((e) => e.family === "consumeSoul");
const decide = (s, effect) => api.applyAgentDecision(s.combat, "daemon", `npcSelf:${s.item.id}:${effect}`, "r");
const logOf = (s) => s.combat.getFlag(MODULE_ID, "agentLog").at(-1);
const FIRE_WEAK = [{ id: "foe", gx: 2, weaknesses: [{ type: "fire", value: 5 }] }];

describe.each([[false], [true]])("the real turn builder offers Consume Soul (live shape %s)", (live) => {
  it("an Obcisidaemon at 40% HP is offered Healing (one 2-action entry)", async () => {
    const entries = soul(await pending(api, soulSetup({ live, hp: { value: 170, max: 425 } })));
    expect(entries).toHaveLength(1);
    expect(entries[0]).toMatchObject({ type: "npcSelf", family: "consumeSoul", cost: 2, slug: "consume-soul", effect: "healing", name: "Consume Soul" });
    expect(entries[0].summary).toBe("Consume Soul: Healing 8d8+64");
  });
  it("at full HP against a fire-weak foe it is offered Empower Weapon with greater flaming", async () => {
    const entries = soul(await pending(api, soulSetup({ live, foes: FIRE_WEAK })));
    expect(entries.map((e) => e.effect)).toEqual(["weapon:greater-flaming"]);
    expect(entries[0].summary).toBe("Consume Soul: Empower Weapon (greater-flaming)");
  });
  it("with no weapon Strike it is offered Empower Spell, and with nothing to do nothing at all", async () => {
    expect(soul(await pending(api, soulSetup({ live, weapon: false }))).map((e) => e.effect)).toEqual(["spell"]);
    expect(soul(await pending(api, soulSetup({ live, weapon: false, spell: false })))).toEqual([]);
  });
  it("is not offered with 1 action left, or with a changed text", async () => {
    expect(soul(await pending(api, soulSetup({ live, actions: 1, hp: { value: 100, max: 425 } })))).toEqual([]);
    const changed = soulSetup({ live, hp: { value: 100, max: 425 } });
    changed.item.system.description.value += "<p>Extra.</p>";
    expect(soul(await pending(api, changed))).toEqual([]);
  });
  it("the markers reach the real builder: Healing stays offered, the same Empower is not", async () => {
    expect(soul(await pending(api, soulSetup({ live, hp: { value: 100, max: 425 }, markers: [{ mode: "spell" }] }))).map((e) => e.effect)).toEqual(["healing"]);
    expect(soul(await pending(api, soulSetup({ live, weapon: false, markers: [{ mode: "spell" }] })))).toEqual([]);
    expect(soul(await pending(api, soulSetup({ live, foes: FIRE_WEAK, markers: [{ mode: "weapon", rune: "greater-flaming" }] }))).map((e) => e.effect)).toEqual(["weapon:greater-frost"]);
  });
  it("is not offered a second time in the turn, and not by the other creatures' Consume Soul texts", async () => {
    const s = soulSetup({ live, hp: { value: 100, max: 425 }, picks: [soulPick()] });
    await pending(api, s);
    await decide(s, "healing");
    turnState(s.combat).actionsRemaining = 3;
    turnState(s.combat).maneuverPicks = [];
    expect(soul(await pending(api, s))).toEqual([]);
    for (const rel of ["pathfinder-monster-core-2/ravener.json", "blood-lords-bestiary/book-5-a-taste-of-ashes/urbulinex.json", "spore-war-bestiary/book-3-a-voice-in-the-blight/the-python.json"]) {
      const other = soulSetup({ live, hp: { value: 100, max: 425 } });
      const real = JSON.parse(readFileSync(`${pack.packsDir}/${rel}`, "utf8")).items.find((i) => i.name === "Consume Soul");
      Object.assign(other.item, { name: real.name, system: real.system });
      expect(soul(await pending(api, other)), rel).toEqual([]);
    }
  });
});

describe.each([[false], [true]])("the real decision path executes Consume Soul (live shape %s)", (live) => {
  it("Healing: regains HP through the real self-heal, spends 2 actions, records the use, logs the card", async () => {
    const s = soulSetup({ live, hp: { value: 170, max: 425 }, healTotal: 100, picks: [soulPick()] });
    await pending(api, s);
    await decide(s, "healing");
    expect(s.formulas.filter((f) => f !== "1")).toEqual(["8d8+64"]); // the "1" is a roll another leaf makes
    expect(s.actor.system.attributes.hp.value).toBe(270);
    expect(turnState(s.combat).actionsRemaining).toBe(1);
    expect(s.combat.getFlag(MODULE_ID, "abilityRecharge")).toBeTruthy();
    const record = logOf(s);
    expect(record.summary).toBe("Consume Soul");
    expect(record.result.text).toMatch(/Healing: heals 100 HP/);
    expect(record.result.tone).toBe("success");
    expect(record.cost).toBe(2);
    expect(JSON.stringify(record)).toMatch(/can't be resurrected/);
  });
  it("Empower Weapon: creates the rune effect on the creature for the Halberd, spends 2 actions", async () => {
    const s = soulSetup({ live, foes: FIRE_WEAK, picks: [soulPick()] });
    await pending(api, s);
    await decide(s, "weapon:greater-flaming");
    expect(s.created).toHaveLength(1);
    expect(s.created[0].system.rules[0]).toMatchObject({ key: "AdjustStrike", property: "property-runes", value: "greater-flaming", definition: ["item:id:halberd1"] });
    expect(s.created[0].system.duration).toMatchObject({ value: 1, unit: "rounds", expiry: "turn-end" });
    expect(turnState(s.combat).actionsRemaining).toBe(1);
    expect(logOf(s).result.text).toMatch(/Halberd gains the greater-flaming rune/);
  });
  it("the dispatcher loads the table itself: a cache cleared after the offer does not lose the use", async () => {
    const s = soulSetup({ live, hp: { value: 170, max: 425 }, picks: [soulPick()] });
    await pending(api, s);
    setSoulTable(null);
    await decide(s, "healing");
    expect(s.actor.system.attributes.hp.value).toBe(270);
  });
  it("Empower Spell: creates the status-bonus effect", async () => {
    const s = soulSetup({ live, weapon: false, picks: [soulPick()] });
    await pending(api, s);
    await decide(s, "spell");
    expect(s.created[0].system.rules).toEqual([{ key: "FlatModifier", selector: ["spell-attack", "spell-dc"], type: "status", value: 2 }]);
    expect(turnState(s.combat).actionsRemaining).toBe(1);
  });
  it("the card text through describeAgentAction", () => {
    const d = describeAgentAction({ type: "npcSelf", name: "Consume Soul", targetId: null }, { performed: true, text: "Consume Soul: Healing: heals 100 HP", tone: "success" });
    expect(d.result).toEqual({ text: "Consume Soul: Healing: heals 100 HP", tone: "success" });
  });
  it("a use that went stale after the offer (healed back to full) spends nothing", async () => {
    const s = soulSetup({ live, hp: { value: 170, max: 425 }, picks: [soulPick()] });
    await pending(api, s);
    s.actor.system.attributes.hp.value = 425;
    await decide(s, "healing");
    expect(s.formulas.filter((f) => f !== "1")).toEqual([]);
    expect(turnState(s.combat).actionsRemaining).toBe(3);
    expect(s.combat.getFlag(MODULE_ID, "abilityRecharge")).toBeUndefined();
  });
});
