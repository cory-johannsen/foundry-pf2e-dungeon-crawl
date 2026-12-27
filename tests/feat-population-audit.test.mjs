import { readFileSync } from "node:fs";
import { describe, it, expect } from "vitest";
import { runAudit, classifyEntry, inPopulation, hasImpulseState, hasMechanicalOutcome, GROUPS } from "../tools/audit-archetype-feats.mjs";
import { GUNSLINGER_FEATS } from "../scripts/firearm-state.mjs";

const load = (name) => JSON.parse(readFileSync(new URL(`./fixtures/${name}`, import.meta.url), "utf8"));
const FIXTURES = {
  kineticist: load("kineticist-feat-audit.json"),
  caster: load("caster-feat-audit.json"),
  "ancestry-skill": load("ancestry-skill-feat-audit.json"),
  "magus-gunslinger": load("magus-gunslinger-feat-audit.json"), // #997
};

const base = { type: "feat", slug: "x", name: "X", actionType: "action", actions: 1, traits: [], frequency: null, selfEffect: null };
const STRIKE = "<p>Make a melee Strike. If you hit and deal damage, the target is Frightened 1, or Frightened 2 on a critical hit.</p>";

describe("generalized feat-population audit (#999)", () => {
  it.each(Object.keys(FIXTURES))("%s: every fixture row re-derives from its own text, in deterministic order", (group) => {
    const f = FIXTURES[group];
    const rows = runAudit(f.entries, group);
    expect(rows.map((r) => [r.slug, r.outcome, r.reason])).toEqual(f.entries.map((r) => [r.slug, r.outcome, r.reason]));
    expect(runAudit([...f.entries].reverse(), group).map((r) => r.slug)).toEqual(rows.map((r) => r.slug));
    const counts = {};
    for (const e of f.entries) counts[e.outcome] = (counts[e.outcome] ?? 0) + 1;
    expect(counts).toEqual(f.counts);
  });

  it("partitions by group trait without overlap", () => {
    const e = (traits) => ({ ...base, traits });
    expect(inPopulation(e(["kineticist", "impulse"]), "kineticist")).toBe(true);
    expect(inPopulation(e(["kineticist"]), "caster")).toBe(false);
    expect(inPopulation(e(["wizard", "spellshape"]), "caster")).toBe(true);
    expect(inPopulation(e(["ancestry", "elf"]), "ancestry-skill")).toBe(true);
    expect(inPopulation(e(["skill"]), "ancestry-skill")).toBe(true);
    expect(inPopulation(e(["ancestry", "fighter"]), "ancestry-skill")).toBe(false);
    expect(inPopulation(e(["archetype", "skill"]), "ancestry-skill")).toBe(false);
    expect(Object.keys(GROUPS)).toEqual(["magus-gunslinger", "archetype-mythic", "kineticist", "caster", "ancestry-skill"]);
  });

  it("classifies a no-roll, no-effect disclosure feat as noMechanicalOutcome, not partial/unsupported (Review Focus)", () => {
    const entry = { ...base, traits: ["skill"], description: "<p>You learn the resistances, immunities, or weaknesses of the creature without needing to successfully Recall Knowledge.</p>" };
    expect(hasMechanicalOutcome(entry.description)).toBe(false);
    expect(classifyEntry(entry, "ancestry-skill").outcome).toBe("noMechanicalOutcome");
    // Real compendium case from the fixture
    expect(FIXTURES["ancestry-skill"].entries.find((r) => r.slug === "kip-up")?.outcome).toBe("noMechanicalOutcome");
  });

  it("excludes a spellshape feat unconditionally, even when its text would otherwise parse (Review Focus)", () => {
    const entry = { ...base, traits: ["wizard"], description: STRIKE };
    expect(classifyEntry(entry, "caster").outcome).toBe("parses");
    expect(classifyEntry({ ...entry, traits: ["wizard", "spellshape"] }, "caster").outcome).toBe("spellshape");
    // #1120: a spellshape row is re-evaluated -- it stays excluded unless its text is a closed modification kind.
    expect(FIXTURES.caster.entries.filter((r) => r.traits.includes("spellshape")).every((r) => ["spellshape", "parses-with-modification"].includes(r.outcome))).toBe(true);
  });

  it("excludes an impulse naming the aura, a junction or the gate anywhere in its body (Review Focus)", () => {
    for (const phrase of ["your kinetic aura", "a kinetic aura", "a junction", "your gate"]) {
      const entry = { ...base, traits: ["kineticist"], description: `<p>${STRIKE.slice(3, -4)} The effect uses ${phrase}.</p>` };
      expect(hasImpulseState(entry.description)).toBe(true);
      expect(classifyEntry(entry, "kineticist").outcome).toBe("impulse-state");
    }
    expect(classifyEntry({ ...base, traits: ["kineticist"], description: STRIKE }, "kineticist").outcome).toBe("parses");
    // #1120: ... unless every bit of that state is one of the closed predicates (then parses-with-state).
    expect(FIXTURES.kineticist.entries.filter((r) => hasImpulseState(r.description)).every((r) => ["impulse-state", "parses-with-state", "override"].includes(r.outcome))).toBe(true);
  });

  it("is real, honest data: no group has a row that parses today", () => {
    for (const [group, f] of Object.entries(FIXTURES)) {
      expect(f.entries.length, group).toBeGreaterThan(0);
      expect(f.counts.parses ?? 0, group).toBe(0);
    }
  });

  it("marks the reviewed Magus feats (MAGUS_FEATS, #1389) and Gunslinger feats (GUNSLINGER_FEATS, #1390) as modeled and nothing else in the group", () => {
    const rows = FIXTURES["magus-gunslinger"].entries;
    const modeled = rows.filter((r) => r.outcome === "override").map((r) => r.slug).sort();
    const reviewed = ["cascading-ray", "devastating-spellstrike", "dispelling-spellstrike", "distracting-spellstrike", "double-spellstrike", "lunging-spellstrike", "maguss-analysis", "overwhelming-spellstrike", "maelstrom-flow", "meteoric-spellstrike", "rapid-recharge", "shattering-spellstrike", "spell-swipe", "split-spellstrike", "whirlwind-spell", ...GUNSLINGER_FEATS.keys(), "break-them-down", "finish-the-job", "stab-and-blast", "triggerbrand-salvo", "two-weapon-fusillade" /* #3163: the Strike-sequence overrides */, "running-recharge", "recharging-flurry", "spell-crash", "unsheathing-the-sword-light" /* #3165 */];
    expect(modeled).toEqual(reviewed.filter((slug) => rows.some((r) => r.slug === slug)).sort());
    expect(modeled.length).toBeGreaterThanOrEqual(8);
    expect(rows.find((r) => r.slug === "spell-swipe")).toMatchObject({ outcome: "override", shape: "spellstrike:spellSwipe", reason: null });
    // #1873: Double Spellstrike is modeled.
    expect(rows.find((r) => r.slug === "double-spellstrike")).toMatchObject({ outcome: "override", shape: "spellstrike:doubleSpellstrike", reason: null });
    // #1874: Magus's Analysis is modeled (a Recall Knowledge check, then a recharge).
    expect(rows.find((r) => r.slug === "maguss-analysis")).toMatchObject({ outcome: "override", shape: "spellstrike:magusAnalysis", reason: null });
    // #2246: Split Spellstrike is modeled; #2241: so is Whirlwind Spell.
    expect(rows.find((r) => r.slug === "split-spellstrike")).toMatchObject({ outcome: "override", shape: "spellstrike:split", reason: null });
  });

  it("marks each reviewed Gunslinger feat as an override with its own shape (#1390)", () => {
    const rows = FIXTURES["magus-gunslinger"].entries;
    for (const [slug, entry] of GUNSLINGER_FEATS) {
      expect(rows.find((r) => r.slug === slug), slug).toMatchObject({ outcome: "override", shape: `gunslinger:${entry.kind}`, reason: null });
    }
  });

  it("Trick Shot is modelled since #2251 (Explosive Barrel only; it was left out of #1876's misfire group)", () => {
    const trick = FIXTURES["magus-gunslinger"].entries.find((r) => r.slug === "trick-shot");
    expect(trick).toBeTruthy();
    expect(trick).toMatchObject({ outcome: "override", shape: "gunslinger:trickShot" });
  });

  it("a Gunslinger feat whose text drifted from its pinned verifiedText falls back to the ordinary classification (#1390)", () => {
    const real = FIXTURES["magus-gunslinger"].entries.find((r) => r.slug === "phalanx-breaker");
    expect(classifyEntry(real, "magus-gunslinger").outcome).toBe("override");
    const drifted = { ...real, description: real.description.replace("half your level", "one third your level") };
    expect(classifyEntry(drifted, "magus-gunslinger").outcome).not.toBe("override");
  });

  it("a Magus feat whose text drifted from its pinned verifiedText falls back to the ordinary classification (#1389)", () => {
    const real = FIXTURES["magus-gunslinger"].entries.find((r) => r.slug === "spell-swipe");
    expect(classifyEntry(real, "magus-gunslinger").outcome).toBe("override");
    const drifted = { ...real, description: real.description.replace("adjacent to each other", "near each other") };
    expect(classifyEntry(drifted, "magus-gunslinger").outcome).not.toBe("override");
  });
});
