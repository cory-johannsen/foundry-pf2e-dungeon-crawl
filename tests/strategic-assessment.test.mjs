import { describe, it, expect } from "vitest";
import {
  listAssessments,
  chooseAssessment,
  recordReveal,
  revealedKeys,
  knownInfoFor,
} from "../scripts/strategic-assessment.mjs";

const target = (over = {}) => ({
  system: {
    attributes: { weaknesses: [], resistances: [], immunities: [] },
    saves: { fortitude: { mod: 5 }, reflex: { mod: 5 }, will: { mod: 5 } },
    ...over,
  },
});
const withAttrs = (attrs, saves) =>
  target({ attributes: { weaknesses: [], resistances: [], immunities: [], ...attrs }, ...(saves ? { saves } : {}) });

describe("listAssessments (#1109)", () => {
  it("picks the highest weakness across entries", () => {
    const t = withAttrs({ weaknesses: [{ type: "fire", value: 5 }, { type: "cold", value: 8 }, { type: "good", value: 3 }] });
    const w = listAssessments({ target: t }).find((a) => a.kind === "weakness");
    expect(w).toMatchObject({ kind: "weakness", key: "cold" });
    expect(w.text).toContain("cold");
    expect(w.text).toContain("8");
  });

  it("breaks weakness and resistance ties by type name", () => {
    const t = withAttrs({
      weaknesses: [{ type: "fire", value: 5 }, { type: "cold", value: 5 }],
      resistances: [{ type: "sonic", value: 10 }, { type: "acid", value: 10 }],
    });
    const list = listAssessments({ target: t });
    expect(list.find((a) => a.kind === "weakness").key).toBe("cold");
    expect(list.find((a) => a.kind === "resistance").key).toBe("acid");
  });

  it("picks the lowest save, ties broken Fortitude, Reflex, Will", () => {
    const t = target({ saves: { fortitude: { mod: 7 }, reflex: { mod: 4 }, will: { mod: 4 } } });
    const s = listAssessments({ target: t }).find((a) => a.kind === "save");
    expect(s.key).toBe("reflex");
    const tie = target();
    expect(listAssessments({ target: tie }).find((a) => a.kind === "save").key).toBe("fortitude");
  });

  it("picks the first immunity by sorted type name", () => {
    const t = withAttrs({ immunities: [{ type: "poison" }, { type: "bleed" }, { type: "mental" }] });
    expect(listAssessments({ target: t }).find((a) => a.kind === "immunity").key).toBe("bleed");
  });

  it("omits categories the target lacks and treats unreadable blocks as empty", () => {
    const t = { system: { attributes: { weaknesses: "garbage", resistances: null }, saves: null } };
    expect(listAssessments({ target: t })).toEqual([]);
    expect(listAssessments({ target: null })).toEqual([]);
    const some = withAttrs({ resistances: [{ type: "fire", value: 5 }] });
    expect(listAssessments({ target: some }).map((a) => a.kind)).toEqual(["resistance", "save"]);
  });

  it("reads a save with a missing mod as unavailable", () => {
    const t = target({ saves: { fortitude: {}, reflex: { mod: 3 }, will: { mod: "x" } } });
    expect(listAssessments({ target: t }).find((a) => a.kind === "save").key).toBe("reflex");
  });
});

describe("chooseAssessment (#1109)", () => {
  const full = withAttrs({
    weaknesses: [{ type: "fire", value: 5 }],
    resistances: [{ type: "cold", value: 5 }],
    immunities: [{ type: "poison" }],
  });

  it("follows the weakness, resistance, save, immunity priority", () => {
    expect(chooseAssessment({ target: full, revealed: [] }).kind).toBe("weakness");
    expect(chooseAssessment({ target: full, revealed: ["weakness:fire"] }).kind).toBe("resistance");
    expect(chooseAssessment({ target: full, revealed: ["weakness:fire", "resistance:cold"] }).kind).toBe("save");
    expect(
      chooseAssessment({ target: full, revealed: ["weakness:fire", "resistance:cold", "save:fortitude"] }).kind,
    ).toBe("immunity");
  });

  it("repeats the top item once everything is revealed", () => {
    const all = ["weakness:fire", "resistance:cold", "save:fortitude", "immunity:poison"];
    expect(chooseAssessment({ target: full, revealed: all }).kind).toBe("weakness");
  });

  it("returns null when there is nothing to learn", () => {
    expect(chooseAssessment({ target: { system: {} }, revealed: [] })).toBeNull();
  });
});

describe("recordReveal (#1109)", () => {
  const a = { kind: "weakness", key: "fire", text: "highest weakness: fire 5" };
  it("is immutable and keyed by investigator then target", () => {
    const base = { seed: "s" };
    const next = recordReveal(base, "A.1", "T.1", a, 100);
    expect(base).toEqual({ seed: "s" });
    expect(next.seed).toBe("s");
    expect(next.assessmentReveals["A.1"]["T.1"]).toEqual([{ kind: "weakness", key: "fire", text: a.text, at: 100 }]);
  });
  it("does not append an identical consecutive entry", () => {
    const one = recordReveal({}, "A.1", "T.1", a, 1);
    const two = recordReveal(one, "A.1", "T.1", a, 2);
    expect(two.assessmentReveals["A.1"]["T.1"]).toHaveLength(1);
    const b = { kind: "save", key: "will", text: "lowest save: Will" };
    const three = recordReveal(two, "A.1", "T.1", b, 3);
    expect(three.assessmentReveals["A.1"]["T.1"]).toHaveLength(2);
  });
  it("revealedKeys and knownInfoFor read it back", () => {
    const s = recordReveal({}, "A.1", "T.1", a, 1);
    expect(revealedKeys(s, "A.1", "T.1")).toEqual(["weakness:fire"]);
    expect(knownInfoFor(s, "A.1", "T.1")).toEqual([a.text]);
    expect(revealedKeys(s, "A.1", "T.2")).toEqual([]);
    expect(knownInfoFor(null, "A.1", "T.1")).toEqual([]);
  });
});
