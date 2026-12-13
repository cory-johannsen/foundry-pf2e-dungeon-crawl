// #1229: the published Markdown feat audit report.
import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { checkPf2eDataDir, requirePf2eDataDir } from "../tools/lib/pf2e-data-dir.mjs";
import { renderAuditReport, reportFileFor, GROUPS, OUTCOME_RANK } from "../tools/audit-archetype-feats.mjs";

const row = (o) => ({ name: "N", slug: "n", actionType: "action", actions: 1, ...o });
const fixture = (entries, extra = {}) => ({ source: "src line", counts: {}, entries, ...extra });

const synthetic = fixture([
  row({ name: "Plain", slug: "plain", outcome: "parses", shape: "targeted" }),
  row({ name: "Stateful", slug: "stateful", outcome: "parses-with-state", shape: "impulse", requires: "flying" }),
  row({ name: "Mod", slug: "mod", outcome: "parses-with-modification", modification: { kind: "extendRange", feet: 30 } }),
  row({ name: "Pipe | Name", slug: "pipe", outcome: "partial", actionType: "free", actions: null, reason: "a|b\nc", description: "SECRETDESC" }),
  row({ name: "Unk", slug: "unk", outcome: "unsupported", actions: undefined, reason: "no sentence" }),
  row({ name: "Myth", slug: "myth", outcome: "mythicPointExcluded", actions: 2, mythicCost: 2, reason: "r" }),
  row({ name: "Myth2", slug: "myth2", outcome: "mythicPointExcluded", actions: 2, mythicCost: 2, extraSpend: true, reason: "r" }),
]);

// #1922: the fixtures these reports render were generated from the pinned pf2e data.
const data = checkPf2eDataDir();
it.skipIf(data.missing)("the pf2e data directory is the expected version", () => {
  requirePf2eDataDir();
});

describe("renderAuditReport", () => {
  const out = renderAuditReport(synthetic, "kineticist");

  it("has header, source, counts in section order and regenerate command", () => {
    expect(out).toContain("# Feat audit: kineticist");
    expect(out).toContain("src line");
    expect(out).toContain("parses: 1, parses-with-state: 1, parses-with-modification: 1, partial: 1, unsupported: 1, mythicPointExcluded: 2");
    expect(out).toContain("PF2E_DATA_PACKS_DIR=... node tools/audit-archetype-feats.mjs kineticist");
  });
  it("orders sections by OUTCOME_RANK", () => {
    const heads = [...out.matchAll(/^## (\S+) \((\d+)\)$/gm)].map((m) => m[1]);
    expect(heads).toEqual(["parses", "parses-with-state", "parses-with-modification", "partial", "unsupported", "mythicPointExcluded"]);
    const ranks = heads.map((h) => OUTCOME_RANK[h]);
    expect(ranks).toEqual([...ranks].sort((a, b) => a - b));
    expect(out).toContain("## mythicPointExcluded (2)");
  });
  it("renders cost, mythic and detail cells", () => {
    expect(out).toContain("| Feat | Slug | Cost | Mythic Points | Detail |");
    expect(out).toContain("| Plain | plain | 1 |  | shape: targeted |");
    expect(out).toContain("| Stateful | stateful | 1 |  | shape: impulse; requires: flying |");
    expect(out).toContain("| Mod | mod | 1 |  | modification: extendRange |");
    expect(out).toContain("| Unk | unk | ? |  | no sentence |");
    expect(out).toContain("| Myth | myth | 2 | 2 | r |");
    expect(out).toContain("| Myth2 | myth2 | 2 | 2 +extra | r |");
  });
  it("escapes pipes and newlines, keeping five columns", () => {
    const line = out.split("\n").find((l) => l.includes("pipe |"));
    expect(line).toBe("| Pipe \\| Name | pipe | free |  | a\\|b c |");
  });
  it("omits description text", () => {
    expect(out).not.toContain("SECRETDESC");
  });
  it("renders an empty group", () => {
    const e = renderAuditReport(fixture([]), "caster");
    expect(e).toContain("# Feat audit: caster");
    expect(e).toContain("_No rows._");
  });
  it("appends unknown outcomes after known ones", () => {
    const o = renderAuditReport(fixture([row({ outcome: "weird", slug: "w" }), row({ outcome: "spellshape", slug: "s" })]), "caster");
    expect(o.indexOf("## spellshape")).toBeLessThan(o.indexOf("## weird"));
  });
  it("ends with exactly one newline, is deterministic, has no CR", () => {
    expect(out.endsWith("\n")).toBe(true);
    expect(out.endsWith("\n\n")).toBe(false);
    expect(renderAuditReport(synthetic, "kineticist")).toBe(out);
    expect(out).not.toContain("\r");
  });
  it("tolerates missing fields", () => {
    expect(() => renderAuditReport({ entries: [{ outcome: "parses" }] }, "caster")).not.toThrow();
  });
});

describe("reportFileFor", () => {
  it("maps group to .md", () => {
    expect(reportFileFor("archetype-mythic")).toBe("archetype-mythic-feat-audit.md");
    expect(reportFileFor("magus-gunslinger")).toBe("magus-gunslinger-feat-audit.md");
  });
});

describe("committed reports are current", () => {
  for (const group of Object.keys(GROUPS)) {
    it(`${group} report matches its fixture`, () => {
      const fx = JSON.parse(readFileSync(new URL(`./fixtures/${GROUPS[group].fixture}`, import.meta.url), "utf8"));
      const committed = readFileSync(new URL(`../docs/audits/${reportFileFor(group)}`, import.meta.url), "utf8");
      const rendered = renderAuditReport(fx, group);
      if (rendered !== committed) {
        throw new Error(`docs/audits/${reportFileFor(group)} is stale. Regenerate: PF2E_DATA_PACKS_DIR=<path> node tools/audit-archetype-feats.mjs ${group}`);
      }
    });
  }

  it("negative control: a changed fixture row renders differently", () => {
    const fx = JSON.parse(readFileSync(new URL(`./fixtures/${GROUPS.caster.fixture}`, import.meta.url), "utf8"));
    const committed = readFileSync(new URL(`../docs/audits/${reportFileFor("caster")}`, import.meta.url), "utf8");
    const mutated = { ...fx, entries: fx.entries.map((e, i) => (i === 0 ? { ...e, outcome: "spellshape" } : e)) };
    expect(renderAuditReport(mutated, "caster")).not.toBe(committed);
  });
});
