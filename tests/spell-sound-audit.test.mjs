// #2974: the spell cast sound ratchet. tests/fixtures/spell-sound-audit.json lists the cast category of every pf2e
// 8.7.2 spell that rolls nothing (names and slugs only; no audio). The fixture must equal a fresh audit of the pack:
// a spell that changes category (a new trait rule, a changed override, a pack update) fails until the fixture is
// regenerated with `node tools/audit-spell-sounds.mjs` and the diff reviewed. Skipped locally without a pf2e checkout;
// under CI a missing checkout fails (requirePf2eDataDir throws).
import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { checkPf2eDataDir, requirePf2eDataDir } from "../tools/lib/pf2e-data-dir.mjs";
import { readPackDocs } from "../tools/lib/pf2e-pack-docs.mjs";
import { buildSpellSoundAudit } from "../tools/audit-spell-sounds.mjs";
import { CAST_SLOTS } from "../scripts/spell-cast-sounds.mjs";

const fixture = JSON.parse(readFileSync(new URL("./fixtures/spell-sound-audit.json", import.meta.url), "utf8"));
const data = checkPf2eDataDir();

const spell = (name, traits, extra = {}) => ({ type: "spell", name, system: { traits: { value: traits }, damage: {}, defense: null, ...extra } });

describe("buildSpellSoundAudit", () => {
  const docs = [
    spell("Zeta Hop", ["teleportation"]),
    spell("Alpha Glow", ["light"]),
    spell("Shield", ["force"]),
    spell("Fireball", ["fire"], { damage: { a: { formula: "6d6" } } }),
    spell("Plain Thing", ["concentrate"]),
    { type: "feat", name: "Not A Spell", system: {} },
  ];
  it("lists only non-rolling spells, by sorted slug, with counts and the generic list", () => {
    const a = buildSpellSoundAudit(docs);
    expect(Object.keys(a.categories)).toEqual(["alpha-glow", "plain-thing", "shield", "zeta-hop"]);
    expect(a.categories).toEqual({ "alpha-glow": "castLight", "plain-thing": "castGeneric", shield: "castWard", "zeta-hop": "castTeleport" });
    expect(a.totalSpells).toBe(5);
    expect(a.nonRolling).toBe(4);
    expect(a.counts.castLight).toBe(1);
    expect(a.counts.castWard).toBe(1);
    expect(a.generic).toEqual(["plain-thing"]);
  });
  it("is deterministic regardless of input order", () => {
    expect(JSON.stringify(buildSpellSoundAudit([...docs].reverse()))).toBe(JSON.stringify(buildSpellSoundAudit(docs)));
  });
});

describe("the committed fixture", () => {
  it("only names members of CAST_SLOTS and its counts add up", () => {
    for (const slot of Object.values(fixture.categories)) expect(CAST_SLOTS).toContain(slot);
    expect(Object.values(fixture.counts).reduce((a, b) => a + b, 0)).toBe(fixture.nonRolling);
    expect(Object.keys(fixture.categories)).toHaveLength(fixture.nonRolling);
    expect(fixture.generic).toHaveLength(fixture.counts.castGeneric);
  });
  it.skipIf(data.missing && !process.env.CI)("equals a fresh audit of the pf2e spells pack (the ratchet)", async () => {
    const { packsDir } = requirePf2eDataDir();
    const scratch = mkdtempSync(join(tmpdir(), "spell-sound-ratchet-"));
    try {
      const docs = await readPackDocs(packsDir, "spells", { scratchDir: scratch });
      expect(buildSpellSoundAudit(docs)).toEqual(fixture);
    } finally {
      rmSync(scratch, { recursive: true, force: true });
    }
  });
});
