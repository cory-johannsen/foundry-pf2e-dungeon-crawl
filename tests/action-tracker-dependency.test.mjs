import { describe, it, expect, vi } from "vitest";
import { readFileSync } from "node:fs";
import { checkActionTracker, resetTrackerCheck } from "../scripts/action-tracker-log.mjs";

const manifest = JSON.parse(readFileSync(new URL("../module.json", import.meta.url), "utf8"));
const lang = JSON.parse(readFileSync(new URL("../lang/en.json", import.meta.url), "utf8"));

describe("action tracker dependency (#1094)", () => {
  it("module.json requires the tracker with a minimum version and manifest", () => {
    const req = manifest.relationships.requires.find((r) => r.id === "pf2e-auto-action-tracker");
    expect(req).toMatchObject({ type: "module", compatibility: { minimum: "0.19.1" } });
    expect(req.manifest).toMatch(/^https:\/\/.+module\.json$/);
  });
  it("has the warning text", () => expect(lang["PF2EDC.ActionTracker.Inactive"]).toBeTruthy());
  it("warns once when inactive, never when active", () => {
    resetTrackerCheck();
    const notify = vi.fn();
    const off = { modules: { get: () => ({ active: false, version: "0.19.1" }) } };
    expect(checkActionTracker({ game: off, notify })).toEqual({ active: false, version: "0.19.1" });
    checkActionTracker({ game: off, notify });
    expect(notify).toHaveBeenCalledTimes(1);
    resetTrackerCheck();
    const on = { modules: { get: () => ({ active: true, version: "0.19.1" }) } };
    expect(checkActionTracker({ game: on, notify }).active).toBe(true);
    expect(notify).toHaveBeenCalledTimes(1);
  });
  it("handles an absent module", () => {
    resetTrackerCheck();
    const notify = vi.fn();
    expect(checkActionTracker({ game: { modules: { get: () => undefined } }, notify }).active).toBe(false);
    expect(notify).toHaveBeenCalledTimes(1);
  });
});
