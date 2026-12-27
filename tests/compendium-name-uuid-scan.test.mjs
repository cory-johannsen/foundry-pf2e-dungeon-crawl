import { readFileSync, readdirSync } from "node:fs";
import path from "node:path";
import { describe, it, expect } from "vitest";
import { scanSource, scanJson } from "./helpers/name-uuid-scan.mjs";

// #4058: a compendium uuid written with the document's NAME never resolves (fromUuid returns null on the live world: the verifier's probe on #3319 showed
// 'Compendium.pf2e.feat-effects.Item.Effect: Guided by the Stars' returning null; the real id is raLQ458uiyd3lI2K). Foundry resolves `Compendium.<pack>.<Type>.<id>` by document id
// only (#2088). This scan fails on any name-style Compendium uuid in scripts/, tools/ or data/ that is not on the allow-list below. Model: tests/effect-slug-pins.test.mjs.
const ROOT = new URL("../", import.meta.url).pathname;
const files = (dir, exts) => readdirSync(path.join(ROOT, dir), { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? files(path.join(dir, e.name), exts) : exts.some((x) => e.name.endsWith(x)) ? [path.join(dir, e.name)] : []));

describe("the scanner itself (a planted string must fail)", () => {
  it("flags a name-style uuid in a lookup, with spaces and a colon in the name", () => {
    const planted = 'const doc = await fromUuid("Compendium.pf2e.feat-effects.Item.Effect: Guided by the Stars");';
    expect(scanSource(planted, "planted.mjs")).toEqual([{ file: "planted.mjs", line: 1, text: "Compendium.pf2e.feat-effects.Item.Effect: Guided by the Stars" }]);
  });
  it("flags a single-word name, a template built from a name and a name-built Actor uuid", () => {
    expect(scanSource('const u = "Compendium.pf2e.conditionitems.Item.Off-Guard";').map((f) => f.text)).toEqual(["Compendium.pf2e.conditionitems.Item.Off-Guard"]);
    expect(scanSource("const u = `Compendium.pf2e.spells-srd.Item.${spell.name}`;")).toHaveLength(1);
    expect(scanSource("const u = `Compendium.${pack}.Actor.${name}`;")).toHaveLength(1);
  });
  it("accepts a 16-character id, an id-valued template and a comment or @UUID prose link", () => {
    expect(scanSource('const u = "Compendium.pf2e.feat-effects.Item.raLQ458uiyd3lI2K";')).toEqual([]);
    expect(scanSource("const u = `Compendium.pf2e.conditionitems.Item.${dazzled._id}`;")).toEqual([]);
    expect(scanSource("const u = `Compendium.${hit.pack}.Item.${hit.id}`;")).toEqual([]);
    expect(scanSource("// 'Compendium.pf2e.feat-effects.Item.Effect: Living Fortification'\nconst a = 1; // Compendium.pf2e.x.Item.Name\n/* Compendium.pf2e.x.Item.Name */\n * Compendium.pf2e.x.Item.Name")).toEqual([]);
    expect(scanSource('const t = "On a failure @UUID[Compendium.pf2e.bestiary-ability-glossary-srd.Item.Light Blindness] and";')).toEqual([]);
  });
  it("a JSON whole-string value is checked, prose (markup) is not", () => {
    expect(scanJson({ a: [{ uuid: "Compendium.pf2e.feat-effects.Item.Effect: Living Fortification" }] }, "d.json")).toHaveLength(1);
    expect(scanJson({ uuid: "Compendium.pf2e.feat-effects.Item.fRlvmul3LbLo2xvR", sourceText: "<p>@UUID[Compendium.pf2e.conditionitems.Item.Sickened]</p>" })).toEqual([]);
  });
});

// Every remaining name-style string, with how it is used (#4058 classification). Nothing here is a fromUuid / getDocument / createEmbeddedDocuments lookup of a name.
const ALLOWED = [
  { file: "scripts/feat-effect-choices.mjs", text: "Compendium.pf2e.conditionitems.Item.Off-Guard", why: "(b) match-only: isOffGuardUuid compares a rule's uuid against it and against its by-id twin OFF_GUARD_UUID_BY_ID; never passed to a lookup (forced-actions.mjs builds the id form for writes)" },
  { file: "scripts/npc-random-table.mjs", text: "Compendium.pf2e.spells-srd.Item.${m[1]}", why: "(d) #2268's deliberate fallback: only for an unknown name or before the name-to-id map is built; getSpellDocument then resolves through the slug index and reports 'not found' when it cannot" },
  { file: "scripts/combat-primitives.mjs", text: "Compendium.${pack}.Actor.${name}", why: "(d) mountBaseChoice's stock steed: resolveSummonChoice reads the name from it and matches the creature index by exact name (findCreatures); never fromUuid" },
  { file: "tools/audit-spell-outcomes.mjs", text: "Compendium.pf2e.spells-srd.Item.${spells.get(slug)?.name ?? slug}", why: "(d) an offline audit whose getDocument is a stub over the pack files; no Foundry lookup" },
];

describe.each([
  ["scripts", ["scripts", "tools"], [".mjs", ".js"], scanSource],
  ["data", ["data"], [".json"], (text, f) => scanJson(JSON.parse(text), f)],
])("no name-style compendium uuid in %s (#4058)", (_label, dirs, exts, scan) => {
  const found = dirs.flatMap((d) => files(d, exts)).flatMap((f) => scan(readFileSync(path.join(ROOT, f), "utf8"), f));
  const allowed = (f) => ALLOWED.some((a) => a.file === f.file && a.text === f.text);
  it("every one that is not on the allow-list is an error (a lookup by name returns null live: use the pack item's id)", () => {
    expect(found.filter((f) => !allowed(f)).map((f) => `${f.file}:${f.line}  ${f.text}`)).toEqual([]);
  });
  it("every allow-list entry still exists (a stale entry is removed, never left to hide a new one)", () => {
    const here = ALLOWED.filter((a) => dirs.some((d) => a.file.startsWith(`${d}/`)));
    for (const a of here) expect(found.some((f) => f.file === a.file && f.text === a.text), `${a.file}: ${a.text}`).toBe(true);
  });
});
