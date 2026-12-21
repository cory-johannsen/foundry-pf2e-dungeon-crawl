// #3506 / #1893: Nanite Surge's pack item carries its OWN toggleable FlatModifier (slug "nanite-surge", off by default).
// The module's pre-roll boost used the same slug, and pf2e's StatisticModifier.push keeps the existing modifier when the
// new one is not strictly larger, so the roll showed "Nanite Surge +2 status" DISABLED (live 0.134.467).
import { describe, it, expect, vi } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { requirePf2eDataDir } from "../tools/lib/pf2e-data-dir.mjs";
import { installCheckRollWrapper, CHECK_ROLL_MODIFIERS } from "../scripts/check-roll-intercept.mjs";

const { packsDir } = requirePf2eDataDir();
const ANDROID = JSON.parse(readFileSync(join(packsDir, "pathfinder-bestiary-3/android-infiltrator.json"), "utf8"));
const SURGE = ANDROID.items.find((i) => i.name === "Nanite Surge");

/** Modifier as pf2e builds it: slug from the label, enabled = predicate passes against the roll options. */
class Modifier {
  constructor(d) {
    Object.assign(this, { type: "untyped", ...d });
    this.slug = d.slug ?? String(d.label).toLowerCase().replace(/\s+/g, "-");
    this.enabled = d.enabled ?? !(d.predicate?.length);
    this.ignored = !this.enabled;
  }
}

/** The part of pf2e 8.7.2's StatisticModifier the boost touches: `modifiers` (copy), `push` (same slug is replaced only by a strictly larger |modifier|), `delete`, and a total of the enabled ones. */
class FakeCheck {
  constructor(mods) { this._modifiers = mods; }
  get modifiers() { return [...this._modifiers]; }
  push(m) {
    const i = this._modifiers.findIndex((x) => x.slug === m.slug);
    if (i < 0) this._modifiers.push(m);
    else if (Math.abs(m.modifier) > Math.abs(this._modifiers[i].modifier)) this._modifiers[i] = m;
  }
  delete(m) { const i = this._modifiers.indexOf(m); if (i >= 0) this._modifiers.splice(i, 1); }
  get total() { return this._modifiers.filter((x) => x.enabled).reduce((a, x) => a + x.modifier, 0); }
}

const itemModifier = () => {
  const rule = SURGE.system.rules.find((r) => r.key === "FlatModifier");
  // the item's rule element yields a modifier labelled with the item's name, disabled until the toggle's roll option is on
  return new Modifier({ label: SURGE.name, modifier: rule.value, type: rule.type, predicate: rule.predicate });
};

async function roll(check, descriptor) {
  const cls = { roll: vi.fn(async () => ({ total: check.total })) };
  installCheckRollWrapper({ checkClass: cls, intercept: async () => ({ [CHECK_ROLL_MODIFIERS]: [descriptor] }), modifierClass: Modifier });
  await cls.roll(check, { type: "skill-check", dc: { value: 20 }, options: ["action:demoralize"] });
  return check;
}

const surge = { slug: "nanite-surge", label: "Nanite Surge", modifier: 2, type: "status" };

describe("a pre-roll boost whose slug collides with the reactor's own disabled item modifier (#3506)", () => {
  it("the real pack item's own modifier is disabled and shares the boost's slug (the live cause)", () => {
    const m = itemModifier();
    expect(m.enabled).toBe(false);
    expect(m.slug).toBe(surge.slug);
  });

  it("Nanite Surge: the roll gets an ENABLED +2 status (Demoralize-like check, Intimidation -1 base)", async () => {
    const own = itemModifier();
    const base = new Modifier({ label: "Intimidation", slug: "intimidation", modifier: -1, type: "untyped", enabled: true });
    const check = await roll(new FakeCheck([base, own]), surge);
    const used = check.modifiers.filter((x) => x.slug === "nanite-surge");
    expect(used).toHaveLength(1);
    expect(used[0].enabled).toBe(true);
    expect(check.total).toBe(1); // -1 + 2
  });

  it("same for Athletics +6 (Trip-like): total 8", async () => {
    const base = new Modifier({ label: "Athletics", slug: "athletics", modifier: 6, type: "untyped", enabled: true });
    expect((await roll(new FakeCheck([base, itemModifier()]), surge)).total).toBe(8);
  });

  it("control: no colliding modifier (Quick Lesson) still pushes and counts once", async () => {
    const base = new Modifier({ label: "Athletics", slug: "athletics", modifier: 6, type: "untyped", enabled: true });
    const ql = { slug: "quick-lesson", label: "Quick Lesson", modifier: 2, type: "circumstance" };
    expect((await roll(new FakeCheck([base]), ql)).total).toBe(8);
  });

  it("an ENABLED modifier with the same slug is not removed (the toggle on: no double count)", async () => {
    const on = itemModifier();
    on.enabled = true;
    const base = new Modifier({ label: "Athletics", slug: "athletics", modifier: 6, type: "untyped", enabled: true });
    const check = await roll(new FakeCheck([base, on]), surge);
    expect(check.modifiers.filter((x) => x.slug === "nanite-surge")).toHaveLength(1);
    expect(check.total).toBe(8);
  });
});
