import { readFileSync } from "node:fs";
import { describe, it, expect } from "vitest";
import { CHOICE_EFFECT_ALLOWLIST } from "../scripts/feat-effect-choices.mjs";

// #3205-#3209: the reviewed record of the five stances from the #3147 audit. It and CHOICE_EFFECT_ALLOWLIST must agree: a stance
// admitted without a reviewed row, or a row marked allow/off that contradicts the list, fails here. Mantle (#3205) waits on
// the numeric self:size predicate (plan Task 2), so its row is `pending-task-2` and nothing else is accepted for it yet.
const record = JSON.parse(readFileSync(new URL("./fixtures/stance-choice-review.json", import.meta.url), "utf8"));
const rows = record.rows;
const ROUTES = ["allow", "off", "pending-task-2"];

describe("stance choice review record", () => {
  it("has exactly the five reviewed tickets, each with a route, allowed values and a reason", () => {
    expect(rows.map((r) => r.issue).sort()).toEqual([3205, 3206, 3207, 3208, 3209]);
    for (const r of rows) {
      expect(ROUTES, String(r.issue)).toContain(r.route);
      expect(Array.isArray(r.featSlugs), String(r.issue)).toBe(true);
      expect(typeof r.reason, String(r.issue)).toBe("string");
      expect(r.reason.length, String(r.issue)).toBeGreaterThan(20);
    }
  });
  it("every allow-list entry for a stance has an `allow` row, and every `allow` row has an entry (feat slugs agree)", () => {
    const allowRows = rows.filter((r) => r.route === "allow");
    const rowSlugs = allowRows.flatMap((r) => r.featSlugs).sort();
    const recorded = rows.flatMap((r) => r.featSlugs);
    const listed = Object.keys(CHOICE_EFFECT_ALLOWLIST).filter((s) => recorded.includes(s)).sort();
    expect(listed).toEqual(rowSlugs);
    for (const r of allowRows) for (const s of r.featSlugs) expect(CHOICE_EFFECT_ALLOWLIST[s], s).toBeTruthy();
  });
  it("the allow-list's allowedChoices equals the row's allowed values (null = none, all legal options)", () => {
    for (const r of rows.filter((x) => x.route === "allow")) {
      for (const s of r.featSlugs) expect(CHOICE_EFFECT_ALLOWLIST[s].allowedChoices ?? null, s).toEqual(r.allowedValues);
    }
  });
  it("Fane's Fourberie (#3206) is off, with its reason, and has no allow-list entry", () => {
    const row = rows.find((r) => r.issue === 3206);
    expect(row.route).toBe("off");
    expect(row.featSlugs).toEqual(["fanes-fourberie"]);
    expect(row.reason).toContain("matters only for a creature holding playing cards");
    expect(CHOICE_EFFECT_ALLOWLIST["fanes-fourberie"]).toBeUndefined();
  });
  it("Assume Earth's Mantle (#3205) accepts only `pending-task-2` until Task 2, and is not allow-listed", () => {
    const row = rows.find((r) => r.issue === 3205);
    expect(row.route).toBe("pending-task-2");
    expect(row.featSlugs).toEqual(["assume-earths-mantle"]);
    expect(CHOICE_EFFECT_ALLOWLIST["assume-earths-mantle"]).toBeUndefined();
  });
});
