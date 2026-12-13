import { describe, it, expect, vi, beforeEach } from "vitest";
import { readFileSync } from "node:fs";
import { buildNpcProseVocabulary } from "../scripts/npc-prose-abilities.mjs";
import { executeNpcProseCandidate } from "../scripts/npc-prose-execute.mjs";
import { descriptionHash } from "../scripts/npc-prose-table.mjs";
import { buildNpcSelfCandidates } from "../scripts/agent-candidates.mjs";

// #1956 (live failure on 0.134.130): the per-target fields the vocabulary entry carries (effectId, holderId, fireId)
// must survive buildNpcSelfCandidates, or the executor cannot find its target. Every test here goes
// vocabulary entry -> the model's pick -> buildNpcSelfCandidates -> executeNpcProseCandidate, never a hand-built candidate.
const MID = "pf2e-dungeon-crawl";
const table = JSON.parse(readFileSync(new URL("../data/npc-prose-abilities.json", import.meta.url), "utf8"));
const shipped = (key) => table.find((e) => e.key === key);
const withHash = (key, name, cost, html) => ({ ...structuredClone(shipped(key)), fixture: { name, cost, descriptionHash: descriptionHash(html) } });

/** The model picks every vocabulary entry once; the candidates come out of the real builder. */
const pickAll = (vocabulary) => buildNpcSelfCandidates({
  npcSelfVocabulary: vocabulary,
  picks: vocabulary.map((v) => ({ type: "npcSelf", slug: v.slug, itemId: v.itemId, targetId: null, rationale: "r" })),
});

beforeEach(() => {
  vi.spyOn(console, "warn").mockImplementation(() => {});
  vi.spyOn(console, "error").mockImplementation(() => {});
});

describe("Arcane Consumption through buildNpcSelfCandidates", () => {
  const HTML = "<p>The hexmoth attempts to consume the magic.</p>";
  const charm = (id) => ({ id, name: `Charm ${id}`, type: "effect", flags: { [MID]: { saveOutcome: { kind: "hostileActionBlock", sourceActorUuid: "Actor.pc", rank: 1, counteractDC: 21, counteractRank: 1, counteractLevel: 1 } } }, system: { context: { origin: { actor: "Actor.pc" } } }, delete: vi.fn(async () => {}) });
  const row = (effect, holder, rank = 1) => ({ effect, dc: 21, rank, holderCombatantId: holder, holderName: holder, sourceActorUuid: "Actor.pc" });
  function setup(rows) {
    const item = { id: "i1", name: "Arcane Consumption", system: { description: { value: HTML }, frequency: null }, toMessage: vi.fn(async () => {}), update: vi.fn() };
    const actor = { name: "Hexmoth", type: "npc", level: 8, system: { attributes: { hp: { value: 10, max: 60 } }, details: { level: { value: 8 } } }, getFlag: () => undefined, items: new Map() };
    const combatant = { id: "c1", actor, token: { id: "tk" } };
    const deps = {
      table: [withHash("arcane-consumption|hexmoth", "Arcane Consumption", 1, HTML)],
      actorActionItems: () => [item], actionItemSlug: () => "arcane-consumption", isAbilityRecharged: () => true,
      adjacentRecordedEffects: vi.fn(() => rows),
      endRecordedEffect: vi.fn(async () => ({ removed: true })),
      rollTotal: vi.fn(async () => 9), healActor: vi.fn(async () => {}), rng: () => 0.99,
    };
    return { item, combatant, deps, combat: { scene: {} } };
  }
  const candidatesOf = (s) => pickAll(buildNpcProseVocabulary(s.combat, s.combatant, 3, s.deps));

  it("the candidate carries the effect and its holder, and using it succeeds (it threw for every use before)", async () => {
    const eff = charm("a");
    const s = setup([row(eff, "h1")]);
    const [candidate] = candidatesOf(s);
    expect(candidate).toMatchObject({ family: "prose", effectId: "a", holderId: "h1", mode: "on" });
    const res = await executeNpcProseCandidate(s.combat, s.combatant, candidate, s.deps);
    expect(res.performed).toBe(true);
    expect(s.deps.endRecordedEffect).toHaveBeenCalledWith(eff);
    expect(s.deps.healActor).toHaveBeenCalledWith(s.combatant, 9);
  });
  it("two effects (on one creature, and on two) are separate candidates with distinct ids, each consuming its own effect", async () => {
    const [a, b, c] = [charm("a"), charm("b"), charm("c")];
    const s = setup([row(a, "h1", 3), row(b, "h1", 2), row(c, "h2", 1)]);
    const candidates = candidatesOf(s);
    expect(candidates).toHaveLength(3);
    expect(new Set(candidates.map((x) => x.id)).size).toBe(3);
    const second = candidates.find((x) => x.effectId === "b" && x.holderId === "h1");
    await executeNpcProseCandidate(s.combat, s.combatant, second, s.deps);
    expect(s.deps.endRecordedEffect).toHaveBeenCalledTimes(1);
    expect(s.deps.endRecordedEffect).toHaveBeenCalledWith(b);
  });
  it("the same effect id held by two creatures stays two candidates", () => {
    const s = setup([row(charm("a"), "h1", 2), row(charm("a"), "h2", 1)]);
    const candidates = candidatesOf(s);
    expect(new Set(candidates.map((x) => x.id)).size).toBe(2);
    expect(candidates.map((x) => x.holderId).sort()).toEqual(["h1", "h2"]);
  });
});

describe("the light-source abilities through buildNpcSelfCandidates", () => {
  const magic = { id: "spell:s1", kind: "spellFire", magical: true, spellRank: 3, casterDc: 25, lit: true, position: { x: 700, y: 500 }, width: 1, height: 1 };
  const magic2 = { ...magic, id: "spell:s2", position: { x: 700, y: 500 } }; // same square: only the fire id tells them apart

  it("Inhale Light: the candidate carries the fire and the use works", async () => {
    const HTML = "<p>The torcheater sharply inhales to consume a source of light within its reach.</p>";
    const item = { id: "i1", name: "Inhale Light", system: { description: { value: HTML }, frequency: null }, toMessage: vi.fn(async () => {}), update: vi.fn() };
    const actor = { name: "Torcheater", type: "npc", level: 2, system: { attributes: { reach: { base: 5, manipulate: 5 } }, details: { level: { value: 2 } } }, getFlag: () => undefined, items: new Map(), itemTypes: { effect: [] } };
    const combatant = { id: "c1", actor, token: { id: "tk" } };
    const deps = {
      table: [withHash("inhale-light|torcheater", "Inhale Light", 1, HTML)],
      actorActionItems: () => [item], actionItemSlug: () => "inhale-light", isAbilityRecharged: () => true,
      fireSourcesNear: vi.fn(() => [magic, magic2]),
      extinguishFire: vi.fn(async () => ({ extinguished: true })),
      createLinkedEffect: vi.fn(async () => true), linkedEffectName: vi.fn(async () => "Effect: Inhale Light"),
      announce: vi.fn(async () => {}), rng: () => 0.99,
    };
    const combat = { scene: {} };
    const candidates = pickAll(buildNpcProseVocabulary(combat, combatant, 3, deps));
    const mine = candidates.filter((c) => c.family === "prose");
    expect(mine.length).toBeGreaterThanOrEqual(2);
    expect(new Set(mine.map((c) => c.id)).size).toBe(mine.length);
    const one = mine.find((c) => c.fireId === "spell:s2" && c.cost === 1) ?? mine.find((c) => c.fireId === "spell:s2");
    expect(one.fireId).toBe("spell:s2");
    const res = await executeNpcProseCandidate(combat, combatant, one, deps);
    expect(res.performed).toBe(true);
    expect(deps.extinguishFire).toHaveBeenCalledWith(expect.objectContaining({ id: "spell:s2" }));
  });

  it("Drain Light: the candidate carries the fire and the use works", async () => {
    const HTML = "<p>The shimmerthief targets a light source within 30 feet.</p>";
    const item = { id: "i1", name: "Drain Light", system: { description: { value: HTML }, frequency: null }, toMessage: vi.fn(async () => {}), update: vi.fn() };
    const actor = { name: "Shimmerthief", type: "npc", level: 7, system: { attributes: { hp: { value: 5, max: 60 } }, details: { level: { value: 7 } } }, spellcasting: [{ id: "e1", statistic: { check: { mod: 17 }, dc: { value: 25 } } }], getFlag: () => undefined, items: new Map() };
    const combatant = { id: "c1", actor, token: { id: "tk" } };
    const deps = {
      table: [withHash("drain-light|shimmerthief", "Drain Light", 2, HTML)],
      actorActionItems: () => [item], actionItemSlug: () => "drain-light", isAbilityRecharged: () => true,
      fireSourcesNear: vi.fn(() => [magic, magic2]),
      extinguishFire: vi.fn(async () => ({ extinguished: true })),
      rollTotal: vi.fn(async () => 22), healActor: vi.fn(async () => {}), announce: vi.fn(async () => {}), rng: () => 0.99,
    };
    const combat = { scene: {} };
    const candidates = pickAll(buildNpcProseVocabulary(combat, combatant, 3, deps));
    expect(candidates).toHaveLength(2);
    expect(new Set(candidates.map((c) => c.id)).size).toBe(2);
    const second = candidates.find((c) => c.fireId === "spell:s2");
    const res = await executeNpcProseCandidate(combat, combatant, second, deps);
    expect(res.performed).toBe(true);
    expect(deps.extinguishFire).toHaveBeenCalledWith(expect.objectContaining({ id: "spell:s2" }));
    expect(deps.healActor).toHaveBeenCalled();
  });
});
