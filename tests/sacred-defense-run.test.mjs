import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { requirePf2eDataDir } from "../tools/lib/pf2e-data-dir.mjs";
import { applyAgentDecision, getPendingAgentTurn } from "../scripts/dungeon-combat.mjs";
import { installGlobals, makeCombatant, makeCombat, turnState, MODULE_ID } from "./helpers/feat-execution-fixture.mjs";

// #3338: Sacred Defense through the real turn: the vocabulary builder offers one self entry, applyAgentDecision runs the shipped
// override through executeTargetedActionFeat (the actor itself is the target) and runSequence with the real step executors, the
// Religion roll comes from the live-shaped skill Statistic, the effect is created from the real pack item with its picks baked in,
// and the hourly use is spent with its refill stamp (a critical failure pushes the stamp a day out).
const PACKS = requirePf2eDataDir().packsDir;
const pack = (...p) => JSON.parse(readFileSync(join(PACKS, ...p), "utf8"));
const featJson = pack("feats", "skill", "level-7", "sacred-defense.json");
const effectJson = pack("feat-effects", "effect-sacred-defense.json");
const NOW = 1000;

const feat = () => {
  const flags = {};
  const item = {
    id: "sd1", slug: "sacred-defense", name: "Sacred Defense", uuid: "Actor.me.Item.sd1", type: "feat", img: "f.webp",
    system: { ...structuredClone(featJson.system), slug: "sacred-defense", frequency: { value: 1, max: 1, per: "PT1H" } },
    flags,
    getFlag: (scope, key) => flags[scope]?.[key],
    getOriginData: () => ({ rollOptions: [] }),
    toMessage: vi.fn(async () => {}),
  };
  item.update = vi.fn(async (data) => {
    for (const [k, v] of Object.entries(data)) {
      if (k === "system.frequency.value") item.system.frequency.value = v;
      else if (k.startsWith("flags.")) {
        const [, scope, key] = k.split(".");
        (flags[scope] ??= {})[key] = v;
      }
    }
  });
  return item;
};

function setup({ degree = 2, rank = 3, mod = 25, existing = null } = {}) {
  const item = feat();
  const me = makeCombatant({ id: "me", gx: 0, gy: 1, disposition: -1, type: "character", feat: [item] });
  const roll = vi.fn(async () => ({ degreeOfSuccess: degree }));
  me.actor.skills = { religion: { rank, mod, roll } };
  me.actor.getRollOptions = () => [`skill:religion:rank:${rank}`];
  me.actor.level = 15;
  me.actor.getActiveTokens = () => [{}];
  if (existing) me.actor.itemTypes.effect.push(existing);
  const foe = makeCombatant({ id: "foe", gx: 9, gy: 1, disposition: 1 });
  foe.actor.armorClass = { value: 18 };
  const combat = makeCombat(me, [foe], { actionsRemaining: 3, picks: [{ type: "feat", slug: "sacred-defense", targetId: null, rationale: "r" }], width: 40 });
  combat.turns = [me, foe];
  for (const c of [me, foe]) c.parent = combat;
  globalThis.fromUuid = vi.fn(async () => ({ toObject: () => structuredClone(effectJson), name: "Effect: Sacred Defense" }));
  return { me, foe, combat, item, roll };
}
const created = (me) => me.actor.createEmbeddedDocuments.mock.calls.flatMap((c) => c[1]);
const tempHp = (source) => Math.ceil(source.flags.pf2e.rulesSelections.dc * source.flags.pf2e.rulesSelections.degree) * 5;

beforeEach(() => {
  installGlobals();
  globalThis.game.settings = { get: () => undefined };
  globalThis.game.time.worldTime = NOW;
});
afterEach(() => vi.restoreAllMocks());

describe("Sacred Defense through the real turn (#3338)", () => {
  it("is offered once, with no target, at one action", async () => {
    const { combat } = setup();
    const turn = await getPendingAgentTurn(combat);
    const entries = turn.featVocabulary.filter((e) => e.slug === "sacred-defense");
    expect(entries).toHaveLength(1);
    expect(entries[0]).toMatchObject({ kind: "targetedAction", cost: 1, targetId: null });
  });
  it("a success makes the effect with 5 temporary HP, spends the action and the hourly use with its stamp", async () => {
    const { me, combat, item, roll } = setup({ degree: 2 });
    await applyAgentDecision(combat, "me", "feat:sd1", "r");
    expect(roll).toHaveBeenCalledWith(expect.objectContaining({ dc: { value: 30 } }));
    expect(created(me)).toHaveLength(1);
    expect(tempHp(created(me)[0])).toBe(5);
    expect(created(me)[0].flags[MODULE_ID].endsWithCombat).toBe(true);
    expect(turnState(combat).actionsRemaining).toBe(2);
    expect(item.system.frequency.value).toBe(0);
    expect(item.flags[MODULE_ID].frequencyRefillAt).toBe(NOW + 3600);
  });
  it("a critical success gives 10", async () => {
    const { me, combat } = setup({ degree: 3 });
    await applyAgentDecision(combat, "me", "feat:sd1", "r");
    expect(tempHp(created(me)[0])).toBe(10);
  });
  it("a legendary character with a high modifier rolls DC 40: 15 on a success, 25 on a critical success", async () => {
    const a = setup({ degree: 2, rank: 4, mod: 45 });
    await applyAgentDecision(a.combat, "me", "feat:sd1", "r");
    expect(a.roll).toHaveBeenCalledWith(expect.objectContaining({ dc: { value: 40 } }));
    expect(tempHp(created(a.me)[0])).toBe(15);
    const b = setup({ degree: 3, rank: 4, mod: 45 });
    await applyAgentDecision(b.combat, "me", "feat:sd1", "r");
    expect(tempHp(created(b.me)[0])).toBe(25);
  });
  it("a failure makes nothing but still spends the action and the use", async () => {
    const { me, combat, item } = setup({ degree: 1 });
    await applyAgentDecision(combat, "me", "feat:sd1", "r");
    expect(created(me)).toEqual([]);
    expect(turnState(combat).actionsRemaining).toBe(2);
    expect(item.system.frequency.value).toBe(0);
    expect(item.flags[MODULE_ID].frequencyRefillAt).toBe(NOW + 3600);
  });
  it("a critical failure locks the feat for a day: the stamp is a day out, and it is not offered next turn", async () => {
    const { me, combat, item } = setup({ degree: 0 });
    await applyAgentDecision(combat, "me", "feat:sd1", "r");
    expect(created(me)).toEqual([]);
    expect(item.system.frequency.value).toBe(0);
    expect(item.flags[MODULE_ID].frequencyRefillAt).toBe(NOW + 86400);
    globalThis.game.time.worldTime = NOW + 7200; // two hours on: a plain failure's use would be back, this one is not
    const turn = await getPendingAgentTurn(combat);
    expect(turn.featVocabulary.some((e) => e.slug === "sacred-defense")).toBe(false);
    globalThis.game.time.worldTime = NOW + 86400;
    const later = await getPendingAgentTurn(combat);
    expect(later.featVocabulary.some((e) => e.slug === "sacred-defense")).toBe(true);
  });
  it("a plain failure's hourly use is back an hour on", async () => {
    const { combat } = setup({ degree: 1 });
    await applyAgentDecision(combat, "me", "feat:sd1", "r");
    globalThis.game.time.worldTime = NOW + 3599;
    expect((await getPendingAgentTurn(combat)).featVocabulary.some((e) => e.slug === "sacred-defense")).toBe(false);
    globalThis.game.time.worldTime = NOW + 3600;
    expect((await getPendingAgentTurn(combat)).featVocabulary.some((e) => e.slug === "sacred-defense")).toBe(true);
  });
  it("is not offered for an actor with no Religion skill, and nothing is rolled or spent when the roll gives no result", async () => {
    const none = setup();
    none.me.actor.skills = {};
    expect((await getPendingAgentTurn(none.combat)).featVocabulary.some((e) => e.slug === "sacred-defense")).toBe(false);
    const dead = setup();
    dead.roll.mockResolvedValue({});
    await applyAgentDecision(dead.combat, "me", "feat:sd1", "r");
    expect(created(dead.me)).toEqual([]);
    expect(dead.item.system.frequency.value).toBe(1);
    expect(turnState(dead.combat).actionsRemaining).toBe(3);
  });
});
