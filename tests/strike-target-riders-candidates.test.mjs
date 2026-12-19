// #2790: the Strike candidates carry a rider note and `preferred` against a target the rider applies to.
import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { buildStrikeCandidates, buildCandidateList, buildDecisionContext } from "../scripts/agent-candidates.mjs";
import { validateStrikeRiderTable } from "../scripts/strike-target-riders.mjs";

const { entries } = validateStrikeRiderTable(JSON.parse(readFileSync(new URL("../data/strike-target-riders.json", import.meta.url), "utf8")));
const drain = entries[0];
const feast = entries[1];
const opp = (id, extra = {}) => ({ id, name: id.toUpperCase(), distanceSquares: 1, hasLineOfSight: true, ...extra });
const act = (slug) => ({ slug, label: slug[0].toUpperCase() + slug.slice(1), variantCount: 3, reachSquares: 1 });
const bleeding = { persistent: ["bleed"] };

describe("#2790 buildStrikeCandidates riders", () => {
  it("a jaws Strike against a bleeding opponent gets the note and preferred; against others it is untouched", () => {
    const out = buildStrikeCandidates({ readyActions: [act("jaws")], opponents: [opp("a", { conditionFacts: bleeding }), opp("b"), opp("c", { conditionFacts: { persistent: ["fire"] } })], mapIncrement: 0, riders: [drain] });
    const [a, b, c] = out;
    expect(a.preferred).toBe(true);
    expect(a.summary).toBe(`Jaws vs A (variant 0); ${drain.note}`);
    expect(b).not.toHaveProperty("preferred");
    expect(b.summary).toBe("Jaws vs B (variant 0)");
    expect(c).not.toHaveProperty("preferred");
    expect(c.summary).toBe("Jaws vs C (variant 0)");
  });

  it("another limb never matches, a fangs row matches fangs only, and no riders leaves the list byte-for-byte unchanged", () => {
    const opponents = [opp("a", { conditionFacts: bleeding })];
    const plain = buildStrikeCandidates({ readyActions: [act("claw"), act("jaws"), act("fangs")], opponents, mapIncrement: 1 });
    const withD = buildStrikeCandidates({ readyActions: [act("claw"), act("jaws"), act("fangs")], opponents, mapIncrement: 1, riders: [drain] });
    expect(withD[0]).toEqual(plain[0]);
    expect(withD[2]).toEqual(plain[2]);
    expect(withD[1].preferred).toBe(true);
    const withF = buildStrikeCandidates({ readyActions: [act("jaws"), act("fangs")], opponents, mapIncrement: 0, riders: [feast] });
    expect(withF.map((c) => c.preferred === true)).toEqual([false, true]);
    expect(JSON.stringify(plain)).not.toContain("preferred");
  });

  it("keeps a mark annotation and appends the note after it", () => {
    const [c] = buildStrikeCandidates({ readyActions: [act("jaws")], opponents: [opp("a", { conditionFacts: bleeding, markAnnotation: "Hunt Prey" })], mapIncrement: 0, riders: [drain] });
    expect(c.summary).toBe(`Jaws vs A (variant 0) [Hunt Prey]; ${drain.note}`);
  });

  it("rides through buildCandidateList and the decision context (summary only)", () => {
    const list = buildCandidateList({
      opponents: [opp("a", { conditionFacts: bleeding })], readyActions: [act("jaws")], riders: [drain],
      turnState: { actionsRemaining: 3, mapIncrement: 0 },
    });
    const strike = list.find((c) => c.type === "strike");
    expect(strike.preferred).toBe(true);
    const ctx = buildDecisionContext({ self: {}, opponents: [], candidates: list, roundNumber: 1 });
    expect(ctx.candidates.find((c) => c.id === strike.id).summary).toContain(drain.note);
  });
});
