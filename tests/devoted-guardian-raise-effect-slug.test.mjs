import { readFileSync } from "node:fs";
import { describe, it, expect, vi } from "vitest";
import { onWardItemChange } from "../scripts/devoted-guardian.mjs";
import { checkPf2eDataDir, resolvePf2eDataDir } from "../tools/lib/pf2e-data-dir.mjs";

// #4020: pf2e's "Effect: Raise a Shield" pack item has no system.slug, so the live item's slug (and system.slug, which pf2e fills in)
// is sluggify(name) = "effect-raise-a-shield" -- not "raise-a-shield" (the action's slug). Verified live by the ops-verifier.
const liveEffect = (over = {}) => ({
  type: "effect", name: "Effect: Raise a Shield", slug: "effect-raise-a-shield", system: { slug: "effect-raise-a-shield" },
  ...over,
});
const deps = (over = {}) => ({ isGm: () => true, defer: (fn) => fn(), recheck: vi.fn(async () => {}), scenesWithWards: () => [{ id: "s1" }], ...over });

describe("onWardItemChange recognises the live Raise a Shield effect (#4020)", () => {
  it("the live shape (slug and system.slug effect-raise-a-shield) rechecks on update and on delete", async () => {
    const d = deps();
    await onWardItemChange(liveEffect(), { changes: {} }, d);
    await onWardItemChange(liveEffect(), { deleted: true }, d);
    expect(d.recheck).toHaveBeenCalledTimes(2);
  });
  it("a shape with only system.slug (a plain data object) is recognised too", async () => {
    const d = deps();
    await onWardItemChange({ type: "effect", system: { slug: "effect-raise-a-shield" } }, {}, d);
    expect(d.recheck).toHaveBeenCalledTimes(1);
  });
  it("the old slug raise-a-shield still counts", async () => {
    const d = deps();
    await onWardItemChange({ type: "effect", slug: "raise-a-shield" }, { deleted: true }, d);
    expect(d.recheck).toHaveBeenCalledTimes(1);
  });
  it("an unrelated effect, or a non-effect with the slug, does not", async () => {
    const d = deps();
    await onWardItemChange(liveEffect({ slug: "effect-rage", system: { slug: "effect-rage" } }), {}, d);
    await onWardItemChange({ type: "action", slug: "effect-raise-a-shield" }, {}, d);
    expect(d.recheck).not.toHaveBeenCalled();
  });
});

const pack = checkPf2eDataDir();
describe.skipIf(!pack.ok)("the real pack effect (#4020)", () => {
  it("has no system.slug, so its live slug is the sluggified name, and is recognised", async () => {
    const json = JSON.parse(readFileSync(`${resolvePf2eDataDir().packsDir}/equipment-effects/effect-raise-a-shield.json`, "utf8"));
    expect(json.system.slug ?? null).toBeNull();
    const slug = json.name.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim().replace(/\s+/g, "-");
    expect(slug).toBe("effect-raise-a-shield");
    const d = deps();
    await onWardItemChange({ type: "effect", name: json.name, slug, system: { slug } }, {}, d);
    expect(d.recheck).toHaveBeenCalledTimes(1);
  });
});
