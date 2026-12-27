// #2182: the marked-toggle audit's slug fallback. The compendium checkout's JSON carries no system.slug
// (Foundry derives it), so the tool must sluggify the name at every slug read, like #2700's feat audits.
import { describe, it, expect } from "vitest";
import { readFileSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { buildToggleAudit } from "../tools/audit-toggle-marked-effects.mjs";
import { checkPf2eDataDir } from "../tools/lib/pf2e-data-dir.mjs";
import { readPackDocs } from "../tools/lib/pf2e-pack-docs.mjs";

const rules = (mark) => [
  { key: "TokenMark", slug: mark },
  { key: "RollOption", domain: "strike-damage", option: `${mark}-first`, toggleable: true },
  { key: "DamageDice", selector: "weapon-damage", predicate: [`target:mark:${mark}`, `${mark}-first`, "action:strike"] },
];
const doc = (name, slug) => ({ name, system: { ...(slug === undefined ? {} : { slug }), rules: rules("m") } });

describe("buildToggleAudit slug fallback", () => {
  it("sluggifies the name when system.slug is absent or null, dropping apostrophes", () => {
    const out = buildToggleAudit([doc("Effect: Hunter's Edge"), doc("Effect: Rogue’s Mark", null), doc("Plain Effect")]);
    expect(out.rows.map((r) => r.slug)).toEqual(["effect-hunters-edge", "effect-rogues-mark", "plain-effect"]);
    expect(out.effects.map((e) => e.slug)).toEqual(["effect-hunters-edge", "effect-rogues-mark", "plain-effect"]);
    expect(out.effects.every((e) => e.rules.length === 3)).toBe(true);
  });
  it("keeps a real system.slug", () => {
    const out = buildToggleAudit([doc("Some Name", "custom-slug")]);
    expect(out.rows[0].slug).toBe("custom-slug");
    expect(out.effects.map((e) => e.slug)).toEqual(["custom-slug"]);
  });
  it("counts every effect and skips ones without a mark and a toggle", () => {
    const out = buildToggleAudit([doc("A"), { name: "B", system: { rules: [] } }]);
    expect(out.totalEffects).toBe(2);
    expect(out.rows).toHaveLength(1);
  });
});

const data = checkPf2eDataDir();
describe.skipIf(!data.ok)("real feat-effects pack", () => {
  it("regenerates the five committed rows and effects", async () => {
    const scratch = mkdtempSync(join(tmpdir(), "toggle-audit-test-"));
    let effects;
    try { effects = await readPackDocs(data.packsDir, "feat-effects", { scratchDir: scratch }); } finally { rmSync(scratch, { recursive: true, force: true }); }
    const out = buildToggleAudit(effects);
    const fixture = JSON.parse(readFileSync(new URL("./fixtures/marked-toggle-audit.json", import.meta.url), "utf8"));
    expect(out.rows.map((r) => r.slug)).toEqual(fixture.rows.map((r) => r.slug));
    expect(out.rows.every((r) => r.slug)).toBe(true);
    expect(out.effects).toEqual(fixture.effects);
    expect(out.totalEffects).toBe(fixture.totalEffects);
  }, 120000);
});
