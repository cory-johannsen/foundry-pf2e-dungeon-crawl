// #3082: under holdAi the candidates stage never runs, so every feat / NPC-ability / self / summon / move / strike entry
// was missing from getPendingAgentTurn.candidates. A held turn now stores 'picks = every vocabulary entry' (the real pick
// shape, `offeredKeys` as the real stage) and the vocabulary caps are lifted while held. Real getPendingAgentTurn and
// applyAgentDecision over a live-shaped combat (tests/helpers/feat-execution-fixture.mjs); NPC ability items are real
// compiled bestiary text (the coverage slice); the feat is the real Chaotic Spell pack item.
import { readFileSync } from "node:fs";
import { describe, it, expect, beforeEach, vi } from "vitest";
import { requirePf2eDataDir } from "../tools/lib/pf2e-data-dir.mjs";
import { applyAgentDecision, getPendingAgentTurn, runAgentDecisionLoop } from "../scripts/dungeon-combat.mjs";
import { installGlobals, makeCombatant, makeCombat, makeStrike, makeWeapon, turnState, MODULE_ID } from "./helpers/feat-execution-fixture.mjs";

const { entries: SLICE } = JSON.parse(readFileSync(new URL("./fixtures/npc-self-ability-slice.json", import.meta.url), "utf8"));
const { packsDir } = requirePf2eDataDir();
const CHAOTIC_DOC = JSON.parse(readFileSync(`${packsDir}/feats/class/shared-class-feats/level-8/chaotic-spell.json`, "utf8"));

function ability(actor, name, id = "ab1") {
  const entry = SLICE.find((e) => e.actor === actor && e.name === name);
  if (!entry) throw new Error(`fixture has no ${actor}: ${name}`);
  const item = structuredClone(entry.item);
  return {
    ...item, id, slug: null, uuid: `Actor.npc.Item.${id}`,
    getOriginData: () => ({ rollOptions: ["origin:item:x"] }),
    update: vi.fn(async () => {}), toMessage: vi.fn(async () => {}),
  };
}

function hold(combat, sceneFlags = { holdAi: true }) {
  combat.scene.flags = { [MODULE_ID]: { ...sceneFlags } };
  combat.scene.getFlag = (_m, k) => sceneFlags[k];
  return combat;
}

const PHALANX = "Compendium.pf2e.bestiary-effects.Item.l62iAFL3EO7wSsLL";
let services;
const serviceCalls = () => services.mock.calls.filter(([u]) => String(u).startsWith("http://svc"));
beforeEach(() => {
  installGlobals();
  vi.spyOn(console, "error").mockImplementation(() => {});
  globalThis.game.settings = { get: (_m, key) => (key === "agentServiceUrl" ? "http://svc" : key === "movementStepDelayMs" ? 0 : undefined) };
  globalThis.game.i18n = { format: (k) => k, localize: (k) => k };
  services = vi.fn(async () => { throw new Error("no network in tests"); });
  globalThis.fetch = services;
  globalThis.Roll = class { constructor(f) { this.formula = f; } async evaluate() { this.total = 7; return this; } async toMessage() {} };
  const ROUND = { expiry: "turn-start", sustained: false, unit: "rounds", value: 1 };
  const effectDoc = (slug, name, rules) => ({ slug, name, system: { rules, duration: ROUND }, toObject() { return { _id: "orig", name, type: "effect", system: { rules: structuredClone(rules), duration: { ...ROUND } } }; } });
  const docs = { [PHALANX]: effectDoc("effect-form-a-phalanx", "Effect: Form a Phalanx", [{ key: "FlatModifier", selector: "ac", type: "circumstance", value: 2 }]) };
  globalThis.fromUuid = vi.fn(async (uuid) => docs[uuid] ?? null);
});

function npcSelfSetup(items) {
  const npc = makeCombatant({ id: "npc", gx: 1, gy: 1, disposition: -1, action: items });
  npc.actor.items = items;
  npc.actor.applyDamage = vi.fn(async () => {});
  const combat = makeCombat(npc, [], { picks: null, width: 12 });
  combat.turns = [npc];
  return { npc, combat };
}

describe("a held turn exposes the vocabulary as candidates (#3082)", () => {
  it("an NPC self ability is a candidate after the held turn, applyAgentDecision applies it, no service call, one whisper", async () => {
    const item = ability("Skeleton Infantry", "Form a Phalanx");
    const { npc, combat } = npcSelfSetup([item]);
    hold(combat);
    await runAgentDecisionLoop(combat, npc);
    const pending = await getPendingAgentTurn(combat);
    expect(pending.candidates.map((c) => c.id)).toContain("npcSelf:ab1");
    expect(turnState(combat).maneuverPicks).toEqual([{ type: "npcSelf", slug: "form-a-phalanx", targetId: null }]);
    expect(globalThis.ChatMessage.create).toHaveBeenCalledTimes(1); // the one hold whisper
    await applyAgentDecision(combat, "npc", "npcSelf:ab1", "r");
    expect(npc.actor.createEmbeddedDocuments).toHaveBeenCalledTimes(1);
    expect(serviceCalls()).toEqual([]);
  });

  it("a real feat (Chaotic Spell) is a candidate after the held turn", async () => {
    const sys = CHAOTIC_DOC.system;
    const feat = {
      id: "cs1", slug: "chaotic-spell", name: CHAOTIC_DOC.name, type: "feat", uuid: "Actor.npc.Item.cs1", img: "x.webp",
      system: { actionType: sys.actionType, actions: sys.actions, traits: { value: [...sys.traits.value] }, frequency: null, selfEffect: null, rules: [], description: { value: sys.description.value } },
      flags: { pf2e: { rulesSelections: {} } }, toMessage: vi.fn(async () => {}), update: vi.fn(async () => {}),
    };
    const wiz = makeCombatant({ id: "wiz", gx: 0, gy: 0, disposition: -1, type: "character", actions: [makeStrike(makeWeapon({ id: "w", slug: "dagger" }))] });
    const spell = {
      id: "sp1", slug: "scorch", name: "Scorch", rank: 3,
      system: { traits: { value: ["fire"] }, level: { value: 3 }, location: { heightenedLevel: 3 }, area: null, target: { value: "1 creature" }, time: { value: "2" }, range: { value: "60 feet" }, duration: { value: "", sustained: false }, defense: { save: { statistic: "reflex", basic: true } }, damage: { 0: { formula: "6d6", type: "fire", kinds: {}, materials: [] } } },
    };
    wiz.actor.spellcasting = { contents: [{ id: "e1", tradition: "arcane", system: { prepared: { value: "innate" } }, statistic: { dc: { value: 25 } }, cast: vi.fn(async () => {}), spells: { contents: [spell] } }] };
    wiz.actor.level = 9;
    wiz.actor.itemTypes.feat = [feat];
    const foe = makeCombatant({ id: "foe", gx: 2, gy: 0, disposition: 1 });
    const combat = makeCombat(wiz, [foe], { picks: null });
    combat.turns = [wiz, foe];
    hold(combat);
    await runAgentDecisionLoop(combat, wiz);
    const pending = await getPendingAgentTurn(combat);
    expect(pending.candidates.find((c) => c.kind === "spellshape")).toMatchObject({ slug: "chaotic-spell" });
    expect(serviceCalls()).toEqual([]);
  });

  it("picks are stored once: repeated getPendingAgentTurn and a second held loop change nothing", async () => {
    const item = ability("Skeleton Infantry", "Form a Phalanx");
    const { npc, combat } = npcSelfSetup([item]);
    hold(combat);
    await runAgentDecisionLoop(combat, npc);
    await getPendingAgentTurn(combat);
    const counter = turnState(combat).counter;
    await getPendingAgentTurn(combat);
    await getPendingAgentTurn(combat);
    await runAgentDecisionLoop(combat, npc);
    expect(turnState(combat).counter).toBe(counter);
    expect(globalThis.ChatMessage.create).toHaveBeenCalledTimes(1);
  });

  it("an entry that appears after the first held turn is exposed by the next one", async () => {
    const first = ability("Skeleton Infantry", "Form a Phalanx", "ab1");
    const { npc, combat } = npcSelfSetup([first]);
    hold(combat);
    await runAgentDecisionLoop(combat, npc);
    const later = { ...ability("Skeleton Infantry", "Form a Phalanx", "ab2"), name: "Hold the Line" };
    npc.actor.itemTypes.action.push(later);
    npc.actor.items.push(later);
    await runAgentDecisionLoop(combat, npc);
    const ids = (await getPendingAgentTurn(combat)).candidates.map((c) => c.id);
    expect(ids).toContain("npcSelf:ab1");
    expect(ids.some((id) => id.startsWith("npcSelf:ab2"))).toBe(true);
  });

  it("the caps are lifted under a hold: ten self abilities are ten candidates, and eight in a normal combat", async () => {
    const items = Array.from({ length: 10 }, (_, i) => ability("Skeleton Infantry", "Form a Phalanx", `ab${i + 1}`));
    const held = npcSelfSetup(items);
    hold(held.combat);
    const heldTurn = await getPendingAgentTurn(held.combat);
    expect(heldTurn.npcSelfVocabulary).toHaveLength(10);
    expect(heldTurn.candidates.filter((c) => c.type === "npcSelf")).toHaveLength(10);
    const free = npcSelfSetup(items);
    hold(free.combat, {});
    const freeTurn = await getPendingAgentTurn(free.combat);
    expect(freeTurn.npcSelfVocabulary).toHaveLength(8); // NPC_SELF_VOCABULARY_CAP still applies in normal play
    const again = await getPendingAgentTurn(held.combat); // and the scope is closed again once the held build returns
    expect(again.npcSelfVocabulary).toHaveLength(10);
    expect((await getPendingAgentTurn(free.combat)).npcSelfVocabulary).toHaveLength(8);
  });

  it("a non-held combat is unchanged: getPendingAgentTurn stores no picks and lists no vocabulary candidate", async () => {
    const item = ability("Skeleton Infantry", "Form a Phalanx");
    const { combat } = npcSelfSetup([item]);
    hold(combat, {});
    const pending = await getPendingAgentTurn(combat);
    expect(pending.npcSelfVocabulary).toHaveLength(1);
    expect(pending.candidates.some((c) => c.type === "npcSelf")).toBe(false);
    expect(turnState(combat).maneuverPicks).toBeNull();
  });
});

describe("vocabulary cap scope (#3082)", () => {
  it("lifts only inside the scope and closes it even when the callback throws", async () => {
    const { vocabularyCap, withLiftedVocabularyCaps } = await import("../scripts/vocabulary-caps.mjs");
    expect(vocabularyCap(8)).toBe(8);
    expect(await withLiftedVocabularyCaps(true, async () => vocabularyCap(8))).toBe(Infinity);
    await expect(withLiftedVocabularyCaps(true, async () => { throw new Error("x"); })).rejects.toThrow("x");
    expect(vocabularyCap(8)).toBe(8);
    expect(await withLiftedVocabularyCaps(false, async () => vocabularyCap(8))).toBe(8);
  });
});

describe("every vocabulary cap site reads the lifted scope (#3082, source scan)", () => {
  it("no scripts file slices or slot-caps by a bare *_VOCABULARY_CAP, and the 15 known sites go through vocabularyCap", async () => {
    const { readdirSync } = await import("node:fs");
    const dir = new URL("../scripts/", import.meta.url);
    let wrapped = 0;
    const bare = [];
    for (const f of readdirSync(dir).filter((n) => n.endsWith(".mjs"))) {
      const text = readFileSync(new URL(f, dir), "utf8");
      for (const line of text.split("\n")) {
        if (/^\s*(\/\/|\*)/.test(line)) continue;
        if (/\.slice\(0,\s*[A-Z_]*VOCABULARY_CAP\)|capSlots\([A-Z_]*VOCABULARY_CAP\)/.test(line)) bare.push(`${f}: ${line.trim()}`);
        wrapped += (line.match(/vocabularyCap\([A-Z_]*VOCABULARY_CAP\)/g) ?? []).length;
      }
    }
    expect(bare).toEqual([]);
    expect(wrapped).toBe(15);
  });
});
