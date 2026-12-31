// @vitest-environment jsdom
import { describe, it, expect, vi } from "vitest";
import { bindReactionPromptCard, reactionPromptHtml } from "../scripts/player-reactions.mjs";

const msg = (extra = {}) => ({
  flags: { "pf2e-dungeon-crawl": { reactionPrompt: { combatId: "c1", promptId: "pr1", ownerIds: ["p1"], ...extra } } },
});
const render = () => {
  const el = document.createElement("div");
  el.innerHTML = reactionPromptHtml({ reactorName: "Hero", triggerText: "t", options: [{ id: "o1", label: "Shield Block" }], deadline: Date.now() + 30000, esc: (s) => String(s) });
  return el;
};

describe("bindReactionPromptCard (#1386)", () => {
  it("a player click relays once, disables every button, and a second click is a no-op", async () => {
    const relay = vi.fn(async () => {});
    const el = render();
    bindReactionPromptCard(msg(), el, { userId: "p1", isGM: false, relay });
    const [use, decline] = el.querySelectorAll("button");
    use.click();
    await vi.waitFor(() => expect(relay).toHaveBeenCalledTimes(1));
    expect(relay).toHaveBeenCalledWith({ promptId: "pr1", choiceId: "o1" });
    expect(use.disabled && decline.disabled).toBe(true);
    decline.click();
    use.click();
    expect(relay).toHaveBeenCalledTimes(1);
  });
  it("Decline relays a null choice", async () => {
    const relay = vi.fn(async () => {});
    const el = render();
    bindReactionPromptCard(msg(), el, { userId: "p1", relay });
    el.querySelector('[data-pf2edc-prompt-choice="decline"]').click();
    await vi.waitFor(() => expect(relay).toHaveBeenCalledWith({ promptId: "pr1", choiceId: null }));
  });
  it("a GM answers locally and does not relay when the local registry took it", async () => {
    const relay = vi.fn();
    const answerLocal = vi.fn(async () => true);
    const el = render();
    bindReactionPromptCard(msg(), el, { userId: "gm", isGM: true, answerLocal, relay });
    el.querySelector("button").click();
    await vi.waitFor(() => expect(answerLocal).toHaveBeenCalledWith("pr1", "o1"));
    expect(relay).not.toHaveBeenCalled();
  });
  it("a GM whose local registry lacks the prompt relays it to the GM that holds it", async () => {
    const relay = vi.fn(async () => {});
    const el = render();
    bindReactionPromptCard(msg(), el, { userId: "gm", isGM: true, answerLocal: async () => false, relay });
    el.querySelector("button").click();
    await vi.waitFor(() => expect(relay).toHaveBeenCalledTimes(1));
  });
  it("buttons are disabled for a non-owner and for a resolved card", () => {
    const a = render();
    bindReactionPromptCard(msg(), a, { userId: "p2", relay: vi.fn() });
    expect([...a.querySelectorAll("button")].every((b) => b.disabled)).toBe(true);
    const b = render();
    bindReactionPromptCard(msg({ resolved: true }), b, { userId: "p1", relay: vi.fn() });
    expect([...b.querySelectorAll("button")].every((x) => x.disabled)).toBe(true);
  });
  it("a relay failure re-enables the buttons", async () => {
    const el = render();
    bindReactionPromptCard(msg(), el, { userId: "p1", relay: async () => { throw new Error("x"); }, log: { error() {} } });
    el.querySelector("button").click();
    await vi.waitFor(() => expect(el.querySelector("button").disabled).toBe(false));
  });
});
