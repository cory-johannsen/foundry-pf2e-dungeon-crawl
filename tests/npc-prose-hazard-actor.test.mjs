import { describe, it, expect, vi, beforeEach } from "vitest";
import { readFileSync } from "node:fs";
import { buildNpcProseVocabulary } from "../scripts/npc-prose-abilities.mjs";
import { executeNpcProseCandidate } from "../scripts/npc-prose-execute.mjs";
import { descriptionHash } from "../scripts/npc-prose-table.mjs";
import { buildNpcSelfCandidates } from "../scripts/agent-candidates.mjs";
import { checkPf2eDataDir } from "../tools/lib/pf2e-data-dir.mjs";

// #1966 (live failure on 0.134.133): a crowd is a `hazard`-type actor in pf2e, and buildNpcProseVocabulary served only
// npc actors, so Catchy Slogan was never offered. The first tests started from a hand-built vocabulary entry or an
// npc-typed actor and never met that gate. These go actor -> buildNpcProseVocabulary -> the model's pick ->
// buildNpcSelfCandidates -> executeNpcProseCandidate with a hazard-typed actor.
const table = JSON.parse(readFileSync(new URL("../data/npc-prose-abilities.json", import.meta.url), "utf8"));
const slice = JSON.parse(readFileSync(new URL("./fixtures/npc-self-ability-slice.json", import.meta.url), "utf8")).entries;
const sliceItem = (actor, name) => slice.find((r) => r.actor === actor && r.name === name).item;
const data = checkPf2eDataDir();
const CATCHY = "catchy-slogan|crowd";

const pickAll = (vocabulary) => buildNpcSelfCandidates({
  npcSelfVocabulary: vocabulary,
  picks: vocabulary.map((v) => ({ type: "npcSelf", slug: v.slug, itemId: v.itemId, targetId: null, rationale: "r" })),
});

/** The live shape (compendium: type hazard, system {attributes, details, saves, traits}; itemTypes.action an Array of action items). */
function crowd({ type = "hazard", item = { ...structuredClone(sliceItem("Violent Crowd", "Catchy Slogan")), id: "i1", type: "action", toMessage: vi.fn(async () => {}), update: vi.fn() } } = {}) {
  const actor = { name: "Violent Crowd", uuid: "Actor.crowd1", type, level: 9, system: { details: { level: { value: 9 } } }, items: [item], itemTypes: { action: [item], effect: [] }, getFlag: () => undefined, hasCondition: () => false, rollOptions: {} };
  const combatant = { id: "cb1", name: "Violent Crowd", actor, token: { id: "tk", x: 500, y: 500, width: 1, height: 1 } };
  const hazard = { token: { id: "trap", name: "Spear Launcher" }, actor: { id: "a-trap", type: "hazard", name: "Spear Launcher" } };
  const deps = {
    table,
    actorActionItems: (a) => a.itemTypes.action,
    actionItemSlug: (i) => i.name.toLowerCase().replace(/\W+/g, "-"),
    isAbilityRecharged: () => true,
    buffableHazardsNear: vi.fn(() => [hazard]),
    opposingCanReach: vi.fn(() => true),
    loadEffectSource: vi.fn(async () => ({ name: "Effect: Catchy Slogan", type: "effect", system: { duration: { value: 1, unit: "rounds" }, rules: [] } })),
    worldTime: () => 7000,
    applyHazardBuff: vi.fn(async () => true),
  };
  return { item, actor, combatant, deps, hazard, combat: { id: "c1", round: 2, scene: {} } };
}

beforeEach(() => {
  vi.spyOn(console, "warn").mockImplementation(() => {});
  vi.spyOn(console, "error").mockImplementation(() => {});
});

describe("a hazard-typed crowd gets Catchy Slogan (#1966)", () => {
  it("offers it for a hazard-typed actor (it returned [] for every non-npc actor before)", () => {
    const s = crowd();
    expect(s.actor.type).toBe("hazard");
    const vocab = buildNpcProseVocabulary(s.combat, s.combatant, 3, s.deps);
    expect(vocab).toEqual([expect.objectContaining({ type: "npcSelf", family: "prose", entryKey: CATCHY, mode: "on", cost: 1 })]);
    expect(vocab[0].summary).toContain("1 hazard within 30 ft");
  });
  it("goes on through the pick and the candidate builder to the executor, which buffs the hazard", async () => {
    const s = crowd();
    const [candidate] = pickAll(buildNpcProseVocabulary(s.combat, s.combatant, 3, s.deps));
    expect(candidate).toMatchObject({ family: "prose", entryKey: CATCHY, mode: "on" });
    const res = await executeNpcProseCandidate(s.combat, s.combatant, candidate, s.deps);
    expect(res.performed).toBe(true);
    expect(s.deps.applyHazardBuff).toHaveBeenCalled();
  });
  it("is still gated on a buffable trap in the emanation and an opposing creature that can reach it", () => {
    const none = crowd(); none.deps.buffableHazardsNear.mockReturnValue([]);
    expect(buildNpcProseVocabulary(none.combat, none.combatant, 3, none.deps)).toEqual([]);
    const cant = crowd(); cant.deps.opposingCanReach.mockReturnValue(false);
    expect(buildNpcProseVocabulary(cant.combat, cant.combatant, 3, cant.deps)).toEqual([]);
    const broke = crowd();
    expect(buildNpcProseVocabulary(broke.combat, broke.combatant, 0, broke.deps)).toEqual([]);
  });
  it.skipIf(data.missing)("every real crowd item from the pack is offered on a hazard actor", () => {
    for (const n of ["violent", "unruly", "rowdy", "murderous"]) {
      const real = JSON.parse(readFileSync(`${data.packsDir}/pfs-season-7-bestiary/7-04/${n}-crowd.json`, "utf8"));
      expect(real.type, n).toBe("hazard");
      const item = { ...real.items.find((i) => i.name === "Catchy Slogan"), id: "i1", type: "action" };
      const s = crowd({ item });
      expect(buildNpcProseVocabulary(s.combat, s.combatant, 3, s.deps).map((e) => e.entryKey), n).toEqual([CATCHY]);
    }
  });
});

describe("only the entries that need a hazard actor are served to one (#1966)", () => {
  /** A hazard actor carrying `name`'s text, with the table entry pinned to that text. */
  const carrying = (key, name, cost, html) => {
    const entry = { ...structuredClone(table.find((e) => e.key === key)), fixture: { name, cost, descriptionHash: descriptionHash(html) } };
    const item = { id: "x1", name, type: "action", system: { description: { value: html }, actions: { value: cost }, frequency: null }, toMessage: vi.fn(async () => {}), update: vi.fn() };
    const s = crowd({ item });
    s.deps.table = [entry];
    return s;
  };
  it("a hazard actor carrying another prose entry's text is not offered it", () => {
    const keys = table.filter((e) => e.key !== CATCHY && (e.requirements ?? []).length === 0 && e.cost === 1).slice(0, 5).map((e) => e.key);
    expect(keys.length).toBeGreaterThan(0);
    for (const key of keys) {
      const e = table.find((x) => x.key === key);
      const s = carrying(key, e.fixture.name, e.cost, "<p>text</p>");
      expect(buildNpcProseVocabulary(s.combat, s.combatant, 3, s.deps), key).toEqual([]);
    }
  });
  it("the same actor typed npc is still offered every entry it was (no regression)", () => {
    const key = table.find((e) => e.key !== CATCHY && (e.requirements ?? []).length === 0 && e.cost === 1 && !e.steps.some((s) => ["buffHazards", "extinguishFires", "counteractLight", "counteractFire", "drainLight", "claimWealth", "consumeMagic"].includes(s.op))).key;
    const e = table.find((x) => x.key === key);
    const s = carrying(key, e.fixture.name, e.cost, "<p>text</p>");
    s.actor.type = "npc";
    expect(buildNpcProseVocabulary(s.combat, s.combatant, 3, s.deps).map((v) => v.entryKey)).toEqual([key]);
  });
  it("a character, a familiar or an untyped actor is never served", () => {
    for (const type of ["character", "familiar", "loot", null, ""]) {
      const s = crowd({ type });
      expect(buildNpcProseVocabulary(s.combat, s.combatant, 3, s.deps), String(type)).toEqual([]);
    }
  });
  it("a drifted crowd text on a hazard actor is disabled, not offered", () => {
    const item = { ...structuredClone(sliceItem("Violent Crowd", "Catchy Slogan")), id: "i1", type: "action" };
    item.system.description.value = item.system.description.value.replace("+1", "+2");
    const s = crowd({ item });
    expect(buildNpcProseVocabulary(s.combat, s.combatant, 3, s.deps)).toEqual([]);
  });
});
