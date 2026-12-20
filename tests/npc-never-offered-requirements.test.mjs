import { readFileSync } from "node:fs";
import { describe, it, expect, beforeAll, beforeEach, afterEach, vi } from "vitest";
import { NEVER_OFFERED_REQUIREMENT_ABILITIES, LEFT_OUT_CORPSE_ABILITIES, setCorpseTable } from "../scripts/npc-corpse-table.mjs";
import { setGrabSaveTable } from "../scripts/npc-grab-save.mjs";
import { auditRow, SCREEN_ABILITY_TICKETS } from "../tools/npc-self-audit.mjs";
import { descriptionHash } from "../scripts/npc-prose-table.mjs";
import { parseSelfAbility } from "../scripts/npc-self-parse.mjs";
import { installNine, corpseToken, record, SELF_SLICE } from "./helpers/requirement-nine-fixture.mjs";
import { ability, opponent, setup, withConditions } from "./helpers/npc-strike-fixture.mjs";

// #3041 Task 4: the seven abilities (and Canker Cultist's Consume Flesh) that are correctly never offered, with their reasons, recorded
// in code, in the audit and in the golden (tests/fixtures/npc-self-ability-audit.json), each pinned by descriptionHash.
const golden = JSON.parse(readFileSync(new URL("./fixtures/npc-self-ability-audit.json", import.meta.url), "utf8"));
const COUNTS = { "Drain Thoughts": 4, "Drain Qi": 3, "Drink Blood": 1, "Absorb Memories": 1, "Restore My Masterpiece": 1, "Hunter's Onslaught": 1, "One for All": 1 };
const TICKETS = { "Drain Thoughts": 1684, "Drain Qi": 1684, "Drink Blood": 1684, "Absorb Memories": 1685, "Restore My Masterpiece": 1759, "Hunter's Onslaught": 1760, "One for All": 1758 };
const entryOf = (actor, name) => SELF_SLICE.find((e) => e.actor === actor && e.name === name);
const rowsOfList = NEVER_OFFERED_REQUIREMENT_ABILITIES.flatMap((x) => x.creatures.map((c) => ({ ...c, ability: x.ability, reason: x.reason, ticket: x.ticket })));

describe("the never-offered list", () => {
  it("holds exactly the seven abilities with their creature counts, tickets and non-empty reasons", () => {
    expect(NEVER_OFFERED_REQUIREMENT_ABILITIES.map((x) => x.ability).sort()).toEqual(Object.keys(COUNTS).sort());
    for (const x of NEVER_OFFERED_REQUIREMENT_ABILITIES) {
      expect(x.creatures, x.ability).toHaveLength(COUNTS[x.ability]);
      expect(x.ticket, x.ability).toBe(TICKETS[x.ability]);
      expect(x.reason.length, x.ability).toBeGreaterThan(30);
    }
    expect(rowsOfList).toHaveLength(12);
    expect(Object.isFrozen(NEVER_OFFERED_REQUIREMENT_ABILITIES)).toBe(true);
  });
  it("the reasons say what the text asks for that the module cannot do", () => {
    const reason = (a) => NEVER_OFFERED_REQUIREMENT_ABILITIES.find((x) => x.ability === a).reason;
    expect(reason("Drain Thoughts")).toMatch(/memor/i);
    expect(reason("Drain Qi")).toMatch(/ki|qi/i);
    expect(reason("Drink Blood")).toMatch(/venom/i);
    expect(reason("Absorb Memories")).toMatch(/flesh on its bones/i);
    expect(reason("Restore My Masterpiece")).toMatch(/fleshwarping/i);
    expect(reason("Hunter's Onslaught")).toMatch(/favored game/i);
    expect(reason("One for All")).toMatch(/stack/i);
  });
  it("every listed creature is a real slice row whose text still has the pinned hash and is parsed by nobody", () => {
    for (const c of rowsOfList) {
      const e = entryOf(c.actor, c.ability);
      expect(e, `${c.actor}: ${c.ability}`).toBeTruthy();
      expect(descriptionHash(e.item.system.description.value), `${c.actor}: ${c.ability}`).toBe(c.descriptionHash);
      expect(parseSelfAbility(e.item), `${c.actor}: ${c.ability}`).toBeNull();
    }
  });
  it("Canker Cultist's Consume Flesh stays in the corpse list with its reason (a carried lump of flesh the module has no item for)", () => {
    const canker = LEFT_OUT_CORPSE_ABILITIES.find((x) => x.actor === "Canker Cultist");
    expect(canker.reason).toMatch(/lump of decaying flesh/);
    expect(LEFT_OUT_CORPSE_ABILITIES.map((x) => x.actor).sort()).toEqual(["Brensen Firecask", "Cacodaemon", "Canker Cultist", "Enduring Zombie Hulk", "Leng Ghoul", "Soul Glutton", "Tyrroicese", "Zombie Horse", "Zombie Riding Horse", "Zombie Warhorse"]); // #3045
  });
});

describe("the audit", () => {
  const generic = "a Requirements clause outside the closed predicate set (Grabbed/Paralyzed target in reach, corpse, adjacent object, held item)";
  it("marks each listed row correctlyNeverOffered with its own reason instead of the generic blocker, and leaves its shape", () => {
    for (const c of rowsOfList) {
      const row = auditRow(entryOf(c.actor, c.ability));
      expect(row, `${c.actor}: ${c.ability}`).toMatchObject({ family: null, summary: null, correctlyNeverOffered: true, blockedBy: c.reason });
      expect(row.blockedBy).not.toBe(generic);
    }
    const canker = auditRow(entryOf("Canker Cultist", "Consume Flesh"));
    expect(canker).toMatchObject({ correctlyNeverOffered: true, shape: "requirementPredicate" });
    expect(canker.blockedBy).toMatch(/lump of decaying flesh/);
  });
  it("a changed text drops the mark, so the golden row differs (the golden fails on a changed text)", () => {
    for (const c of [...rowsOfList, { actor: "Canker Cultist", ability: "Consume Flesh" }]) {
      const e = entryOf(c.actor, c.ability);
      const changed = structuredClone(e);
      changed.item.system.description.value += "<p>Extra.</p>";
      const row = auditRow(changed);
      expect(row.correctlyNeverOffered, `${c.actor}: ${c.ability}`).toBeUndefined();
      const committed = golden.rows.find((r) => r.creature === c.actor && r.ability === c.ability);
      expect(committed.correctlyNeverOffered, `${c.actor}: ${c.ability}`).toBe(true);
      expect(JSON.stringify(row)).not.toBe(JSON.stringify(committed));
    }
  });
  it("the screen's ability map carries the reasons as neverOffered for the abilities all of whose rows are left out", () => {
    for (const ability of ["Drain Thoughts", "Drain Qi", "Absorb Memories", "Restore My Masterpiece", "Hunter's Onslaught", "One for All"]) {
      expect(SCREEN_ABILITY_TICKETS[ability], ability).toEqual({ neverOffered: NEVER_OFFERED_REQUIREMENT_ABILITIES.find((x) => x.ability === ability).reason });
    }
    expect(SCREEN_ABILITY_TICKETS["Consume Flesh"]).toEqual({ neverOffered: LEFT_OUT_CORPSE_ABILITIES.find((x) => x.actor === "Canker Cultist").reason });
    expect(SCREEN_ABILITY_TICKETS["Drink Blood"]).toBe(1684); // 25 other Drink Blood rows are modeled; Zinogyvaz's row carries its own mark
  });
});

describe("the golden", () => {
  const row = (actor, name) => golden.rows.find((r) => r.creature === actor && r.ability === name);
  it("every listed row is marked correctlyNeverOffered with the list's reason, and no other row is", () => {
    for (const c of rowsOfList) expect(row(c.actor, c.ability), `${c.actor}: ${c.ability}`).toMatchObject({ family: null, correctlyNeverOffered: true, blockedBy: c.reason });
    expect(golden.rows.filter((r) => r.correctlyNeverOffered)).toHaveLength(21); // #3045: + Feast x4, Soak Cap, Subsume, Soul Gorge, Soul Lock
    expect(row("Canker Cultist", "Consume Flesh")).toMatchObject({ correctlyNeverOffered: true });
  });
  it("Consume Flesh (four texts) and There, There are modeled", () => {
    expect(row("Skaveling", "Consume Flesh")).toMatchObject({ family: "selfHeal" });
    expect(row("Skaveling", "Consume Flesh").summary).toContain("3d6");
    expect(row("Kanker", "Consume Flesh")).toMatchObject({ family: "selfHeal" });
    expect(row("Kanker", "Consume Flesh").summary).toContain("7d6");
    expect(row("Ghast Cultist", "Consume Flesh")).toMatchObject({ family: "selfHeal" });
    expect(row("Ghast Cultist", "Consume Flesh").summary).toContain("5d6");
    expect(row("Yurgak", "Consume Flesh")).toMatchObject({ family: "corpseHealEffect" });
    expect(row("Yurgak", "Consume Flesh").summary).toContain("7d6");
    expect(row("Demom", "There, There")).toMatchObject({ family: null, shape: "handledElsewhere", handlers: ["grabSave"] });
  });
  it("the ranked remainder lists the six whole abilities as neverOffered with no ticket", () => {
    for (const [ability, reason] of [...NEVER_OFFERED_REQUIREMENT_ABILITIES.filter((x) => x.ability !== "Drink Blood").map((x) => [x.ability, x.reason]), ["Consume Flesh", LEFT_OUT_CORPSE_ABILITIES.find((x) => x.actor === "Canker Cultist").reason]]) {
      const g = golden.remainder.ranked.find((x) => x.ability === ability);
      expect(g, ability).toMatchObject({ shape: "requirementPredicate", neverOffered: reason });
      expect(g, ability).not.toHaveProperty("ticket");
    }
  });
});

describe("the real turn never offers them (a world with a fresh corpse, a Grabbed held creature, a Paralyzed neighbour and a bleeding one)", () => {
  let api;
  beforeAll(async () => { api = await import("../scripts/dungeon-combat.mjs"); });
  beforeEach(() => installNine());
  afterEach(() => { setCorpseTable(null); setGrabSaveTable(null); vi.restoreAllMocks(); });
  const names = rowsOfList.map((c) => c.ability).concat(["Consume Flesh"]);
  it.each([...rowsOfList.map((c) => [c.actor, c.ability]), ["Canker Cultist", "Consume Flesh"]])("%s: %s is not in the vocabulary", async (actor, name) => {
    const src = entryOf(actor, name).item;
    const item = ability({ name: src.name, description: src.system.description.value, cost: src.system.actions.value, traits: src.system.traits.value });
    const held = opponent("held", 2, 1, { hp: 20 });
    withConditions(held, ["grabbed"]);
    const para = opponent("para", 1, 2, { hp: 20 });
    withConditions(para, ["paralyzed"]);
    const corpse = corpseToken("c1", 0, 1, record(10_000 - 120));
    const picks = ["held", "para", "c1"].map((targetId) => ({ type: "npcSelf", slug: src.name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/(^-|-$)/g, ""), targetId, rationale: "x" }));
    const w = setup({ item, strikes: [], opponents: [held, para], picks, npcGx: 1, npcGy: 1 });
    w.npc.actor.items = [item];
    w.npc.actor.system.attributes.hp = { value: 5, max: 60 };
    w.combat.scene.tokens = [corpse];
    const base = w.combat.getFlag;
    w.combat.getFlag = (m, k) => (k === "grabs" ? { npc: { targets: [{ targetId: "held", round: 1 }] } } : base(m, k));
    const pending = await api.getPendingAgentTurn(w.combat);
    expect(pending.npcSelfVocabulary.filter((e) => names.includes(e.name))).toEqual([]);
    expect(pending.candidates.filter((c) => c.type === "npcSelf")).toEqual([]);
  });
});
