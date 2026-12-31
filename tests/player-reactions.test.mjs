// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import {
  playerReactionOwners,
  canAnswerReactionPrompt,
  createPromptRegistry,
  reactionPromptHtml,
  armReactionCountdown,
  reactionPromptActionFor,
  setScratchPlayerResolver,
  scratchPlayerIdsFor,
} from "../scripts/player-reactions.mjs";
import { escapeReactionHtml } from "../scripts/npc-reactions.mjs";

const user = (id, { active = true, isGM = false } = {}) => ({ id, active, isGM });
const actor = (id, ownerIds) => ({
  id,
  testUserPermission: (u, lvl) => lvl === "OWNER" && ownerIds.includes(u.id),
});
const base = (over = {}) => ({
  users: [user("p1"), user("gm", { isGM: true })],
  aiControlledIds: [],
  isGmLess: false,
  partyIds: ["a1"],
  ...over,
});

describe("playerReactionOwners (#1386)", () => {
  it("returns a connected owner", () => {
    expect(playerReactionOwners(actor("a1", ["p1"]), base()).map((u) => u.id)).toEqual(["p1"]);
  });
  it("offline owner -> []", () => {
    expect(playerReactionOwners(actor("a1", ["p1"]), base({ users: [user("p1", { active: false })] }))).toEqual([]);
  });
  it("GM-only owner -> []", () => {
    expect(playerReactionOwners(actor("a1", ["gm"]), base())).toEqual([]);
  });
  it("AI-controlled party actor -> []", () => {
    expect(playerReactionOwners(actor("a1", ["p1"]), base({ aiControlledIds: ["a1"] }))).toEqual([]);
  });
  it("non-party actor -> []", () => {
    expect(playerReactionOwners(actor("a1", ["p1"]), base({ partyIds: [] }))).toEqual([]);
  });
  it("player-on-player (sourceIsAi false) -> []", () => {
    expect(playerReactionOwners(actor("a1", ["p1"]), base({ sourceIsAi: false }))).toEqual([]);
  });
  it("GM-less run still returns a connected owner", () => {
    expect(playerReactionOwners(actor("a1", ["p1"]), base({ isGmLess: true })).map((u) => u.id)).toEqual(["p1"]);
  });
  it("two connected owners are both returned", () => {
    const users = [user("p1"), user("p2")];
    expect(playerReactionOwners(actor("a1", ["p1", "p2"]), base({ users })).map((u) => u.id)).toEqual(["p1", "p2"]);
  });
});

describe("canAnswerReactionPrompt", () => {
  it("owner and GM yes, others no", () => {
    expect(canAnswerReactionPrompt(user("p1"), ["p1"])).toBe(true);
    expect(canAnswerReactionPrompt(user("gm", { isGM: true }), ["p1"])).toBe(true);
    expect(canAnswerReactionPrompt(user("p2"), ["p1"])).toBe(false);
    expect(canAnswerReactionPrompt(null, ["p1"])).toBe(false);
  });
});

describe("createPromptRegistry", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());
  const mk = () => {
    let n = 0;
    return createPromptRegistry({ randomId: () => `id${++n}` });
  };
  const open = (reg, over = {}) =>
    reg.open({ combatId: "c1", reactorId: "r1", ownerIds: ["p1"], optionIds: ["o1", "o2"], timeoutMs: 30000, ...over });

  it("first authorized answer resolves; second returns false", async () => {
    const reg = mk();
    const { promptId, promise } = open(reg);
    expect(reg.answer(promptId, "o1", user("p1"))).toBe(true);
    await expect(promise).resolves.toEqual({ choiceId: "o1", source: "player", answeredBy: "p1" });
    expect(reg.answer(promptId, "o2", user("p1"))).toBe(false);
    expect(reg.get(promptId)).toBeNull();
  });
  it("null answer is a decline", async () => {
    const reg = mk();
    const { promptId, promise } = open(reg);
    expect(reg.answer(promptId, null, user("gm", { isGM: true }))).toBe(true);
    expect((await promise).source).toBe("declined");
  });
  it("rejects an unknown choice id and keeps the prompt pending", () => {
    const reg = mk();
    const { promptId } = open(reg);
    expect(reg.answer(promptId, "bogus", user("p1"))).toBe(false);
    expect(reg.get(promptId)).not.toBeNull();
  });
  it("rejects an unauthorized user", () => {
    const reg = mk();
    const { promptId } = open(reg);
    expect(reg.answer(promptId, "o1", user("p2"))).toBe(false);
    expect(reg.get(promptId)).not.toBeNull();
  });
  it("timeout resolves a decline; a late answer returns false", async () => {
    const reg = mk();
    const { promptId, promise } = open(reg);
    vi.advanceTimersByTime(30000);
    await expect(promise).resolves.toEqual({ choiceId: null, source: "timeout" });
    expect(reg.answer(promptId, "o1", user("p1"))).toBe(false);
  });
  it("cancel resolves cancelled", async () => {
    const reg = mk();
    const { promptId, promise } = open(reg);
    reg.cancel(promptId, "combat-ended");
    await expect(promise).resolves.toEqual({ choiceId: null, source: "cancelled" });
  });
  it("cancelWhere cancels only matching prompts", async () => {
    const reg = mk();
    const a = open(reg);
    const b = open(reg, { combatId: "c2" });
    reg.cancelWhere((p) => p.combatId === "c1", "x");
    expect((await a.promise).source).toBe("cancelled");
    expect(reg.get(b.promptId)).not.toBeNull();
  });
  it("clears the timer on a normal answer", () => {
    const clearSpy = vi.fn();
    const reg = createPromptRegistry({ clearTimeout: clearSpy, randomId: () => "z" });
    const { promptId } = open(reg);
    reg.answer(promptId, "o1", user("p1"));
    expect(clearSpy).toHaveBeenCalledTimes(1);
  });
});

describe("reactionPromptHtml", () => {
  it("escapes the reactor name and renders N+1 buttons", () => {
    const html = reactionPromptHtml({
      reactorName: "<script>x</script>",
      triggerText: "Goblin moves",
      options: [
        { id: "o1", label: "Reactive Strike", effect: "Strike" },
        { id: "o2", label: "Shield Block", effect: "" },
      ],
      deadline: 31000,
      esc: escapeReactionHtml,
    });
    expect(html).not.toContain("<script>");
    expect(html).toContain("&lt;script&gt;");
    expect(html.match(/data-pf2edc-prompt-choice=/g)).toHaveLength(3);
    expect(html).toContain('data-pf2edc-prompt-choice="decline"');
  });
});

describe("reactionPromptActionFor", () => {
  const msg = (extra = {}) => ({
    flags: { "pf2e-dungeon-crawl": { reactionPrompt: { combatId: "c1", promptId: "p", ownerIds: ["p1"], ...extra } } },
  });
  it("enabled for owner and GM, disabled for others, null without flag, disabled once resolved", () => {
    expect(reactionPromptActionFor(msg(), { userId: "p1", isGM: false })).toEqual({ combatId: "c1", promptId: "p", enabled: true });
    expect(reactionPromptActionFor(msg(), { userId: "gm", isGM: true }).enabled).toBe(true);
    expect(reactionPromptActionFor(msg(), { userId: "p2", isGM: false }).enabled).toBe(false);
    expect(reactionPromptActionFor({ flags: {} }, { userId: "p1" })).toBeNull();
    expect(reactionPromptActionFor(msg({ resolved: true }), { userId: "p1" }).enabled).toBe(false);
  });
});

// #4380: a scratch player character (a flagged zz clone) is promptable through `scratchPlayerIds`; no option keeps today's behaviour.
describe("scratch player reactions (#4380)", () => {
  it("no scratchPlayerIds: a non-party actor still returns [] (as before)", () => {
    expect(playerReactionOwners(actor("a1", ["p1"]), base({ partyIds: [] }))).toEqual([]);
    expect(playerReactionOwners(actor("a1", ["p1"]), base({ partyIds: [], scratchPlayerIds: [] }))).toEqual([]);
  });
  it("scratchPlayerIds names the actor: an active non-GM owner is returned", () => {
    expect(playerReactionOwners(actor("a1", ["p1"]), base({ partyIds: [], scratchPlayerIds: ["a1"] })).map((u) => u.id)).toEqual(["p1"]);
  });
  it("scratchPlayerIds does not bypass the AI-controlled, owner or source checks", () => {
    expect(playerReactionOwners(actor("a1", ["p1"]), base({ partyIds: [], scratchPlayerIds: ["a1"], aiControlledIds: ["a1"] }))).toEqual([]);
    expect(playerReactionOwners(actor("a1", ["p9"]), base({ partyIds: [], scratchPlayerIds: ["a1"] }))).toEqual([]);
    expect(playerReactionOwners(actor("a1", ["p1"]), base({ partyIds: [], scratchPlayerIds: ["a1"], sourceIsAi: false }))).toEqual([]);
  });
  it("scratchPlayerIds naming another actor does not admit this one", () => {
    expect(playerReactionOwners(actor("a1", ["p1"]), base({ partyIds: [], scratchPlayerIds: ["a2"] }))).toEqual([]);
  });
  it("the resolver seam: [] with none, the resolver's ids with one, [] when it throws", () => {
    setScratchPlayerResolver(null);
    expect(scratchPlayerIdsFor({ id: "k" })).toEqual([]);
    setScratchPlayerResolver((r) => [r.id]);
    expect(scratchPlayerIdsFor({ id: "k" })).toEqual(["k"]);
    setScratchPlayerResolver(() => { throw new Error("x"); });
    expect(scratchPlayerIdsFor({ id: "k" })).toEqual([]);
    setScratchPlayerResolver(null);
  });
  it("openFor finds the open prompt by combat and reactor, with its labels, and is null once settled", () => {
    const reg = createPromptRegistry({ setTimeout: () => 0, clearTimeout: () => {}, randomId: () => "p1" });
    const { promptId } = reg.open({ combatId: "c1", reactorId: "r1", ownerIds: ["u1"], optionIds: ["o1"], labels: { o1: "Redirecting Shot" }, timeoutMs: 1000 });
    expect(reg.openFor({ combatId: "c1", reactorId: "r1" })).toMatchObject({ promptId, optionIds: ["o1"], optionLabels: { o1: "Redirecting Shot" } });
    expect(reg.openFor({ combatId: "c1", reactorId: "other" })).toBeNull();
    reg.answer(promptId, null, { id: "gm", isGM: true });
    expect(reg.openFor({ combatId: "c1", reactorId: "r1" })).toBeNull();
  });
});

// #4376: the card's countdown and the timeout come from one deadline.
describe("reaction prompt deadline (#4376)", () => {
  it("open returns the deadline (now + timeoutMs) and arms the timer with deadline - now", () => {
    const delays = [];
    let clock = 1_000_000;
    const reg = createPromptRegistry({ setTimeout: (fn, ms) => { delays.push(ms); return 1; }, clearTimeout: () => {}, randomId: () => "d1", now: () => clock });
    const out = reg.open({ combatId: "c", reactorId: "r", ownerIds: ["p1"], optionIds: ["o1"], timeoutMs: 30000 });
    expect(out.deadline).toBe(1_030_000);
    expect(delays).toEqual([30000]);
    expect(reg.get("d1").deadline).toBe(1_030_000);
  });
  it("the timer delay is deadline minus the clock at arming time, never below zero", () => {
    const delays = [];
    let clock = 5000;
    const reg = createPromptRegistry({ setTimeout: (fn, ms) => { delays.push(ms); return 1; }, clearTimeout: () => {}, randomId: () => "d2", now: () => { const c = clock; clock += 100; return c; } });
    reg.open({ combatId: "c", reactorId: "r", timeoutMs: 1000 });
    expect(delays).toEqual([900]);
    const reg2 = createPromptRegistry({ setTimeout: (fn, ms) => { delays.push(ms); return 1; }, clearTimeout: () => {}, randomId: () => "d3", now: () => { const c = clock; clock += 5000; return c; } });
    reg2.open({ combatId: "c", reactorId: "r", timeoutMs: 1000 });
    expect(delays[1]).toBe(0);
  });
  const html = (over = {}) => reactionPromptHtml({ reactorName: "Hero", triggerText: "t", options: [{ id: "o1", label: "Shield Block" }], deadline: 100000, esc: escapeReactionHtml, labels: { countdown: "Time left", zero: "Time's up: counts as Decline" }, ...over });
  it("the card carries the deadline, the label and the zero text, and no '{seconds}' note", () => {
    const h = html();
    expect(h).toContain('data-pf2edc-deadline="100000"');
    expect(h).toContain("Time left");
    expect(h).toContain("Time&#39;s up: counts as Decline".replace("&#39;", "'"));
    expect(h).not.toContain("{seconds}");
    expect(h).not.toContain("Auto-declines");
  });
  it("a card without a deadline has no countdown", () => {
    expect(html({ deadline: undefined })).not.toContain("data-pf2edc-deadline");
  });
  it("re-rendering late in the wait shows the true remaining time, not the full duration; past the deadline it shows the zero text and disables the buttons", async () => {
    const { tickDeadlines } = await import("../scripts/dialog-deadline.mjs");
    const el = document.createElement("div");
    el.innerHTML = html();
    tickDeadlines(el, 100000 - 12000);
    expect(el.querySelector(".pf2edc-countdown").textContent).toBe("0:12");
    tickDeadlines(el, 100000 + 1);
    expect(el.querySelector(".pf2edc-countdown-line").textContent).toBe("Time's up: counts as Decline");
    expect([...el.querySelectorAll("button")].every((b) => b.disabled)).toBe(true);
  });
  it("a settled card (rewritten to a bare line) has no deadline element, so there is nothing for the ticker", () => {
    const el = document.createElement("div");
    el.innerHTML = "<p><em>Hero declined.</em></p>";
    expect(el.querySelector("[data-pf2edc-deadline]")).toBeNull();
  });
  it("armReactionCountdown: ticks the rendered card at once and starts the ticker next tick, only for an unresolved prompt card", () => {
    const el = document.createElement("div");
    el.innerHTML = html({ deadline: Date.now() + 12000 });
    const start = vi.fn();
    const later = [];
    const msg = (extra = {}) => ({ flags: { "pf2e-dungeon-crawl": { reactionPrompt: { combatId: "c", promptId: "p", ...extra } } } });
    expect(armReactionCountdown(msg(), el, { setTimeout: (fn) => later.push(fn), start })).toBe(true);
    expect(el.querySelector(".pf2edc-countdown").textContent).toMatch(/^0:1[12]$/);
    expect(start).not.toHaveBeenCalled();
    later[0]();
    expect(start).toHaveBeenCalledTimes(1);
    expect(armReactionCountdown(msg({ resolved: true }), el, { setTimeout: (fn) => later.push(fn), start })).toBe(false);
    expect(armReactionCountdown({ flags: {} }, el, { setTimeout: (fn) => later.push(fn), start })).toBe(false);
    expect(later).toHaveLength(1);
  });
  it("the removed note key is gone from lang and scripts; the new keys exist", async () => {
    const { readFileSync, readdirSync } = await import("node:fs");
    const lang = JSON.parse(readFileSync("lang/en.json", "utf8"));
    expect(lang["PF2EDC.Dungeon.Combat.ReactionPromptTimeoutNote"]).toBeUndefined();
    expect(lang["PF2EDC.Countdown.Label"]).toBe("Time left");
    expect(lang["PF2EDC.Countdown.ZeroReaction"]).toBe("Time's up: counts as Decline");
    for (const f of readdirSync("scripts").filter((n) => n.endsWith(".mjs"))) expect(readFileSync(`scripts/${f}`, "utf8"), f).not.toContain("ReactionPromptTimeoutNote");
  });
  it("the two card callers pass the registry's deadline and the countdown labels (source pins)", async () => {
    const { readFileSync } = await import("node:fs");
    for (const f of ["scripts/combat-leaves.mjs", "scripts/combat-leaves-2.mjs"]) {
      const src = readFileSync(f, "utf8");
      expect(src, f).toContain("deadline: prompt.deadline, // #4376");
      expect(src, f).toContain('zero: game.i18n.localize("PF2EDC.Countdown.ZeroReaction")');
      expect(src, f).not.toContain("timeoutSeconds: Math.round(timeoutMs / 1000),");
    }
    const m = readFileSync("scripts/module.mjs", "utf8");
    expect(m).toContain("armReactionCountdown(message, html)");
  });
});
