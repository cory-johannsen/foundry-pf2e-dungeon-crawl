// #4214: the two silent reaction-prompt failures (a party actor with no connected owner is skipped; a prompt nobody answers is a silent decline) now tell the GM.
// LIVE shapes: users are User documents (id, name, isGM, active, role), an actor answers testUserPermission(user, "OWNER"), a combatant has `parent` (its Combat), an unlinked
// token's actor shares the base actor's id. Fake names only.
import { describe, it, expect, beforeEach, vi } from "vitest";
import { readFileSync } from "node:fs";
import { isReactionActor, requestPlayerReactionDecision, playerReactionRegistry, answerPlayerReactionPrompt } from "../scripts/dungeon-combat.mjs";
import { bindReactionPromptCard, relayReactionPromptAnswer } from "../scripts/player-reactions.mjs";
import { ownerDiagnosis, noOwnerReason, createNoOwnerWarner, resetReactionPromptWarningsForTests } from "../scripts/reaction-prompt-diagnostics.mjs";

const MODULE_ID = "pf2e-dungeon-crawl";
const user = (id, name, { isGM = false, active = true, role = isGM ? 4 : 1 } = {}) => ({ id, name, isGM, active, role });
const GM = user("gm1", "Gm", { isGM: true });
const ALICE = user("p1", "Alice");

let posted;
let toasts;
function world({ users, members = ["pc-actor"], owners = { "pc-actor": ["p1"] } }) {
  posted = [];
  toasts = [];
  let n = 0;
  globalThis.foundry = { utils: { randomID: () => `rid${++n}`, escapeHTML: (s) => String(s) } };
  globalThis.ChatMessage = {
    getWhisperRecipients: () => [GM],
    create: async (d) => { const card = { id: `m${posted.length}`, ...d, updates: [], update: async (u) => void card.updates.push(u) }; posted.push(card); return card; },
  };
  globalThis.ui = { notifications: { warn: (m) => toasts.push(m) } };
  globalThis.game = {
    user: GM,
    users: Object.assign([...users], { activeGM: { isSelf: true } }),
    modules: { get: () => ({ version: "9.9.9" }) },
    i18n: { format: (k, d) => `${k}|${JSON.stringify(d)}`, localize: (k) => k },
    combats: { contents: [], get: () => null },
    settings: { get: (_m, key) => ({ dungeonRuns: {}, playerReactionTimeoutSeconds: 30 })[key] },
    actors: { party: { members: members.map((id) => ({ id })) } },
  };
  return owners;
}
const mkReactor = (owners, { ai = false, combatId = "c1", actorId = "pc-actor", linked = true } = {}) => ({
  id: "pc", name: "Pc", isDefeated: false, token: { id: "pc-t" }, parent: { id: combatId, scene: { id: "s1" } },
  getFlag: (_m, k) => (k === "agentControlled" ? ai : undefined),
  actor: { id: actorId, name: "Pc", type: "character", synthetic: !linked, testUserPermission: (u, lvl) => lvl === "OWNER" && (owners[actorId] ?? []).includes(u.id) },
});
const whispers = () => posted.filter((m) => !m.flags);

describe("ownerDiagnosis and the reason (#4214)", () => {
  const actor = (ids) => ({ testUserPermission: (u) => ids.includes(u.id) });
  it("splits owners into connected, offline and GM", () => {
    const d = ownerDiagnosis(actor(["p1", "p2", "gm1"]), [ALICE, user("p2", "Bob", { active: false }), GM, user("p3", "Eve")]);
    expect(d).toEqual({ connected: ["Alice"], offline: ["Bob"], gm: ["Gm"] });
  });
  it.each([
    [{ connected: ["A"], offline: [], gm: [] }, "ReactionNoOwnerConnected"],
    [{ connected: [], offline: ["B"], gm: ["G"] }, "ReactionNoOwnerOffline"],
    [{ connected: [], offline: [], gm: ["G"] }, "ReactionNoOwnerGmOnly"],
    [{ connected: [], offline: [], gm: [] }, "ReactionNoOwnerNobody"],
  ])("%j -> %s", (d, key) => expect(noOwnerReason("Pc", d).key).toBe(key));
  it("the warner posts once per combat and actor, only on the active GM", () => {
    const post = vi.fn(async () => {});
    const t = (k, d) => `${k}${JSON.stringify(d)}`;
    const warn = createNoOwnerWarner({ post, t });
    const a = { combatId: "c1", actorId: "x", name: "Pc", actor: actor([]), users: [ALICE] };
    expect([warn(a), warn(a), warn({ ...a, combatId: "c2" }), warn({ ...a, actorId: "y" })]).toEqual([true, false, true, true]);
    expect(post).toHaveBeenCalledTimes(3);
    const second = createNoOwnerWarner({ post, t, isActiveGm: () => false });
    expect(second(a)).toBe(false);
    expect(post).toHaveBeenCalledTimes(3);
  });
});

describe("isReactionActor tells the GM why a party actor is not prompted (#4214)", () => {
  beforeEach(() => resetReactionPromptWarningsForTests());
  const opts = { allowPlayers: true, sourceIsAi: true };
  it("an offline owner: skipped, ONE GM whisper naming the actor and the offline owner, not repeated", async () => {
    const owners = world({ users: [GM, { ...ALICE, active: false }] });
    const r = mkReactor(owners);
    expect(isReactionActor(r, opts)).toBe(false);
    expect(isReactionActor(r, opts)).toBe(false);
    await new Promise((x) => setTimeout(x, 0));
    expect(whispers()).toHaveLength(1);
    expect(whispers()[0].whisper).toEqual(["gm1"]);
    expect(whispers()[0].content).toContain("ReactionNoOwnerOffline");
    expect(whispers()[0].content).toContain("Alice");
  });
  it("only a GM owns it, and an unlinked token's actor (same base id) behaves the same", async () => {
    const owners = world({ users: [GM, ALICE], owners: { "pc-actor": ["gm1"] } });
    expect(isReactionActor(mkReactor(owners, { linked: false }), opts)).toBe(false);
    await new Promise((x) => setTimeout(x, 0));
    expect(whispers()[0].content).toContain("ReactionNoOwnerGmOnly");
  });
  it("a connected owner is prompted: no warning; an AI-controlled actor, a non-AI source or no allowPlayers say nothing", async () => {
    const owners = world({ users: [GM, ALICE] });
    expect(isReactionActor(mkReactor(owners), opts)).toBe(true);
    expect(isReactionActor(mkReactor(owners, { ai: true }), opts)).toBe(true);
    const none = world({ users: [GM, { ...ALICE, active: false }] });
    expect(isReactionActor(mkReactor(none), { allowPlayers: true, sourceIsAi: false })).toBe(false);
    expect(isReactionActor(mkReactor(none), { allowPlayers: false, sourceIsAi: true })).toBe(false);
    await new Promise((x) => setTimeout(x, 0));
    expect(whispers()).toHaveLength(0);
  });
});

describe("a prompt nobody answers is no longer silent (#4214)", () => {
  const gmCards = () => posted.filter((m) => !m.flags?.[MODULE_ID]);
  const rig = () => {
    const owners = world({ users: [GM, ALICE] });
    const pc = mkReactor(owners);
    const id = "reaction:shield-block:pc";
    const def = { id: "shield-block", label: "Shield Block", kind: "damageReduction", priority: 1, policy: () => true };
    const goblin = { id: "gob", name: "Goblin" };
    return { pc, id, combat: { id: "c1", round: 1 }, args: { candidates: [{ id, summary: "x" }, { id: "decline", summary: "d" }], trigger: "damageIncoming", mover: goblin, options: [{ reactor: pc, def, ctx: {} }] } };
  };
  it("a timeout posts a GM whisper with the owners prompted and the wait, and a toast", async () => {
    vi.useFakeTimers();
    try {
      const { pc, combat, args } = rig();
      const p = requestPlayerReactionDecision(combat, pc, [ALICE], args);
      await vi.advanceTimersByTimeAsync(30000);
      await expect(p).resolves.toEqual({ choiceId: null, source: "timeout" });
      await vi.advanceTimersByTimeAsync(0);
      expect(gmCards()).toHaveLength(1);
      expect(gmCards()[0].whisper).toEqual(["gm1"]);
      expect(gmCards()[0].content).toContain("ReactionPromptNoAnswerWarn");
      expect(gmCards()[0].content).toContain("Alice");
      expect(gmCards()[0].content).toContain("9.9.9");
      expect(toasts).toHaveLength(1);
    } finally {
      vi.useRealTimers();
    }
  });
  it("a GM client that is not the active GM posts nothing (added late, after the implementation)", async () => {
    vi.useFakeTimers();
    try {
      const { pc, combat, args } = rig();
      game.users.activeGM = { isSelf: false };
      const p = requestPlayerReactionDecision(combat, pc, [ALICE], args);
      await vi.advanceTimersByTimeAsync(30000);
      await p;
      await vi.advanceTimersByTimeAsync(0);
      expect(gmCards()).toHaveLength(0);
      expect(toasts).toHaveLength(0);
    } finally {
      vi.useRealTimers();
    }
  });
  it("an answered or declined prompt posts no warning", async () => {
    const { pc, combat, args, id } = rig();
    const p = requestPlayerReactionDecision(combat, pc, [ALICE], args);
    await vi.waitFor(() => expect(posted).toHaveLength(1));
    const flag = posted[0].flags[MODULE_ID].reactionPrompt;
    expect(playerReactionRegistry.answer(flag.promptId, id, ALICE)).toBe(true);
    await p;
    expect(gmCards()).toHaveLength(0);
    expect(toasts).toHaveLength(0);
  });
  it("the whole chain: a player who owns the actor clicks Use on THEIR client, the click is relayed, the GM client's registry settles it", async () => {
    const { pc, combat, args, id } = rig();
    const p = requestPlayerReactionDecision(combat, pc, [ALICE], args);
    await vi.waitFor(() => expect(posted).toHaveLength(1));
    const card = posted[0];
    expect(card.whisper).toContain("p1"); // the player is addressed
    let handler;
    const button = { disabled: true, getAttribute: () => id, addEventListener: (_t, f) => { handler = f; } };
    const html = { querySelectorAll: () => [button] };
    const sent = [];
    bindReactionPromptCard({ flags: card.flags }, html, { userId: "p1", isGM: false, relay: async (m) => sent.push(m) });
    expect(button.disabled).toBe(false); // enabled on the owner's client
    await handler({ preventDefault() {} });
    expect(sent).toHaveLength(1);
    expect(relayReactionPromptAnswer({ ...sent[0], userId: "p1" }, "p1", { isGM: true, getUser: (uid) => game.users.find((u) => u.id === uid), answer: answerPlayerReactionPrompt })).toBe(true);
    await expect(p).resolves.toMatchObject({ choiceId: id, source: "player" });
  });
});

describe("wiring and lang (#4214)", () => {
  it("the lang keys exist and the leaf imports nothing", () => {
    const lang = JSON.parse(readFileSync(new URL("../lang/en.json", import.meta.url), "utf8"));
    for (const k of ["ReactionNoOwnerConnected", "ReactionNoOwnerOffline", "ReactionNoOwnerGmOnly", "ReactionNoOwnerNobody", "ReactionPromptNoAnswerWarn", "ReactionPromptNoAnswerToast"]) expect(lang[`PF2EDC.Dungeon.Combat.${k}`], k).toBeTruthy();
    expect(readFileSync(new URL("../scripts/reaction-prompt-diagnostics.mjs", import.meta.url), "utf8")).not.toMatch(/^import /m);
  });
});
