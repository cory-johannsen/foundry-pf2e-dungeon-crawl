import { describe, it, expect } from "vitest";
import { decideReaction, fallbackReaction, reactionCandidateId } from "../scripts/npc-reactions.mjs";

const always = () => true;
const decisionDef = { id: "frenzy", label: "Frenzy", priority: 5, policy: always, decision: true };
const plainDef = { id: "plain", label: "Plain", priority: 1, policy: always };
const dec = { def: decisionDef, ctx: {} };
const plain = { def: plainDef, ctx: {} };
const id = reactionCandidateId("frenzy", "r1");

describe("decision-flagged reactions (#1669)", () => {
  it("a single decision option goes through the model and is chosen on its id", async () => {
    const r = await decideReaction([dec], { reactorId: "r1", requestDecision: async () => ({ candidateId: id }) });
    expect(r.choice).toBe(dec);
    expect(r.source).toBe("model");
  });

  it("offers exactly the option and decline", async () => {
    let seen;
    await decideReaction([dec], {
      reactorId: "r1",
      requestDecision: async ({ candidates }) => { seen = candidates.map((c) => c.id); return { candidateId: "decline" }; },
    });
    expect(seen).toEqual([id, "decline"]);
  });

  it("decline declines", async () => {
    const r = await decideReaction([dec], { reactorId: "r1", requestDecision: async () => ({ candidateId: "decline" }) });
    expect(r.choice).toBeNull();
    expect(r.source).toBe("declined");
  });

  it.each([
    ["timeout", () => new Promise(() => {})],
    ["rejection", async () => { throw new Error("boom"); }],
    ["null answer", async () => null],
    ["unknown id", async () => ({ candidateId: "reaction:nope:r1" })],
  ])("%s declines (fallback)", async (_n, requestDecision) => {
    const r = await decideReaction([dec], { reactorId: "r1", requestDecision, timeoutMs: 10 });
    expect(r.choice).toBeNull();
    expect(r.source).toBe("fallback");
  });

  it("no requestDecision declines", async () => {
    const r = await decideReaction([dec], { reactorId: "r1" });
    expect(r.choice).toBeNull();
    expect(r.source).toBe("fallback");
  });

  it("a single unflagged option is still decided by policy with no service call", async () => {
    let called = false;
    const r = await decideReaction([plain], { reactorId: "r1", requestDecision: async () => { called = true; return null; } });
    expect(r.choice).toBe(plain);
    expect(r.source).toBe("policy");
    expect(called).toBe(false);
  });

  it("with two options, fallback skips the decision def", async () => {
    const r = await decideReaction([dec, plain], { reactorId: "r1" });
    expect(r.choice).toBe(plain);
    expect(fallbackReaction([dec, plain])).toBe(plain);
    expect(fallbackReaction([dec])).toBeNull();
  });
});
