// #3147: the choice-effect audit fixture is the status list for every pf2e 8.7.2 effect carrying a
// ChoiceSet or GrantItem. A new effect without a status fails here, naming it. Regenerate the
// fixture with `node tools/audit-choice-effects.mjs`, never by hand.
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { readFileSync, mkdtempSync, rmSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { checkPf2eDataDir } from "../tools/lib/pf2e-data-dir.mjs";
import { STATUSES, unlistedEffects } from "../tools/lib/choice-effect-classify.mjs";
import { loadChoiceEffectAudit, renderAudit, allowedSlugs } from "../tools/audit-choice-effects.mjs";
import { CHOICE_EFFECT_ALLOWLIST } from "../scripts/feat-effect-choices.mjs";

const text = readFileSync(new URL("./fixtures/choice-effects-audit.json", import.meta.url), "utf8");
const committed = JSON.parse(text);

describe("committed choice-effect audit (no pf2e data needed)", () => {
  it("every row has a known status and a reason", () => {
    expect(committed.rows.length).toBeGreaterThan(600);
    for (const r of committed.rows) {
      expect(STATUSES, r.name).toContain(r.status);
      expect(typeof r.reason, r.name).toBe("string");
    }
  });
  it("the `allowed` rows are exactly the CHOICE_EFFECT_ALLOWLIST slugs plus unfazed-assessment", () => {
    const want = [...Object.keys(CHOICE_EFFECT_ALLOWLIST), "unfazed-assessment"].sort();
    const got = committed.rows.filter((r) => r.status === "allowed").flatMap((r) => r.feats.map((f) => f.slug).filter((s) => want.includes(s))).sort();
    expect(got).toEqual(want);
    // one row per effect: Twinned Defense (Fighter) and (Swashbuckler) share one effect (#3209), and Dueling Parry and Twin Parry share
    // the equipment effect "Effect: Parry" (#3210), so two slugs, one row each pair
    expect(committed.rows.filter((r) => r.status === "allowed")).toHaveLength(want.length - 2);
  });
  it("allowedSlugs is the allowlist plus the targeted unfazed-assessment", () => {
    expect([...allowedSlugs()].sort()).toEqual([...Object.keys(CHOICE_EFFECT_ALLOWLIST), "unfazed-assessment"].sort());
  });
  it("unlistedEffects names an effect the fixture has no row for", () => {
    const extra = [{ pack: "feat-effects", doc: { name: "Effect: Doctored", system: { rules: [{ key: "ChoiceSet", choices: [] }] } } }];
    expect(unlistedEffects(committed, extra)).toEqual(["feat-effects: Effect: Doctored"]);
    expect(unlistedEffects(committed, [{ pack: "feat-effects", doc: { name: "Effect: Plain", system: { rules: [{ key: "FlatModifier" }] } } }])).toEqual([]);
  });
});

const data = checkPf2eDataDir();
const needsData = process.env.CI ? false : data.missing; // skipped locally without the pack, a failure under CI
describe.skipIf(needsData)("against the pinned pf2e data", () => {
  let fresh, effects, scratch;
  beforeAll(async () => {
    scratch = mkdtempSync(join(tmpdir(), "choice-audit-"));
    ({ audit: fresh, effects } = await loadChoiceEffectAudit(data.packsDir, scratch));
  }, 180000);
  afterAll(() => { if (scratch) rmSync(scratch, { recursive: true, force: true }); });

  it("every current effect has a status in the fixture", () => {
    expect(unlistedEffects(committed, effects)).toEqual([]);
  });
  it("an added effect fails the ratchet naming it", () => {
    const doctored = [...effects, { pack: "feat-effects", doc: { name: "Effect: Doctored", system: { rules: [{ key: "GrantItem", uuid: "x" }] } } }];
    expect(unlistedEffects(committed, doctored)).toEqual(["feat-effects: Effect: Doctored"]);
  });
  it("the fixture equals a regeneration (counts, row order, layout)", () => {
    expect(fresh).toEqual(committed);
    expect(renderAudit(fresh)).toBe(text);
  });
  it("the measured counts: 645 effects across feat/spell/equipment/other packs", () => {
    expect(fresh.counts.total).toBe(645);
  });
});
