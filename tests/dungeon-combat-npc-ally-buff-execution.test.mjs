// tests/dungeon-combat-npc-ally-buff-execution.test.mjs
import { readFileSync } from "node:fs";
import { describe, it, expect, beforeEach, vi } from "vitest";
import { applyAgentDecision, getPendingAgentTurn, executeNpcSelfCandidate } from "../scripts/dungeon-combat.mjs";
import { installGlobals, makeCombatant, makeCombat, turnState, MODULE_ID } from "./helpers/feat-execution-fixture.mjs";

// #981: applyAgentDecision's `npcSelf` branch for the ally-buff families,
// end-to-end through the real getPendingAgentTurn rebuild with persisted
// picks. Battle Cry is real compiled bestiary text (the #934 coverage slice).

const { entries: SLICE } = JSON.parse(
  readFileSync(new URL("./fixtures/npc-self-ability-slice.json", import.meta.url), "utf8"),
);

function battleCry(id = "ab1") {
  const entry = SLICE.find((e) => e.actor === "Orc Commander" && e.name === "Battle Cry");
  const item = structuredClone(entry.item);
  return {
    ...item,
    id,
    slug: null,
    uuid: `Actor.npc.Item.${id}`,
    getOriginData: () => ({ rollOptions: ["origin:item:x"] }),
    update: vi.fn(async () => {}),
    toMessage: vi.fn(async () => {}),
  };
}

const CRY = "Compendium.pf2e.bestiary-effects.Item.Yqq4AkZ9lrm4CcID";
const ROUND = { expiry: "turn-start", sustained: false, unit: "rounds", value: 1 };
const SINGLE_EFFECT = "Compendium.pf2e.bestiary-effects.Item.singleEffect000";

beforeEach(() => {
  installGlobals();
  globalThis.game.settings = { get: (_m, key) => (key === "movementStepDelayMs" ? 0 : undefined) };
  const effectDoc = (slug, name) => ({
    slug,
    name,
    system: { rules: [{ key: "FlatModifier", selector: "attack", type: "status", value: 1 }], duration: ROUND },
    toObject() {
      return { _id: "orig", name: this.name, type: "effect", system: { rules: structuredClone(this.system.rules), duration: { ...ROUND } } };
    },
  });
  const docs = { [CRY]: effectDoc("effect-battle-cry", "Effect: Battle Cry"), [SINGLE_EFFECT]: effectDoc("effect-rally", "Effect: Rally") };
  globalThis.fromUuid = vi.fn(async (uuid) => docs[uuid] ?? null);
});

function member(id, gx, gy, { disposition = -1, traits = ["orc"], effect = [] } = {}) {
  const c = makeCombatant({ id, gx, gy, disposition, effect });
  c.actor.system.traits.value = traits;
  c.actor.system.details = { level: { value: 1 } };
  return c;
}

function setup({ item, allies = [], picks, actionsRemaining = 3 }) {
  const npc = member("npc", 1, 1, { traits: ["orc"] });
  npc.actor.itemTypes.action = [item];
  npc.actor.items = [item];
  const combat = makeCombat(npc, allies, { picks, actionsRemaining, width: 24 });
  combat.turns = [npc, ...allies];
  return { npc, combat };
}

const CRY_PICK = [{ type: "npcSelf", slug: "battle-cry", targetId: null, rationale: "rally" }];

describe("ally-buff execution: allyEffectArea (#981)", () => {
  it("creates the linked effect on the actor and each eligible ally, origin = the acting NPC, skipping one that already has it", async () => {
    const item = battleCry();
    const has = { slug: "effect-battle-cry", system: { context: { origin: { item: item.uuid } } } };
    const orc = member("orc1", 3, 1);
    const haveIt = member("orc2", 4, 1, { effect: [has] });
    const goblin = member("gob", 5, 1, { traits: ["goblin"] });
    const { npc, combat } = setup({ item, allies: [orc, haveIt, goblin], picks: CRY_PICK });

    const pending = await getPendingAgentTurn(combat);
    expect(pending.npcSelfVocabulary).toEqual([
      expect.objectContaining({ family: "allyEffectArea", slug: "battle-cry", targetId: null, affectedIds: ["npc", "orc1"] }),
    ]);
    await applyAgentDecision(combat, "npc", "npcSelf:ab1", "rally");

    expect(npc.actor.createEmbeddedDocuments).toHaveBeenCalledTimes(1);
    expect(orc.actor.createEmbeddedDocuments).toHaveBeenCalledTimes(1);
    expect(haveIt.actor.createEmbeddedDocuments).not.toHaveBeenCalled();
    expect(goblin.actor.createEmbeddedDocuments).not.toHaveBeenCalled();
    const [type, [source]] = orc.actor.createEmbeddedDocuments.mock.calls[0];
    expect(type).toBe("Item");
    expect(source).toMatchObject({
      _id: null,
      name: "Effect: Battle Cry",
      flags: { [MODULE_ID]: { agentSelfEffect: true } },
      system: {
        context: {
          origin: { actor: "Actor.npc", token: "Scene.s.Token.npc", item: "Actor.npc.Item.ab1", rollOptions: ["origin:item:x"] },
          target: { actor: "Actor.orc1", token: "Scene.s.Token.orc1" },
        },
      },
    });
    expect(item.toMessage).toHaveBeenCalledTimes(1);
    expect(turnState(combat)).toMatchObject({ actionsRemaining: 2 });
    const record = combat.getFlag(MODULE_ID, "agentLog").at(-1);
    expect(record).toMatchObject({ type: "npcSelf", result: { text: "gives Effect: Battle Cry to npc, orc1", tone: "success" } });
  });

  it("recomputes the affected set at execution time, dropping an ally that moved out of range since the vocabulary was built", async () => {
    const item = battleCry();
    const near = member("near", 3, 1);
    const wanderer = member("wanderer", 4, 1);
    const { npc, combat } = setup({ item, allies: [near, wanderer], picks: CRY_PICK });
    expect((await getPendingAgentTurn(combat)).npcSelfVocabulary[0].affectedIds).toEqual(["npc", "near", "wanderer"]);

    wanderer.token.x = 40 * 100; // far beyond 60 ft
    const result = await executeNpcSelfCandidate(combat, npc, { type: "npcSelf", family: "allyEffectArea", itemId: "ab1" });
    expect(result.performed).toBe(true);
    expect(near.actor.createEmbeddedDocuments).toHaveBeenCalledTimes(1);
    expect(wanderer.actor.createEmbeddedDocuments).not.toHaveBeenCalled();
  });

  it("does not spend the action when every candidate already has the effect", async () => {
    const item = battleCry();
    const has = { slug: "effect-battle-cry", system: { context: { origin: { item: "somewhere else" } } } };
    const orc = member("orc1", 3, 1, { effect: [has] });
    const { npc, combat } = setup({ item, allies: [orc], picks: CRY_PICK });
    npc.actor.itemTypes.effect.push({ ...has });
    const before = turnState(combat).actionsRemaining;
    await applyAgentDecision(combat, "npc", "npcSelf:ab1", "rally");
    expect(item.toMessage).not.toHaveBeenCalled();
    expect(npc.actor.createEmbeddedDocuments).not.toHaveBeenCalled();
    expect(turnState(combat).actionsRemaining).toBe(before);
  });

  it("does not spend the action when every creation attempt fails", async () => {
    const item = battleCry();
    const orc = member("orc1", 3, 1);
    const { npc, combat } = setup({ item, allies: [orc], picks: CRY_PICK });
    const boom = vi.fn(async () => {
      throw new Error("nope");
    });
    npc.actor.createEmbeddedDocuments = boom;
    orc.actor.createEmbeddedDocuments = boom;
    vi.spyOn(console, "error").mockImplementation(() => {});
    await applyAgentDecision(combat, "npc", "npcSelf:ab1", "rally");
    expect(item.toMessage).not.toHaveBeenCalled();
    expect(turnState(combat)).toMatchObject({ actionsRemaining: 3, maneuverPicks: [] });
  });

  it("spends the action and reports success when at least one ally got the effect even though another failed", async () => {
    const item = battleCry();
    const orc = member("orc1", 3, 1);
    const { npc, combat } = setup({ item, allies: [orc], picks: CRY_PICK });
    orc.actor.createEmbeddedDocuments = vi.fn(async () => {
      throw new Error("nope");
    });
    vi.spyOn(console, "error").mockImplementation(() => {});
    await applyAgentDecision(combat, "npc", "npcSelf:ab1", "rally");
    expect(npc.actor.createEmbeddedDocuments).toHaveBeenCalledTimes(1);
    expect(item.toMessage).toHaveBeenCalledTimes(1);
    expect(turnState(combat)).toMatchObject({ actionsRemaining: 2 });
    const record = combat.getFlag(MODULE_ID, "agentLog").at(-1);
    expect(record.result.text).toBe("gives Effect: Battle Cry to npc");
    expect(record.gmNote).toContain("could not apply Effect: Battle Cry to orc1");
  });
});

describe("ally-buff execution: allyEffectSingle (#981)", () => {
  function rally() {
    return {
      id: "ab2", uuid: "Actor.npc.Item.ab2", slug: null, name: "Rally", type: "action",
      getOriginData: () => ({ rollOptions: [] }),
      update: vi.fn(async () => {}),
      toMessage: vi.fn(async () => {}),
      system: {
        actionType: { value: "action" }, actions: { value: 1 }, traits: { value: [] }, frequency: null, selfEffect: null,
        description: { value: `<p>The creature gives a willing humanoid within 10 feet a +1 status bonus to attack rolls for 1 round.</p><p>@UUID[${SINGLE_EFFECT}]{Effect: Rally}</p>` },
      },
    };
  }

  it("applies the effect to exactly the picked ally", async () => {
    const item = rally();
    const a = member("a", 2, 1, { traits: ["humanoid"] });
    const b = member("b", 3, 1, { traits: ["humanoid"] });
    const { npc, combat } = setup({ item, allies: [a, b], picks: [{ type: "npcSelf", slug: "rally", targetId: "b", rationale: "r" }] });
    const pending = await getPendingAgentTurn(combat);
    expect(pending.npcSelfVocabulary.map((v) => v.targetId)).toEqual(["a", "b"]);
    expect(pending.candidates.filter((c) => c.type === "npcSelf").map((c) => c.id)).toEqual(["npcSelf:ab2:b"]);
    await applyAgentDecision(combat, "npc", "npcSelf:ab2:b", "r");
    expect(b.actor.createEmbeddedDocuments).toHaveBeenCalledTimes(1);
    expect(a.actor.createEmbeddedDocuments).not.toHaveBeenCalled();
    expect(npc.actor.createEmbeddedDocuments).not.toHaveBeenCalled();
    expect(combat.getFlag(MODULE_ID, "agentLog").at(-1).result.text).toBe("gives Effect: Rally to b");
  });
});
