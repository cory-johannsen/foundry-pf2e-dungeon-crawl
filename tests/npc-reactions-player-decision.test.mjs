import { describe, it, expect } from "vitest";
import { decideReaction, reactionCandidateId } from "../scripts/npc-reactions.mjs";

const opt = (id, priority = 1, policy = () => false) => ({ def: { id, label: id, priority, policy }, ctx: {} });
const A = opt("shield-block", 2);
const B = opt("reactive-strike", 1);
const idA = reactionCandidateId("shield-block", "r1");
const idB = reactionCandidateId("reactive-strike", "r1");

describe("decideReaction with requestPlayerDecision (#1386)", () => {
  it("one option + Use returns it with source player (policy ignored)", async () => {
    const r = await decideReaction([A], { reactorId: "r1", requestPlayerDecision: async () => ({ choiceId: idA, source: "player" }) });
    expect(r).toEqual({ choice: A, source: "player", rationale: null });
  });
  it("one option + decline returns null choice", async () => {
    const r = await decideReaction([A], { reactorId: "r1", requestPlayerDecision: async () => ({ choiceId: null, source: "declined" }) });
    expect(r.choice).toBeNull();
    expect(r.source).toBe("declined");
  });
  it("decline id string also declines", async () => {
    const r = await decideReaction([A], { reactorId: "r1", requestPlayerDecision: async () => ({ choiceId: "decline", source: "player" }) });
    expect(r.choice).toBeNull();
  });
  it("several options + a specific id returns that option and gets candidates incl. decline", async () => {
    let seen;
    const r = await decideReaction([A, B], {
      reactorId: "r1",
      requestPlayerDecision: async ({ candidates }) => {
        seen = candidates;
        return { choiceId: idB, source: "player" };
      },
    });
    expect(r.choice).toBe(B);
    expect(seen.map((c) => c.id)).toEqual([idA, idB, "decline"]);
  });
  it("timeout source -> null choice, source timeout", async () => {
    const r = await decideReaction([A, B], { reactorId: "r1", requestPlayerDecision: async () => ({ choiceId: null, source: "timeout" }) });
    expect(r).toEqual({ choice: null, source: "timeout", rationale: null });
  });
  it("rejected request -> null choice, never a fallback even when policy says yes", async () => {
    const yes = opt("x", 9, () => true);
    const r = await decideReaction([yes, B], { reactorId: "r1", requestPlayerDecision: async () => { throw new Error("boom"); } });
    expect(r.choice).toBeNull();
  });
  it("unknown id -> null choice", async () => {
    const r = await decideReaction([A, B], { reactorId: "r1", requestPlayerDecision: async () => ({ choiceId: "nope", source: "player" }) });
    expect(r.choice).toBeNull();
  });
  it("no options -> no request, no choice", async () => {
    let called = false;
    const r = await decideReaction([], { reactorId: "r1", requestPlayerDecision: async () => { called = true; } });
    expect(r.choice).toBeNull();
    expect(called).toBe(false);
  });
  it("absent requestPlayerDecision keeps the single-option policy and multi-option fallback", async () => {
    const yes = opt("y", 5, () => true);
    expect((await decideReaction([yes], { reactorId: "r1" })).choice).toBe(yes);
    expect((await decideReaction([A], { reactorId: "r1" })).choice).toBeNull();
    expect((await decideReaction([yes, B], { reactorId: "r1" })).source).toBe("fallback");
  });
});
