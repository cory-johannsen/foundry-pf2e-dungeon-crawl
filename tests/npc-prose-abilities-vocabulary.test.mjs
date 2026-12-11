import { describe, it, expect, vi, beforeEach } from "vitest";
import { buildNpcProseVocabulary, isProseToggleOn, proseRequirementHolds } from "../scripts/npc-prose-abilities.mjs";
import { descriptionHash } from "../scripts/npc-prose-table.mjs";
import { buildNpcSelfVocabulary, buildNpcSelfCandidates } from "../scripts/agent-candidates.mjs";

const HTML = "<p>The wisp extinguishes its glow, becoming invisible.</p>";
const entry = (over = {}) => ({
  key: "go-dark|wisp", name: "Go Dark", source: "x", cost: 1, requirements: ["notHasCondition:invisible"],
  toggleVia: { kind: "rollOption", domain: "all", option: "go-dark" }, steps: [], limitations: [],
  summary: "Go Dark: become Invisible", offSummary: "Go Dark: end invisibility", reviewer: "r",
  fixture: { name: "Go Dark", cost: 1, descriptionHash: descriptionHash(HTML) }, ...over,
});
const item = (over = {}) => ({ id: "i1", name: "Go Dark", system: { description: { value: HTML }, frequency: null }, ...over });

function setup({ items = [item()], table = [entry()], flags = {}, conditions = [], rollOptions = {}, recharged = true } = {}) {
  const actor = {
    type: "npc", getFlag: (_ns, k) => flags[k], rollOptions,
    hasCondition: (slug) => conditions.includes(slug),
  };
  const combatant = { id: "cb1", actor };
  const deps = {
    table,
    actorActionItems: () => items,
    actionItemSlug: (i) => i.name.toLowerCase().replace(/[^a-z0-9]+/g, "-"),
    isAbilityRecharged: vi.fn(() => recharged),
  };
  return { combat: {}, combatant, deps, actor };
}

describe("buildNpcProseVocabulary (#984)", () => {
  beforeEach(() => vi.spyOn(console, "warn").mockImplementation(() => {}));

  it("offers the 'on' entry for an untoggled ability and the 'off' entry once active", () => {
    const a = setup();
    const [on] = buildNpcProseVocabulary(a.combat, a.combatant, 3, a.deps);
    expect(on).toMatchObject({ type: "npcSelf", family: "prose", itemId: "i1", entryKey: "go-dark|wisp", name: "Go Dark", cost: 1, mode: "on", slug: "go-dark:on", summary: "Go Dark: become Invisible" });
    const b = setup({ flags: { activeToggles: [{ stateKey: "go-dark|wisp", itemId: "i1", regionIds: [] }] }, conditions: ["invisible"] });
    const out = buildNpcProseVocabulary(b.combat, b.combatant, 3, b.deps);
    expect(out).toHaveLength(1);
    expect(out[0]).toMatchObject({ mode: "off", slug: "go-dark:off", summary: "Go Dark: end invisibility" });
  });

  it("reads the live roll option as 'on' too (a toggle flipped by hand)", () => {
    const a = setup({ rollOptions: { all: { "go-dark": true } }, conditions: ["invisible"] });
    expect(isProseToggleOn(a.actor, entry())).toBe(true);
    expect(buildNpcProseVocabulary(a.combat, a.combatant, 3, a.deps)[0].mode).toBe("off");
  });

  it("gates by cost vs actions remaining, frequency, recharge, and the entry's own requirements", () => {
    const base = setup();
    expect(buildNpcProseVocabulary(base.combat, base.combatant, 0, base.deps)).toEqual([]);
    const spent = setup({ items: [item({ system: { description: { value: HTML }, frequency: { value: 0, max: 1 } } })] });
    expect(buildNpcProseVocabulary(spent.combat, spent.combatant, 3, spent.deps)).toEqual([]);
    const usable = setup({ items: [item({ system: { description: { value: HTML }, frequency: { value: 1, max: 1 } } })] });
    expect(buildNpcProseVocabulary(usable.combat, usable.combatant, 3, usable.deps)).toHaveLength(1);
    const cooling = setup({ recharged: false });
    expect(buildNpcProseVocabulary(cooling.combat, cooling.combatant, 3, cooling.deps)).toEqual([]);
    const already = setup({ conditions: ["invisible"] });
    expect(buildNpcProseVocabulary(already.combat, already.combatant, 3, already.deps)).toEqual([]);
  });

  it("does not offer an ability with no table entry, or on a non-NPC", () => {
    const a = setup({ items: [item({ name: "Mystery" })] });
    expect(buildNpcProseVocabulary(a.combat, a.combatant, 3, a.deps)).toEqual([]);
    const pc = setup();
    pc.actor.type = "character";
    expect(buildNpcProseVocabulary(pc.combat, pc.combatant, 3, pc.deps)).toEqual([]);
  });

  it("does not offer an entry whose fixture hash no longer matches the live item (Review Focus: only that entry)", () => {
    const sibling = entry({ key: "other|x", name: "Other", fixture: { name: "Other", cost: 1, descriptionHash: descriptionHash("<p>other text</p>") } });
    const a = setup({
      table: [entry(), sibling],
      items: [item({ system: { description: { value: "<p>Reworded entirely.</p>" }, frequency: null } }), item({ id: "i2", name: "Other", system: { description: { value: "<p>other text</p>" }, frequency: null } })],
    });
    const out = buildNpcProseVocabulary(a.combat, a.combatant, 3, a.deps);
    expect(out.map((e) => e.name)).toEqual(["Other"]);
  });

  it("flows through the shared npcSelf vocabulary and pick validation, keeping mode and entryKey", () => {
    const a = setup();
    const entries = buildNpcProseVocabulary(a.combat, a.combatant, 3, a.deps);
    const vocabulary = buildNpcSelfVocabulary({ npcSelfEntries: entries, turnState: {} });
    expect(vocabulary[0]).toMatchObject({ family: "prose", mode: "on", entryKey: "go-dark|wisp" });
    const [candidate] = buildNpcSelfCandidates({ npcSelfVocabulary: vocabulary, picks: [{ type: "npcSelf", slug: "go-dark:on" }] });
    expect(candidate).toMatchObject({ type: "npcSelf", family: "prose", itemId: "i1", mode: "on", entryKey: "go-dark|wisp" });
    expect(buildNpcSelfCandidates({ npcSelfVocabulary: vocabulary, picks: [{ type: "npcSelf", slug: "go-dark:off" }] })).toEqual([]);
  });
});

describe("onTerrain requirement (#1774)", () => {
  const INK = "<p>The octopus releases ink.</p>";
  const inkEntry = () => entry({
    key: "ink-cloud|test", name: "Ink Cloud", requirements: ["onTerrain:water"], toggleVia: undefined, offSummary: undefined,
    summary: "Ink Cloud: 30 ft cloud", fixture: { name: "Ink Cloud", cost: 1, descriptionHash: descriptionHash(INK) },
  });
  const inkItem = () => item({ name: "Ink Cloud", system: { description: { value: INK }, frequency: null } });
  const offered = (terrainKindsAt) => {
    const a = setup({ items: [inkItem()], table: [inkEntry()] });
    if (terrainKindsAt) a.deps.terrainKindsAt = terrainKindsAt;
    return buildNpcProseVocabulary(a.combat, a.combatant, 3, a.deps);
  };

  it("is offered when the combatant stands on water", () => {
    const fn = vi.fn(() => new Set(["water"]));
    const out = offered(fn);
    expect(out).toHaveLength(1);
    expect(out[0]).toMatchObject({ name: "Ink Cloud", mode: "on", entryKey: "ink-cloud|test" });
    expect(fn).toHaveBeenCalled();
  });

  it("is not offered on lava, on empty terrain, on unreadable terrain or without the dep", () => {
    expect(offered(() => new Set(["lava"]))).toEqual([]);
    expect(offered(() => new Set())).toEqual([]);
    expect(offered(() => null)).toEqual([]);
    expect(offered(undefined)).toEqual([]);
  });

  it("proseRequirementHolds reads ctx.terrainKinds and is false without it", () => {
    const actor = {};
    expect(proseRequirementHolds("onTerrain:water", actor, { terrainKinds: new Set(["water", "uneven"]) })).toBe(true);
    expect(proseRequirementHolds("onTerrain:water", actor, { terrainKinds: new Set(["uneven"]) })).toBe(false);
    expect(proseRequirementHolds("onTerrain:water", actor, { terrainKinds: null })).toBe(false);
    expect(proseRequirementHolds("onTerrain:water", actor)).toBe(false);
  });

  it("is not offered while recharging", () => {
    const a = setup({ items: [inkItem()], table: [inkEntry()], recharged: false });
    a.deps.terrainKindsAt = () => new Set(["water"]);
    expect(buildNpcProseVocabulary(a.combat, a.combatant, 3, a.deps)).toEqual([]);
  });
});

describe("grabbedCountAtMost requirement (#1702)", () => {
  const holds = (req, count) => proseRequirementHolds(req, { type: "npc" }, { grabbedCount: count });
  it("holds with 0 or 1 grabbed and not with 2", () => {
    expect(holds("grabbedCountAtMost:1", 0)).toBe(true);
    expect(holds("grabbedCountAtMost:1", 1)).toBe(true);
    expect(holds("grabbedCountAtMost:1", 2)).toBe(false);
  });
  it("an unreadable count never holds", () => {
    expect(proseRequirementHolds("grabbedCountAtMost:1", { type: "npc" }, {})).toBe(false);
  });
  it("the vocabulary reads the count through deps.grabbedCountOf", () => {
    const e = entry({ requirements: ["grabbedCountAtMost:1"] });
    for (const [n, offered] of [[0, 1], [1, 1], [2, 0]]) {
      const { combat, combatant, deps } = setup({ table: [e] });
      deps.grabbedCountOf = () => n;
      expect(buildNpcProseVocabulary(combat, combatant, 3, deps)).toHaveLength(offered);
    }
  });
});
