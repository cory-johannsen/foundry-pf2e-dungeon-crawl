import { describe, it, expect, beforeEach, vi } from "vitest";
import { readFileSync } from "node:fs";
import { chooseEnemyOutcome, playerReactionRegistry, cancelPlayerReactionPrompts } from "../scripts/dungeon-combat.mjs";

function installFoundryStubs() {
  globalThis.foundry = { utils: { randomID: () => `rid${Math.random()}`, escapeHTML: (s) => s } };
  globalThis.ChatMessage = {
    calls: [],
    create: async (data) => {
      ChatMessage.calls.push(data);
      return { id: "m1", ...data, update: async () => {} };
    },
    getWhisperRecipients: () => [{ id: "gm1" }],
  };
  globalThis.game = {
    user: { id: "gm1", isGM: true },
    users: [],
    i18n: { format: (key, data) => `${key}|${JSON.stringify(data)}`, localize: (key) => key },
    settings: { get: () => 30 },
    actors: { party: { members: [] } },
  };
}

const enemyOf = ({ agentControlled = true, traits = [], conditions = [] } = {}) => ({
  id: "enemy",
  name: "Goblin",
  getFlag: (_m, key) => (key === "agentControlled" ? agentControlled : undefined),
  actor: {
    traits: new Set(traits),
    hasCondition: (slug) => conditions.includes(slug),
  },
  token: { id: "t" },
});
const reactor = { id: "champ", name: "Paladin" };
const combat = { id: "combat1", scene: { id: "s1" } };
const GLIMPSE = [{ id: "repent", label: "Repent" }, { id: "refuse", label: "Refuse" }];

function base(over = {}) {
  return {
    combat,
    reaction: "glimpse-of-redemption",
    reactor,
    enemy: enemyOf(),
    options: GLIMPSE,
    inputs: { forfeitedDamage: 3 },
    ...over,
  };
}

describe("#1030 chooseEnemyOutcome", () => {
  beforeEach(installFoundryStubs);

  it("(a) a mindless enemy refuses by policy and is never asked", async () => {
    const request = vi.fn();
    const out = await chooseEnemyOutcome(base({ enemy: enemyOf({ agentControlled: false, traits: ["mindless"] }) }), { owners: () => [{ id: "u1" }], gmLess: false, request, chat: async () => {} });
    expect(out).toEqual({ choice: "refuse", source: "policy" });
    expect(request).not.toHaveBeenCalled();
  });

  it.each(["unconscious", "paralyzed", "dead"])("a %s enemy refuses by policy", async (cond) => {
    const request = vi.fn();
    const out = await chooseEnemyOutcome(base({ enemy: enemyOf({ agentControlled: false, conditions: [cond] }) }), { owners: () => [{ id: "u1" }], request, chat: async () => {} });
    expect(out).toEqual({ choice: "refuse", source: "policy" });
    expect(request).not.toHaveBeenCalled();
  });

  it("(b) an AI-controlled enemy uses the policy, no card", async () => {
    const request = vi.fn();
    const chat = async () => {};
    expect(await chooseEnemyOutcome(base({ inputs: { forfeitedDamage: 3 } }), { request, chat })).toEqual({ choice: "repent", source: "policy" });
    expect(await chooseEnemyOutcome(base({ inputs: { forfeitedDamage: 20 } }), { request, chat })).toEqual({ choice: "refuse", source: "policy" });
    expect(request).not.toHaveBeenCalled();
  });

  it("Iron Command inputs reach the policy", async () => {
    const out = await chooseEnemyOutcome(
      base({ reaction: "iron-command", options: [{ id: "kneel", label: "Kneel" }, { id: "refuse", label: "Refuse" }], inputs: { level: 19 } }),
      { chat: async () => {} },
    );
    expect(out).toEqual({ choice: "kneel", source: "policy" });
  });

  const humanDeps = (request, extra = {}) => ({ owners: () => [{ id: "u1" }], gmLess: false, request, chat: async () => {}, ...extra });

  it("(c) a human enemy's card answer is used", async () => {
    const request = vi.fn(async () => ({ choiceId: "repent", source: "player" }));
    const out = await chooseEnemyOutcome(base({ enemy: enemyOf({ agentControlled: false }), inputs: { forfeitedDamage: 99 } }), humanDeps(request));
    expect(out).toEqual({ choice: "repent", source: "player" });
    expect(request).toHaveBeenCalledTimes(1);
  });

  it("(d) a timeout falls back to the policy", async () => {
    const request = async () => ({ choiceId: null, source: "timeout" });
    const out = await chooseEnemyOutcome(base({ enemy: enemyOf({ agentControlled: false }), inputs: { forfeitedDamage: 99 } }), humanDeps(request));
    expect(out).toEqual({ choice: "refuse", source: "policy" });
  });

  it("(e) a choice id outside the options falls back to the policy", async () => {
    const request = async () => ({ choiceId: "kneel", source: "player" });
    const out = await chooseEnemyOutcome(base({ enemy: enemyOf({ agentControlled: false }), inputs: { forfeitedDamage: 1 } }), humanDeps(request));
    expect(out).toEqual({ choice: "repent", source: "policy" });
  });

  it("(f) GM-less mode never asks", async () => {
    const request = vi.fn();
    const out = await chooseEnemyOutcome(base({ enemy: enemyOf({ agentControlled: false }) }), humanDeps(request, { gmLess: true }));
    expect(out.source).toBe("policy");
    expect(request).not.toHaveBeenCalled();
  });

  it("no live owner means the policy", async () => {
    const request = vi.fn();
    const out = await chooseEnemyOutcome(base({ enemy: enemyOf({ agentControlled: false }) }), humanDeps(request, { owners: () => [] }));
    expect(out.source).toBe("policy");
    expect(request).not.toHaveBeenCalled();
  });

  it("(g) a throwing request falls back to the policy", async () => {
    const request = async () => { throw new Error("boom"); };
    const out = await chooseEnemyOutcome(base({ enemy: enemyOf({ agentControlled: false }), inputs: { forfeitedDamage: 1 } }), humanDeps(request));
    expect(out).toEqual({ choice: "repent", source: "policy" });
  });

  it("(h) posts the public result line once, with (auto) only for policy", async () => {
    const chat = vi.fn(async () => {});
    await chooseEnemyOutcome(base(), { chat });
    expect(chat).toHaveBeenCalledTimes(1);
    expect(chat.mock.calls[0][0].content).toContain("(auto)");
    const chat2 = vi.fn(async () => {});
    await chooseEnemyOutcome(base({ enemy: enemyOf({ agentControlled: false }) }), humanDeps(async () => ({ choiceId: "refuse", source: "player" }), { chat: chat2 }));
    expect(chat2).toHaveBeenCalledTimes(1);
    expect(chat2.mock.calls[0][0].content).not.toContain("(auto)");
  });

  it("(i) the lang keys exist", () => {
    const lang = JSON.parse(readFileSync(new URL("../lang/en.json", import.meta.url), "utf8"));
    for (const k of ["EnemyChoiceCard", "EnemyChoiceResult", "EnemyChoiceRepent", "EnemyChoiceRefuse", "EnemyChoiceKneel"]) {
      expect(lang[`PF2EDC.Dungeon.Combat.${k}`], k).toBeTruthy();
    }
  });
});

describe("#1030 the human enemy card (real registry)", () => {
  beforeEach(() => {
    installFoundryStubs();
    vi.useFakeTimers();
  });

  const humanEnemy = () => enemyOf({ agentControlled: false });
  const deps = { owners: () => [{ id: "u1" }], gmLess: false };

  it("a click on a card button resolves immediately and the card is whispered with the prompt flag", async () => {
    const pending = chooseEnemyOutcome(base({ enemy: humanEnemy(), inputs: { forfeitedDamage: 99 } }), deps);
    await vi.advanceTimersByTimeAsync(0);
    const card = ChatMessage.calls.find((c) => c.flags?.["pf2e-dungeon-crawl"]?.reactionPrompt);
    expect(card).toBeTruthy();
    expect(card.whisper).toEqual(expect.arrayContaining(["u1", "gm1"]));
    expect(card.content).toContain('data-pf2edc-prompt-choice="repent"');
    expect(card.content).toContain('data-pf2edc-prompt-choice="refuse"');
    const { promptId } = card.flags["pf2e-dungeon-crawl"].reactionPrompt;
    expect(playerReactionRegistry.answer(promptId, "repent", { id: "u1", isGM: false })).toBe(true);
    expect(await pending).toEqual({ choice: "repent", source: "player" });
  });

  it("never answering falls to the policy after the timeout without stalling", async () => {
    const pending = chooseEnemyOutcome(base({ enemy: humanEnemy(), inputs: { forfeitedDamage: 99 } }), deps);
    await vi.advanceTimersByTimeAsync(31_000);
    expect(await pending).toEqual({ choice: "refuse", source: "policy" });
  });

  it("a combat deletion while the card is open cancels it into the policy result", async () => {
    const pending = chooseEnemyOutcome(base({ enemy: humanEnemy(), inputs: { forfeitedDamage: 1 } }), deps);
    await vi.advanceTimersByTimeAsync(0);
    cancelPlayerReactionPrompts("combat1");
    expect(await pending).toEqual({ choice: "repent", source: "policy" });
  });

  it("Decline falls to the policy", async () => {
    const pending = chooseEnemyOutcome(base({ enemy: humanEnemy(), inputs: { forfeitedDamage: 99 } }), deps);
    await vi.advanceTimersByTimeAsync(0);
    const card = ChatMessage.calls.find((c) => c.flags?.["pf2e-dungeon-crawl"]?.reactionPrompt);
    const { promptId } = card.flags["pf2e-dungeon-crawl"].reactionPrompt;
    playerReactionRegistry.answer(promptId, null, { id: "u1", isGM: false });
    expect(await pending).toEqual({ choice: "refuse", source: "policy" });
  });
});
