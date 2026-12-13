import { describe, it, expect, beforeAll } from "vitest";
import { readFileSync } from "node:fs";
import { validateProseTable, matchProseEntry } from "../scripts/npc-prose-table.mjs";
import { parseSelfAbility } from "../scripts/npc-self-parse.mjs";
import { parseSummonAbility } from "../scripts/npc-summon-parse.mjs";
import { parseSaveAbility } from "../scripts/npc-ability-parse.mjs";
import { parseMovementAbility } from "../scripts/npc-move-parse.mjs";
import { parseTrample } from "../scripts/npc-trample.mjs";
import { parseStrikePlusAbility } from "../scripts/npc-strike-shapes.mjs";
import { checkPf2eDataDir, requirePf2eDataDir } from "../tools/lib/pf2e-data-dir.mjs";

// #1909: a missing pf2e data directory skips; a present one at the wrong version fails.
const data = checkPf2eDataDir();

// #1077: the transformation inventory with a ratchet (#984/#1048's pattern).
// tests/fixtures/npc-transformation-audit.json is every active transformation
// NPC action in the pf2e packs (tools/audit-transformations.mjs), grouped by
// name + description hash and classified. Every `table-clean` group must have
// a hand-reviewed table entry; the entry count only ever grows.
const load = (rel) => JSON.parse(readFileSync(new URL(`../${rel}`, import.meta.url), "utf8"));
const audit = load("tests/fixtures/npc-transformation-audit.json");
const table = load("data/npc-prose-abilities.json");
const isTransform = (e) => e.steps.some((s) => ["assumeForm", "leaveForm", "grantLinkedEffect"].includes(s.op));
const transforms = table.filter(isTransform);

/**
 * #1931: the form swaps that replace Strikes and Speeds. The audit fixture still classes their groups
 * needs-battleform / unsupported (it is regenerated in #1909's chain, not here), so they are tolerated as
 * pending regeneration: each must still be in the audit by name and hash, and turns table-clean on regeneration.
 */
const PENDING_REGENERATION = new Set(["change-shape|quasit", "change-shape|barrow-quasit", "change-shape|greater-barghest", "fold-form|kinzaruk"]);

/** Raise when more transformations are modeled, never lower. */
const MIN_TRANSFORM_ENTRIES = 10;
/** Planning-time cap on the first batch (3 named + up to 27 more). */
const FIRST_BATCH_CAP = 30;

describe("transformation inventory (#1077)", () => {
  it("every group has a known class, and every non-clean group says why", () => {
    expect(audit.groups.length).toBeGreaterThan(400);
    for (const g of audit.groups) {
      expect(["table-clean", "needs-battleform", "unsupported"], g.name).toContain(g.cls);
      expect(typeof g.reason, g.name).toBe("string");
      expect(g.hash, g.name).toMatch(/^[0-9a-f]{14}$/);
    }
    expect(audit.counts.byClass["table-clean"]).toBe(audit.groups.filter((g) => g.cls === "table-clean").length);
  });

  it("is ranked by score, highest first, ties by name", () => {
    const keys = audit.groups.map((g) => [g.score, g.name]);
    for (let i = 1; i < keys.length; i += 1) {
      const [s0, n0] = keys[i - 1];
      const [s1, n1] = keys[i];
      expect(s0 > s1 || (s0 === s1 && n0 <= n1), `${n0} before ${n1}`).toBe(true);
    }
  });

  it("every table-clean group within the first-batch cap has a table entry matching its name and hash", () => {
    const clean = audit.groups.filter((g) => g.cls === "table-clean").slice(0, FIRST_BATCH_CAP);
    expect(clean.length).toBeGreaterThanOrEqual(MIN_TRANSFORM_ENTRIES);
    for (const g of clean) {
      const entry = transforms.find((e) => e.name === g.name && e.fixture.descriptionHash === g.hash);
      expect(entry, `${g.name} ${g.hash} has no table entry`).toBeTruthy();
    }
  });

  it("every transformation entry corresponds to a table-clean audit group", () => {
    for (const e of transforms) {
      const g = audit.groups.find((x) => x.name === e.name && x.hash === e.fixture.descriptionHash);
      if (PENDING_REGENERATION.has(e.key)) {
        expect(g, `${e.key} must be in the audit by name and hash`).toBeTruthy();
        continue;
      }
      expect(g?.cls, `${e.key} not in the audit as table-clean`).toBe("table-clean");
    }
  });

  it("only ever grows the transformation entry count, and every entry validates", () => {
    expect(validateProseTable(table).problems).toEqual([]);
    expect(transforms.length).toBeGreaterThanOrEqual(MIN_TRANSFORM_ENTRIES);
  });

  it("a deliberately stale hash disables exactly its own entry", () => {
    const first = transforms[0];
    const stale = structuredClone(table);
    stale.find((e) => e.key === first.key).fixture.descriptionHash = "0".repeat(14);
    const item = { name: first.name, system: { description: { value: "<p>unrelated</p>" } } };
    const hit = matchProseEntry(stale, item);
    expect(hit.entry).toBeNull();
    expect(hit.stale?.key).toBe(first.key);
    const sibling = transforms.find((e) => e.name !== first.name);
    expect(matchProseEntry(stale, { name: sibling.name, system: { description: { value: "<p>unrelated</p>" } } }).stale?.key).not.toBe(first.key);
  });
});

const packs = data.packsDir;
describe.skipIf(data.missing)("transformation entries against the real packs (#1077)", () => {
  beforeAll(() => { requirePf2eDataDir(); });
  const REAL = {
    "rushed-transformation|conspirator-dragon": "pathfinder-monster-core/conspirator-dragon-ancient-spellcaster.json",
    "rushed-transformation|vatumledor": "prey-for-death-bestiary/vatumledor.json",
    "revert-form|ugothol": "shades-of-blood-bestiary/book-2-the-broken-palace/glormungost.json",
    "crystalline-dust-form|axiomite": "pathfinder-monster-core/axiomite.json",
    "turn-to-mist|vampire": "blood-lords-bestiary/book-4-the-ghouls-hunger/vampire-guardian.json",
    "turn-to-mist|lenore": "pfs-season-6-bestiary/6-10/lenore-toriasti-7-8.json",
    "turn-to-mist|zinogyvaz": "extinction-curse-bestiary/book-5-lord-of-the-black-sands/zinogyvaz.json",
    "turn-to-mist|ezio-gaeta": "hellbreakers-bestiary/ezio-gaeta.json",
    "turn-to-mist|count-of-petals": "troubles-in-grayce-bestiary/6-the-count-of-petals/the-count-of-petals.json", // #2082
    "size-alteration|gambulami": "strength-of-thousands-bestiary/book-4-secrets-of-the-temple-city/gambulami.json",
    "sand-form|mummy-prophet-of-set": "book-of-the-dead-bestiary/mummy-prophet-of-set.json",
    "change-shape|quasit": "pathfinder-bestiary/quasit.json", // #1931
    "change-shape|barrow-quasit": "pfs-season-2-bestiary/2-15/barrow-quasit.json", // #1931
    "change-shape|greater-barghest": "pathfinder-bestiary/greater-barghest.json", // #1931
    "fold-form|kinzaruk": "rage-of-elements-bestiary/kinzaruk.json", // #1931
    "cloud-of-giggles|ancient-delight-dragon": "lost-omens-bestiary/draconic-codex/delight/delight-dragon-ancient.json", // #1972
    "cloud-of-giggles|delight-archdragon": "lost-omens-bestiary/draconic-codex/delight/delight-archdragon.json", // #1972
  };

  it("covers every shipped transformation entry", () => {
    expect(Object.keys(REAL).sort()).toEqual(transforms.map((e) => e.key).sort());
  });

  for (const [key, file] of Object.entries(REAL)) {
    it(`${key}: the real item matches by hash and no other NPC ability parser also claims it`, () => {
      const entry = transforms.find((e) => e.key === key);
      const real = JSON.parse(readFileSync(`${packs}/${file}`, "utf8")).items.find((i) => i.name === entry.name);
      expect(matchProseEntry(table, real).entry?.key).toBe(key);
      for (const parse of [parseSelfAbility, parseSummonAbility, parseSaveAbility, parseMovementAbility, parseTrample, parseStrikePlusAbility]) {
        let parsed = null;
        try { parsed = parse(real); } catch { parsed = null; }
        expect(parsed, `${key}: ${parse.name}`).toBeNull();
      }
    });
  }
});
