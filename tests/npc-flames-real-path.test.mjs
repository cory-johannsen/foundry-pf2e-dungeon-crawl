import { describe, it, expect, beforeAll, beforeEach, afterEach, vi } from "vitest";
import { readFileSync } from "node:fs";
import { requirePf2eDataDir } from "../tools/lib/pf2e-data-dir.mjs";
import { explainCombatantAbilityGates } from "../scripts/npc-ability-gates.mjs";
import { fireSourcesOnScene, fireSourcesInEmanation, fireDistanceSquares } from "../scripts/fire-sources.mjs";
import { fireSideOf, fireOutcomeFor } from "../scripts/npc-counteract-targets.mjs";
import { outcomeGate, unresolvableField } from "../scripts/npc-flames-gates.mjs";
import { installGlobals, makeCombatant, makeCombat, makeStrike, makeWeapon, G } from "./helpers/feat-execution-fixture.mjs";

// #2346: the Manipulate Flames offer driven through the real getPendingAgentTurn on a live-shaped board: the whole Red Dragon
// (Ancient) stat block from the pack, the brazier as a TokenDocument-like (flags on `flags` and `getFlag`) in a Foundry
// EmbeddedCollection-like `scene.tokens`, the scene's own `getFlag`.
const MID = "pf2e-dungeon-crawl";
const data = requirePf2eDataDir();
const raw = readFileSync(new URL("../data/npc-prose-abilities.json", import.meta.url), "utf8");

class EmbeddedCollection extends Map {
  constructor(docs) { super(docs.map((d) => [d.id, d])); }
  [Symbol.iterator]() { return this.values(); }
  get contents() { return [...this.values()]; }
  filter(fn) { return this.contents.filter(fn); }
  find(fn) { return this.contents.find(fn); }
  some(fn) { return this.contents.some(fn); }
  map(fn) { return this.contents.map(fn); }
}

const dragonItems = (file) => {
  const actor = JSON.parse(readFileSync(`${data.packsDir}/pathfinder-bestiary/${file}.json`, "utf8"));
  return actor.items.filter((i) => i.type === "action").map((i) => ({ id: `i-${i._id}`, name: i.name, slug: i.system.slug ?? null, type: "action", system: structuredClone(i.system) }));
};

function liveBrazier(tag, { id = "bz1", gx = 5, gy = 0 } = {}) {
  const flags = { [MID]: { fireSource: tag } };
  return { id, x: gx * G, y: gy * G, width: 1, height: 1, flags, light: { dim: 0, bright: 0 }, getFlag: (m, k) => flags[m]?.[k] };
}

function board({ file = "red-dragon-ancient", tag, allies = [], brazierAt = { gx: 5, gy: 0 }, sceneFlags = {}, picks = null, mutateItems = null } = {}) {
  const items = dragonItems(file);
  mutateItems?.(items);
  const me = makeCombatant({ id: "dragon", gx: 0, gy: 0, disposition: -1, action: items, actions: [makeStrike(makeWeapon({ id: "w", slug: "jaws" }))] });
  me.actor.items = items;
  me.actor.name = "Red Dragon (Ancient)";
  me.actor.level = 19;
  me.actor.system.details = { level: { value: 19 } };
  me.token.id = "tok-dragon";
  me.token.width = 4;
  me.token.height = 4;
  const hero = makeCombatant({ id: "hero", gx: 9, gy: 0, disposition: 1, type: "character" });
  hero.actor.conditions = [];
  hero.actor.isImmuneTo = vi.fn(() => false);
  const others = [hero];
  for (const a of allies) {
    const c = makeCombatant({ id: a.id, gx: a.gx, gy: a.gy, disposition: -1 });
    c.actor.conditions = [];
    c.actor.isImmuneTo = vi.fn(() => false);
    others.push(c);
  }
  const combat = makeCombat(me, others, { picks, actionsRemaining: 3, width: 24 });
  combat.combatants = Object.assign([me, ...others], { get: (id) => [me, ...others].find((c) => c.id === id) });
  Object.assign(combat.scene, {
    tokens: new EmbeddedCollection(tag ? [liveBrazier(tag, { gx: brazierAt.gx, gy: brazierAt.gy })] : []),
    tiles: new EmbeddedCollection([]),
    regions: new EmbeddedCollection([]),
    getFlag: (m, k) => sceneFlags[m]?.[k],
    setFlag: vi.fn(async () => {}),
    createEmbeddedDocuments: vi.fn(async (_t, d) => d.map((x, i) => ({ id: `t${i}`, ...x }))),
    deleteEmbeddedDocuments: vi.fn(async () => {}),
  });
  me.parent = combat;
  combat.turns = combat.combatants;
  globalThis.game.scenes = { viewed: { id: "s" } };
  globalThis.game.combat = combat;
  globalThis.canvas = { templates: { get: () => ({ shape: { contains: () => false } }) } };
  return { combat, me };
}

let api;
beforeAll(async () => {
  globalThis.fetch = vi.fn(async () => ({ ok: true, json: async () => JSON.parse(raw) }));
  api = await import("../scripts/dungeon-combat.mjs");
});
beforeEach(() => installGlobals());
afterEach(() => vi.restoreAllMocks());

// The verifier's fire (#2346 comment, live v0.134.339): kind brazier, lit, magical, rank 3, DC 25, no recorded caster.
const VERIFIER_TAG = { kind: "brazier", lit: true, magical: true, spellRank: 3, casterDc: 25 };

describe("Manipulate Flames through the real getPendingAgentTurn (live-shaped board)", () => {
  for (const file of ["red-dragon-ancient", "red-dragon-ancient-spellcaster"]) {
    it(`${file}: the verifier's brazier puts exactly one Manipulate Flames entry in npcSelfVocabulary`, async () => {
      const b = board({ file, tag: VERIFIER_TAG });
      const pending = await api.getPendingAgentTurn(b.combat);
      const flames = pending.npcSelfVocabulary.filter((e) => e.name === "Manipulate Flames");
      expect(flames).toHaveLength(1);
      expect(flames[0]).toMatchObject({ type: "npcSelf", family: "prose", cost: 1, mode: "on", fireId: "token:bz1", entryKey: "manipulate-flames|red-dragon-ancient" });
      // the card's "Vocabulary: npcSelf N" counts exactly these: Manipulate Flames is the dragon's only npcSelf entry
      expect(pending.npcSelfVocabulary.map((e) => e.name)).toEqual(["Manipulate Flames"]);
    });
  }
  it("no fire, no entry; the entry is not a candidate until the candidate stage picks it", async () => {
    const none = board({ tag: null });
    expect((await api.getPendingAgentTurn(none.combat)).npcSelfVocabulary).toEqual([]);
    const b = board({ tag: VERIFIER_TAG });
    const pending = await api.getPendingAgentTurn(b.combat);
    expect(pending.candidates.some((c) => c.type === "npcSelf")).toBe(false);
  });
});

const explainFlames = async (b) => (await explainCombatantAbilityGates(b.combat, b.me)).find((r) => r.ability === "Manipulate Flames");

describe("the printout row of Manipulate Flames (#2346)", () => {
  it("offered: the fire's registry fields, distance, controller and outcome; offered but not yet a candidate", async () => {
    const row = await explainFlames(board({ tag: VERIFIER_TAG }));
    expect(row).toMatchObject({ vocabulary: "npcSelf", offered: true, reasons: [], prose: { key: "manipulate-flames|red-dragon-ancient", matched: true } });
    expect(row.prose.itemHash).toBe(row.prose.tableHash[0]);
    expect(row.fires).toHaveLength(1);
    expect(row.fires[0]).toMatchObject({
      id: "token:bz1", kind: "brazier", lit: true, magical: true, casterDc: 25, spellRank: 3, casterActorUuid: null, sceneId: "s",
      distance: { squares: 2, feet: 10 }, radius: { feet: 100, squares: 20, inRadius: true }, resolvable: { ok: true, failing: null }, controller: null,
      outcome: { result: "control" },
    });
    expect(row.candidateStage).toMatch(/not run this turn/);
  });
  it("candidate stage: picked, and run-but-not-picked", async () => {
    const slug = "manipulate-flames:on:token:bz1";
    expect((await explainFlames(board({ tag: VERIFIER_TAG, picks: [{ type: "npcSelf", slug, targetId: null }] }))).candidateStage).toBe("picked");
    const none = await explainFlames(board({ tag: VERIFIER_TAG, picks: [] }));
    expect(none.offered).toBe(true);
    expect(none.candidateStage).toMatch(/not picked/);
  });
  const cases = [
    ["out of radius", { tag: VERIFIER_TAG, brazierAt: { gx: 40, gy: 0 } }, /^radius: token:bz1 is 37 squares \(185 ft\) away; the radius is 20 squares \(100 ft\)/],
    ["unlit", { tag: { ...VERIFIER_TAG, lit: false } }, /^radius: token:bz1|^fire: token:bz1 is not resolvable \(lit is false\)/],
    ["not magical", { tag: { ...VERIFIER_TAG, magical: false } }, /^fire: token:bz1 is not resolvable \(magical is false\)/],
    ["no caster DC", { tag: { ...VERIFIER_TAG, casterDc: undefined } }, /^fire: token:bz1 is not resolvable \(casterDc is absent\)/],
    ["no spell rank", { tag: { ...VERIFIER_TAG, spellRank: undefined } }, /^fire: token:bz1 is not resolvable \(spellRank is absent\)/],
    ["an ally's fire", { tag: { ...VERIFIER_TAG, casterActorUuid: "Actor.goblin" }, allies: [{ id: "goblin", gx: 3, gy: 6 }] }, /^outcome: token:bz1: own side: its caster Actor.goblin/],
    ["already controlled by this dragon", { tag: VERIFIER_TAG, sceneFlags: { [MID]: { fireControllers: { "token:bz1": { controllerTokenId: "tok-dragon", controllerActorUuid: "Actor.dragon", since: 1 } } } } }, /^outcome: token:bz1: already controlled by this token/],
  ];
  for (const [name, opts, reason] of cases) {
    it(`not offered, ${name}: the first reason names the gate and agrees with the real vocabulary`, async () => {
      const b = board(opts);
      const row = await explainFlames(b);
      expect(row.offered).toBe(false);
      expect(row.reasons[0]).toMatch(reason);
      expect((await api.getPendingAgentTurn(b.combat)).npcSelfVocabulary).toEqual([]);
    });
  }
  it("an enemy's fire is offered as an end", async () => {
    const row = await explainFlames(board({ tag: { ...VERIFIER_TAG, casterActorUuid: "Actor.mage" } }));
    expect(row.offered).toBe(true);
    expect(row.fires[0].outcome).toMatchObject({ result: "end", reason: expect.stringMatching(/an enemy's: its caster Actor.mage/) });
  });
  it("a changed item text is a table-miss naming both hashes", async () => {
    const row = await explainFlames(board({ tag: VERIFIER_TAG, mutateItems: (items) => { items.find((i) => i.name === "Manipulate Flames").system.description.value += "<p>edited</p>"; } }));
    expect(row.offered).toBe(false);
    expect(row.prose.matched).toBe(false);
    expect(row.reasons[0]).toContain(`does not match this item's text, which hashes to ${row.prose.itemHash}`);
    expect(row.reasons[0]).toContain("1ab8752a6e971f");
  });
  it("offered is per item: a second item of the same name with a changed text is not offered while the first is", async () => {
    const b = board({ tag: VERIFIER_TAG, mutateItems: (items) => {
      const real = items.find((i) => i.name === "Manipulate Flames");
      items.push({ ...structuredClone(real), id: "dup", system: { ...structuredClone(real.system), description: { value: `${real.system.description.value}<p>edited</p>` } } });
    } });
    const rows = (await explainCombatantAbilityGates(b.combat, b.me)).filter((r) => r.ability === "Manipulate Flames");
    expect(rows.map((r) => [r.itemId === "dup", r.offered])).toEqual(expect.arrayContaining([[false, true], [true, false]]));
    expect(rows.find((r) => r.itemId === "dup").reasons[0]).toMatch(/^table-miss/);
  });
  it("no fire on the scene", async () => {
    const row = await explainFlames(board({ tag: null }));
    expect(row.offered).toBe(false);
    expect(row.reasons).toEqual(["fire: no fire source on the combat's scene (s)"]);
  });
  it("writes nothing: no scene write, no template, no chat", async () => {
    const b = board({ tag: VERIFIER_TAG });
    await explainFlames(b);
    expect(b.combat.scene.setFlag).not.toHaveBeenCalled();
    expect(b.combat.scene.createEmbeddedDocuments).not.toHaveBeenCalled();
    expect(globalThis.ChatMessage.create).not.toHaveBeenCalled();
  });
});

describe("the gate helpers agree with the code they explain", () => {
  it("fireDistanceSquares <= radius squares exactly when fireSourcesInEmanation includes the fire", () => {
    for (let gx = 0; gx <= 30; gx += 1) for (const [w, h] of [[1, 1], [2, 2]]) {
      const scene = { id: "s", tokens: new EmbeddedCollection([liveBrazier(VERIFIER_TAG, { gx, gy: 2 })]), tiles: [], getFlag: () => undefined };
      const [source] = fireSourcesOnScene(scene);
      const center = { x: 0, y: 0, width: 4, height: 4 };
      expect(fireDistanceSquares({ ...source, width: w, height: h }, center) <= 20).toBe(fireSourcesInEmanation([{ ...source, width: w, height: h }], center, 100).length === 1);
    }
  });
  it("outcomeGate's result is fireOutcomeFor's, for every owner/controller shape", () => {
    const side = fireSideOf({ actor: { uuid: "Actor.dragon" }, token: { id: "t" } }, [{ actor: { uuid: "Actor.ally" } }]);
    const base = { id: "f", lit: true, magical: true, casterDc: 20, spellRank: 3 };
    for (const source of [base, { ...base, casterActorUuid: "Actor.ally" }, { ...base, casterActorUuid: "Actor.foe" }, { ...base, lit: false }, { ...base, spellRank: undefined }])
      for (const controller of [null, { controllerTokenId: "t", controllerActorUuid: "Actor.dragon" }, { controllerTokenId: "x", controllerActorUuid: "Actor.foe" }]) {
        expect(outcomeGate(source, controller, side).result).toBe(fireOutcomeFor(source, controller, side));
        expect(unresolvableField(source) === null).toBe(fireOutcomeFor(source, null, { sideActorUuids: [] }) !== null);
      }
  });
});
