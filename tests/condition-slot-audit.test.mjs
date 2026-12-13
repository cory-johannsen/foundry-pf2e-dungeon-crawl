// #2235: one sound slot per pf2e condition. The audit reads the real pf2e conditions pack (names only, no audio).
import { describe, it, expect, vi } from "vitest";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { resolvePf2eDataDir } from "../tools/lib/pf2e-data-dir.mjs";
import {
  CONDITION_SLUGS,
  conditionSlotKey,
  SLOT_DEFAULTS,
  BUNDLED_FALLBACK,
  SLOTS_WITHOUT_BUNDLED,
  SHORTLIST,
  fallbackSlotFor,
  isAllowedSoundFolder,
  resolveSlot,
} from "../scripts/sound-slots.mjs";

const sluggify = (name) =>
  String(name)
    .toLowerCase()
    .replace(/['’]/g, "")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");

const BOON = ["quickened", "invisible", "helpful", "friendly", "concealed"];
const LAYERS = ["blinded", "deafened", "dazzled", "confused", "slowed", "stunned", "stupefied", "sickened", "fatigued", "enfeebled", "clumsy", "drained", "frightened"];
const PSFX = "modules/psfx/library/conditions";

describe("condition slots (#2235)", () => {
  it("CONDITION_SLUGS is frozen, sorted and unique", () => {
    expect(Object.isFrozen(CONDITION_SLUGS)).toBe(true);
    expect([...CONDITION_SLUGS]).toEqual([...new Set(CONDITION_SLUGS)].sort());
  });
  it("conditionSlotKey is condition.<slug>", () => {
    expect(conditionSlotKey("off-guard")).toBe("condition.off-guard");
  });
  it.each(CONDITION_SLUGS)("%s: empty default pool, no bundled fallback, no fallback slot", (slug) => {
    const k = conditionSlotKey(slug);
    expect(SLOT_DEFAULTS[k]).toEqual([]);
    expect(k in BUNDLED_FALLBACK).toBe(false);
    expect(SLOTS_WITHOUT_BUNDLED.has(k)).toBe(true);
    expect(fallbackSlotFor(k)).toBeNull();
  });
  it("an unassigned condition resolves to nothing and logs nothing, even when no file exists", async () => {
    const log = vi.fn();
    for (const exists of [async () => true, async () => false]) {
      expect(await resolveSlot("condition.prone", { overrides: {}, exists, log })).toBeFalsy();
    }
    expect(log).not.toHaveBeenCalled();
  });
  it("an override path plays", async () => {
    const p = `${PSFX}/boon/anything.ogg`;
    expect(await resolveSlot("condition.prone", { overrides: { "condition.prone": [p] }, exists: async () => true })).toBe(p);
  });
  it("the shortlist offers exactly the two PSFX folders on the named conditions and nothing elsewhere", () => {
    for (const slug of CONDITION_SLUGS) {
      const want = BOON.includes(slug) ? [`${PSFX}/boon`] : LAYERS.includes(slug) ? [`${PSFX}/generic-layers`] : [];
      expect(SHORTLIST[conditionSlotKey(slug)] ?? [], slug).toEqual(want);
    }
    for (const slug of [...BOON, ...LAYERS]) expect(CONDITION_SLUGS).toContain(slug);
    for (const [k, fs] of Object.entries(SHORTLIST)) if (k.startsWith("condition.")) for (const f of fs) expect(isAllowedSoundFolder(f), f).toBe(true);
  });
});

const { packsDir } = resolvePf2eDataDir({ env: process.env, home: process.env.HOME });
const dir = `${packsDir}/conditions`;
describe.skipIf(!existsSync(dir))("condition slot audit against the pf2e conditions pack (#2235)", () => {
  const docs = existsSync(dir)
    ? readdirSync(dir)
        .filter((f) => f.endsWith(".json"))
        .map((f) => JSON.parse(readFileSync(`${dir}/${f}`, "utf8")))
        .filter((d) => d.type === "condition")
    : [];
  it("the slot list equals the pack's conditions (a pack condition without a slot, or a slot without one, fails)", () => {
    expect(docs.length).toBeGreaterThan(0);
    expect([...new Set(docs.map((d) => sluggify(d.name)))].sort()).toEqual([...CONDITION_SLUGS]);
    for (const d of docs) expect(conditionSlotKey(sluggify(d.name)) in SLOT_DEFAULTS, d.name).toBe(true);
  });
  it("live-vs-compendium: pack conditions carry no system.slug, so the slug is derived from the name", () => {
    for (const d of docs) expect(d.system?.slug ?? null, d.name).toBeNull();
  });
});
