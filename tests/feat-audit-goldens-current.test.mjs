// #2700: the committed feat-audit goldens equal a regeneration from the pinned pf2e data.
// A drift names the row's slug; regenerate with `node tools/audit-archetype-feats.mjs`, never by hand.
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { readFileSync, mkdtempSync, rmSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { checkPf2eDataDir } from "../tools/lib/pf2e-data-dir.mjs";
import { GROUPS, reportFileFor, renderAuditReport, loadAuditEntries, buildGroupFixture } from "../tools/audit-archetype-feats.mjs";

/** First differences between a regenerated fixture and the committed one, each naming a row slug. */
export function diffFixtures(committed, regenerated) {
  const out = [];
  const old = new Map(committed.entries.map((e) => [e.slug, e]));
  const fresh = new Map(regenerated.entries.map((e) => [e.slug, e]));
  for (const [slug, e] of fresh) {
    if (!old.has(slug)) { out.push(`${slug}: row added`); continue; }
    const o = old.get(slug);
    for (const k of new Set([...Object.keys(o), ...Object.keys(e)])) {
      if (JSON.stringify(o[k]) !== JSON.stringify(e[k])) { out.push(`${slug}: field ${k} differs`); break; }
    }
  }
  for (const slug of old.keys()) if (!fresh.has(slug)) out.push(`${slug}: row removed`);
  if (!out.length && JSON.stringify(committed) !== JSON.stringify(regenerated)) out.push("fixture header/counts/order differ");
  return out;
}

const fx = (entries) => ({ source: "s", counts: {}, entries });
describe("diffFixtures names the row slug", () => {
  const base = fx([{ slug: "a", outcome: "parses" }, { slug: "b", outcome: "partial" }]);
  it("an edited row", () => {
    expect(diffFixtures(base, fx([{ slug: "a", outcome: "unsupported" }, { slug: "b", outcome: "partial" }]))).toEqual(["a: field outcome differs"]);
  });
  it("a deleted and an added row", () => {
    expect(diffFixtures(base, fx([{ slug: "a", outcome: "parses" }, { slug: "c", outcome: "partial" }])).sort()).toEqual(["b: row removed", "c: row added"]);
  });
  it("identical is empty", () => { expect(diffFixtures(base, structuredClone(base))).toEqual([]); });
});

const data = checkPf2eDataDir();
describe.skipIf(data.missing)("committed feat-audit goldens match the pinned pf2e data", () => {
  let entries, scratch;
  beforeAll(async () => {
    scratch = mkdtempSync(join(tmpdir(), "goldens-current-"));
    entries = await loadAuditEntries(data.packsDir, scratch);
  }, 120000);
  afterAll(() => { if (scratch) rmSync(scratch, { recursive: true, force: true }); });

  for (const [group, def] of Object.entries(GROUPS)) {
    it(`${group}: fixture and report are current`, () => {
      const text = readFileSync(new URL(`./fixtures/${def.fixture}`, import.meta.url), "utf8");
      const committed = JSON.parse(text);
      const regenerated = buildGroupFixture(entries, group);
      expect(diffFixtures(committed, regenerated)).toEqual([]);
      expect(regenerated).toEqual(committed);
      expect(JSON.stringify(regenerated, null, 1) + "\n").toBe(text); // key order and layout too
      const report = readFileSync(new URL(`../docs/audits/${reportFileFor(group)}`, import.meta.url), "utf8");
      expect(renderAuditReport(regenerated, group)).toBe(report);
    });
  }
});
