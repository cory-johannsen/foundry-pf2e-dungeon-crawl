// tests/npc-dying-abilities-real-pack.test.mjs
// #1064 follow-up: Drain Soul / Trap Soul read from the REAL pf2e 8.7.2 pack
// entries (id-form `@UUID[...Item.<id>]{Label}` links), recognised field by
// field and offered through the real vocabulary / GM-confirm entry builders.
// A missing pf2e data directory skips; one at the wrong version fails (#1909).
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { checkPf2eDataDir } from "../tools/lib/pf2e-data-dir.mjs";
import { recognizeDyingAbility, dyingStakes } from "../scripts/npc-dying-abilities.mjs";
import { parseSelfAbility, splitAbilityBlocks } from "../scripts/npc-self-parse.mjs";
import { computeNpcSelfEntries } from "../scripts/dungeon-combat.mjs";
import { buildNpcSelfVocabulary } from "../scripts/agent-candidates.mjs";

const data = checkPf2eDataDir();
if (!data.ok && !data.missing) throw new Error(data.reason);
const pack = (rel) => JSON.parse(readFileSync(join(data.packsDir, rel), "utf8"));
// Two real shapes of the same entries. The pf2e source JSON (what the data checkout holds)
// writes name-form links without labels; the COMPILED pack Foundry loads live writes id-form
// links with labels. The fixture is the compiled text, read from the live install's LevelDB (#1680).
const compiled = JSON.parse(readFileSync(new URL("./fixtures/npc-dying-abilities-8-7-2.json", import.meta.url), "utf8"));
const sourceItem = (rel, name) => structuredClone(pack(rel).items.find((i) => i.name === name));
const withText = (item, html) => ({ ...item, system: { ...item.system, description: { ...item.system.description, value: html } } });
const COMPILED = { "Drain Soul": compiled.drainSoul, "Trap Soul": compiled.trapSoul };
const FORMS = [
  ["source pack, name links", (rel, name) => sourceItem(rel, name)],
  ["compiled pack, id links (live)", (rel, name) => withText(sourceItem(rel, name), COMPILED[name])],
];
let current = FORMS[1][1];
const realItem = (rel, name) => current(rel, name);
const SOUL_EATER = "pathfinder-bestiary-2/soul-eater.json";
const DEMILICH = "pathfinder-bestiary/demilich.json";
const recognize = (item) => recognizeDyingAbility(item, { splitAbilityBlocks });

const MODULE = "pf2e-dungeon-crawl";
const G = 100;
const NOW = 500_000;

describe.skipIf(!data.ok).each(FORMS)("real pack text (pf2e 8.7.2): %s", (_name, make) => {
  beforeEach(() => { current = make; });

  it("Drain Soul: every field comes out of the real Soul Eater entry", () => {
    expect(recognize(realItem(SOUL_EATER, "Drain Soul"))).toEqual({
      family: "dyingDrain",
      params: {
        save: "will", dc: 25, adjacentFeet: 5,
        doomedByDegree: { criticalSuccess: 0, success: 1, failure: 2, criticalFailure: 3 },
        restrictRank: 8, soulReturn: { feet: 100, seconds: 60 },
      },
    });
  });

  it("Trap Soul: every field comes out of the real Demilich entry", () => {
    expect(recognize(realItem(DEMILICH, "Trap Soul"))).toEqual({
      family: "dyingTrap",
      params: { save: "fortitude", dc: 38, drained: 2, levelCap: 17, gems: 10 },
    });
  });
});

describe.skipIf(!data.ok)("real pack text: link shapes and negatives", () => {
  beforeEach(() => { current = FORMS[1][1]; });

  it("the compiled pack text really is id-form with labels; the source JSON is name-form", () => {
    const drain = realItem(SOUL_EATER, "Drain Soul").system.description.value;
    expect(drain).toMatch(/Item\.[A-Za-z0-9]{16}\]\{Dying\}/);
    expect(drain).toMatch(/Item\.[A-Za-z0-9]{16}\]\{Unconscious\}/);
    expect(drain).toMatch(/Item\.[A-Za-z0-9]{16}\]\{Doomed 3\}/);
    const trap = realItem(DEMILICH, "Trap Soul").system.description.value;
    expect(trap).toMatch(/spells-srd\.Item\.[A-Za-z0-9]{16}\]\{Seize Soul\}/);
    expect(trap).toMatch(/Item\.[A-Za-z0-9]{16}\]\{Drained 2\}/);
    expect(sourceItem(SOUL_EATER, "Drain Soul").system.description.value).toContain("conditionitems.Item.Dying]");
  });

  it("a label that is not the condition is not mistaken for it (id-form)", () => {
    const drain = realItem(SOUL_EATER, "Drain Soul");
    const html = drain.system.description.value;
    for (const [from, to] of [["{Dying}", "{Wounded}"], ["{Unconscious}", "{Blinded}"], ["{Doomed 3}", "{Drained 3}"]]) {
      expect(html).toContain(from);
      expect(recognize(withText(drain, html.replace(from, to))), `${from} -> ${to}`).toBeNull();
    }
    const trap = realItem(DEMILICH, "Trap Soul");
    const t = trap.system.description.value;
    for (const [from, to] of [["{Drained 2}", "{Enfeebled 2}"], ["{Seize Soul}", "{Soul Siphon}"]]) {
      expect(t).toContain(from);
      expect(recognize(withText(trap, t.replace(from, to))), `${from} -> ${to}`).toBeNull();
    }
  });

  it("text that mentions Dying in a different structure is not recognised", () => {
    const drain = realItem(SOUL_EATER, "Drain Soul");
    const html = drain.system.description.value;
    expect(recognize(withText(drain, html.replace("adjacent to a", "adjacent to an ally of a")))).toBeNull();
    expect(recognize(withText(drain, html.replace("<strong>Requirements</strong>", "<strong>Trigger</strong>")))).toBeNull();
  });
});

// --- the real entry through the real offer path ----------------------------------

function flagStore(initial = {}) {
  const store = { ...initial };
  return { getFlag: vi.fn((m, k) => (m === MODULE ? store[k] : undefined)), setFlag: vi.fn(async () => {}) };
}

function creature(id, gx, gy, { type = "npc", disposition = -1, dying = 0, level = 5 } = {}) {
  const conditions = dying ? { dying: { value: dying } } : {};
  const actor = {
    id, type, uuid: `Actor.${id}`, name: id, level, traits: new Set(),
    system: { attributes: { hp: { value: dying ? 0 : 20, max: 20 } }, traits: { value: [] }, details: { level: { value: level } } },
    getCondition: (slug) => conditions[slug] ?? null,
    conditions: Object.keys(conditions).map((slug) => ({ slug })),
  };
  const token = { id: `t-${id}`, x: gx * G, y: gy * G, width: 1, height: 1, disposition, uuid: `Scene.s.Token.t-${id}`, getFlag: () => undefined };
  return { id, name: id, isDefeated: false, actor, token, getFlag: () => undefined };
}

/** The real pack item as an embedded actor item. */
function eater(rel, name, others) {
  const item = { ...realItem(rel, name), id: "i1", slug: null, uuid: "Actor.eater.Item.i1", update: vi.fn(), toMessage: vi.fn(async () => {}) };
  const actor = {
    type: "npc", uuid: "Actor.eater", name: "Eater", traits: new Set(), level: 12,
    items: [item], itemTypes: { action: [item], effect: [], melee: [] },
    system: { attributes: { hp: { value: 100, max: 100 } }, traits: { value: [] } },
    getCondition: () => null, ...flagStore(),
  };
  const token = { id: "t-eater", uuid: "Scene.s.Token.t-eater", x: 5 * G, y: 5 * G, width: 1, height: 1, disposition: -1, getFlag: () => undefined };
  const me = { id: "eater", name: "Eater", isDefeated: false, actor, token, getFlag: () => undefined };
  const combat = {
    id: "c", round: 1, turn: 0, combatants: [me, ...others], getFlag: () => undefined, setFlag: vi.fn(),
    scene: { grid: { size: G, distance: 5 }, width: 30 * G, height: 30 * G, walls: { contents: [] }, tokens: [token, ...others.map((c) => c.token)] },
  };
  me.parent = combat;
  return { combat, me };
}

function world(mode, party = []) {
  const values = { dungeonRuns: {}, soulAbilitiesOnPcs: mode };
  globalThis.game = {
    messages: { contents: [] }, time: { worldTime: NOW }, users: { activeGM: { isSelf: true } },
    settings: { get: vi.fn((m, k) => values[k]) },
    actors: { party: { members: party.map((id) => ({ id, type: "character", uuid: `Actor.${id}` })) } },
  };
}

beforeEach(() => {
  globalThis.CONST = { WALL_MOVEMENT_TYPES: { NONE: 0, NORMAL: 20 }, WALL_DOOR_TYPES: { NONE: 0, DOOR: 1 }, WALL_DOOR_STATES: { CLOSED: 0, OPEN: 1 } };
  globalThis.foundry = { utils: { escapeHTML: (s) => s } };
  globalThis.ChatMessage = { create: vi.fn(async () => {}) };
  globalThis.CONFIG = { PF2E: { actionTraits: {}, effectTraits: {} } };
  vi.spyOn(console, "warn").mockImplementation(() => {});
  vi.spyOn(console, "error").mockImplementation(() => {});
  vi.spyOn(console, "debug").mockImplementation(() => {});
});
afterEach(() => { vi.restoreAllMocks(); });

describe.skipIf(!data.ok).each(FORMS)("real entries through the offer path (#1064, #1188): %s", (_name, make) => {
  beforeEach(() => { current = make; });

  it("parseSelfAbility yields the dyingDrain / dyingTrap descriptor from the real items", () => {
    expect(parseSelfAbility(realItem(SOUL_EATER, "Drain Soul"))).toMatchObject({ family: "dyingDrain", params: { dc: 25 } });
    expect(parseSelfAbility(realItem(DEMILICH, "Trap Soul"))).toMatchObject({ family: "dyingTrap", params: { dc: 38, gems: 10 } });
  });

  it("the soul eater beside a dying PC offers Drain Soul with stakes and reaches the model vocabulary", async () => {
    world("automatic", ["pc"]);
    const pc = creature("pc", 6, 5, { type: "character", disposition: 1, dying: 1 });
    const { combat, me } = eater(SOUL_EATER, "Drain Soul", [pc]);
    const entries = await computeNpcSelfEntries(combat, me, 3);
    const stakes = dyingStakes({ family: "dyingDrain" });
    expect(entries).toHaveLength(1);
    expect(entries[0]).toMatchObject({
      family: "dyingDrain", slug: "drain-soul", cost: 3, targetId: "pc", stakes,
      summary: `devour the soul of pc (party member, dying 1): ${stakes}`,
    });
    expect(entries[0].needsConfirm).toBeUndefined();
    expect(buildNpcSelfVocabulary({ npcSelfEntries: entries })[0]).toMatchObject({ type: "npcSelf", family: "dyingDrain", targetId: "pc", stakes });
  });

  it("#1188: in confirm mode the real Drain Soul against a dying PC is held for the GM; a monster is not", async () => {
    world("confirm", ["pc"]);
    const pc = creature("pc", 6, 5, { type: "character", disposition: 1, dying: 1 });
    const orc = creature("orc", 4, 5, { dying: 1 });
    const { combat, me } = eater(SOUL_EATER, "Drain Soul", [pc, orc]);
    const entries = await computeNpcSelfEntries(combat, me, 3);
    const byTarget = Object.fromEntries(entries.map((e) => [e.targetId, e]));
    expect(byTarget.pc).toMatchObject({ needsConfirm: true });
    expect(byTarget.pc.summary).toContain("requires GM confirmation");
    expect(byTarget.orc.needsConfirm).toBeUndefined();
    expect(buildNpcSelfVocabulary({ npcSelfEntries: entries }).find((v) => v.targetId === "pc")).toMatchObject({ needsConfirm: true });
  });

  it("never mode hides the real Drain Soul against a dying PC", async () => {
    world("never", ["pc"]);
    const { combat, me } = eater(SOUL_EATER, "Drain Soul", [creature("pc", 6, 5, { type: "character", disposition: 1, dying: 1 })]);
    expect(await computeNpcSelfEntries(combat, me, 3)).toEqual([]);
  });

  it("the Demilich offers Trap Soul on a dying NPC in view, naming the Fortitude DC", async () => {
    world("automatic");
    const { combat, me } = eater(DEMILICH, "Trap Soul", [creature("foe", 9, 5, { disposition: 1, dying: 1, level: 10 })]);
    const entries = await computeNpcSelfEntries(combat, me, 1);
    const stakes = "traps the soul; body turns to dust (Fort DC 38)";
    expect(entries).toHaveLength(1);
    expect(entries[0]).toMatchObject({ family: "dyingTrap", slug: "trap-soul", cost: 1, targetId: "foe", stakes, summary: `trap the soul of foe (enemy, dying 1): ${stakes}` });
  });

  it("a conscious creature beside the real soul eater gets nothing offered", async () => {
    world("automatic");
    const { combat, me } = eater(SOUL_EATER, "Drain Soul", [creature("awake", 6, 5, { type: "character", disposition: 1 })]);
    expect(await computeNpcSelfEntries(combat, me, 3)).toEqual([]);
  });
});
