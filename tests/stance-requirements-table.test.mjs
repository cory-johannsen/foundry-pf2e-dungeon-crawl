import { readFileSync } from "node:fs";
import { join } from "node:path";
import Ajv from "ajv";
import { describe, it, expect } from "vitest";
import { requirePf2eDataDir } from "../tools/lib/pf2e-data-dir.mjs";
import { descriptionHash } from "../scripts/npc-prose-table.mjs";
import { MOUNTAIN_STANCE_HASH } from "../scripts/mountain-stance.mjs";
import { evaluateStanceRequirement, validateStanceRequirementTable, stanceRequirementEntryFor, NOT_ENFORCEABLE_STANCES, MOUNTAIN_STANCE_ENTRY, STANCE_PREDICATE_FIELDS } from "../scripts/stance-requirements.mjs";

// #3124: data/stance-requirements.json against the REAL feats (pf2e 8.7.2): every entry's hash is the real feat's, the predicates encode
// what its Requirements line says (each stance passes a character who meets it and fails one who does not, on pack-shaped items), and the
// stances the module cannot read are in NOT_ENFORCEABLE_STANCES and not in the table.
const { packsDir } = requirePf2eDataDir();
const root = new URL("..", import.meta.url).pathname;
const load = (rel) => JSON.parse(readFileSync(join(root, rel), "utf8"));
const pack = (rel) => JSON.parse(readFileSync(join(packsDir, rel), "utf8"));
const table = load("data/stance-requirements.json");
const fixture = load("tests/fixtures/stance-requirements-feats.json");
const byGroup = (g) => fixture.filter((f) => f.group === g).map((f) => f.slug).sort();

describe("the shipped table", () => {
  it("conforms to its JSON schema, and the schema rejects an unknown predicate or field", () => {
    const validate = new Ajv({ allErrors: true }).compile(load("data/schema/stance-requirements.schema.json"));
    expect(validate(table), JSON.stringify(validate.errors)).toBe(true);
    const mut = (fn) => { const t = structuredClone(table); fn(t.entries[0]); return validate(t); };
    expect(mut((e) => { e.requires = [{ predicate: "flying" }]; })).toBe(false);
    expect(mut((e) => { e.requires = [{ predicate: "unarmored", extra: 1 }]; })).toBe(false);
    expect(mut((e) => { e.descriptionHash = "zz"; })).toBe(false);
    expect(mut((e) => { e.surprise = 1; })).toBe(false);
  });
  it("passes the module's own validator with no problems", () => {
    const { entries, problems } = validateStanceRequirementTable(table);
    expect(problems).toEqual([]);
    expect(entries).toHaveLength(table.entries.length);
  });
  it("the schema and the validator allow the same predicates and fields", () => {
    const schema = load("data/schema/stance-requirements.schema.json");
    const variants = schema.definitions.predicate.oneOf;
    const names = new Set();
    for (const v of variants) {
      const p = v.properties.predicate;
      for (const n of p.enum ?? [p.const]) {
        names.add(n);
        const fields = Object.keys(v.properties).filter((k) => k !== "predicate").sort();
        expect(fields, n).toEqual([...STANCE_PREDICATE_FIELDS[n]].sort());
      }
    }
    expect([...names].sort()).toEqual(Object.keys(STANCE_PREDICATE_FIELDS).sort());
  });
  it("has 38 enforceable stances plus Mountain Stance, and 6 recorded as not enforceable (45 real feats with a Requirements line)", () => {
    expect(fixture).toHaveLength(45);
    expect(table.entries.map((e) => e.key).sort()).toEqual([...byGroup("enforceable"), "mountain-stance"].sort());
    expect(byGroup("enforceable")).toHaveLength(38);
    expect(byGroup("notEnforceable")).toHaveLength(6);
    expect(NOT_ENFORCEABLE_STANCES.map((s) => s.slug).sort()).toEqual(byGroup("notEnforceable"));
  });
  it("every entry's hash and slug are the real feat's (read from the pack), and its reviewer line quotes the real Requirements", () => {
    for (const e of table.entries) {
      const f = fixture.find((x) => x.slug === e.featSlug);
      const real = pack(f.file);
      expect(descriptionHash(real.system.description.value), e.key).toBe(e.descriptionHash);
      expect(real.name, e.key).toBe(e.name);
      expect(f.file.split("/").pop(), e.key).toBe(`${e.featSlug}.json`);
      expect(e.reviewer, e.key).toContain(f.requirements);
    }
  });
  it("every not-enforceable stance's hash is the real feat's and none has a table entry", () => {
    for (const s of NOT_ENFORCEABLE_STANCES) {
      const f = fixture.find((x) => x.slug === s.slug);
      expect(descriptionHash(pack(f.file).system.description.value), s.slug).toBe(s.descriptionHash);
      expect(f.name).toBe(s.name);
      expect(table.entries.some((e) => e.featSlug === s.slug), s.slug).toBe(false);
    }
  });
  it("Mountain Stance's row equals the built-in floor row and carries the pinned hash", () => {
    const row = table.entries.find((e) => e.key === "mountain-stance");
    expect(row.descriptionHash).toBe(MOUNTAIN_STANCE_HASH);
    expect({ ...MOUNTAIN_STANCE_ENTRY, requires: [...MOUNTAIN_STANCE_ENTRY.requires] }).toEqual(row);
  });
  it("Dueling Dance (Fighter) and (Swashbuckler) resolve to their own, different entries from their real feats", () => {
    const featOf = (slug) => ({ slug, system: { description: { value: pack(fixture.find((x) => x.slug === slug).file).system.description.value } } });
    const fighter = stanceRequirementEntryFor(featOf("dueling-dance-fighter"), table.entries);
    const swash = stanceRequirementEntryFor(featOf("dueling-dance-swashbuckler"), table.entries);
    expect(fighter.key).toBe("dueling-dance-fighter");
    expect(swash.key).toBe("dueling-dance-swashbuckler");
    expect(swash.requires.map((r) => r.predicate)).toContain("handsFree");
    expect(fighter.requires.map((r) => r.predicate)).not.toContain("handsFree");
    // The Swashbuckler's text under the Fighter's slug (or the reverse) matches neither: the hash decides.
    expect(stanceRequirementEntryFor({ slug: "dueling-dance-fighter", system: featOf("dueling-dance-swashbuckler").system }, table.entries)).toBe(null);
  });
  it("a drifted description turns an entry off", () => {
    const f = fixture.find((x) => x.slug === "crane-stance");
    const html = pack(f.file).system.description.value;
    expect(stanceRequirementEntryFor({ slug: "crane-stance", system: { description: { value: html } } }, table.entries)?.key).toBe("crane-stance");
    expect(stanceRequirementEntryFor({ slug: "crane-stance", system: { description: { value: html.replace("unarmored", "armored") } } }, table.entries)).toBe(null);
  });
});

// ---------- each stance's Requirements against a character who meets it and one who does not ----------
const heldEq = (hands) => ({ carryType: "held", handsHeld: hands });
const weapon = (file, hands = 1) => { const raw = pack(`equipment/${file}.json`); return { type: "weapon", slug: file, system: { ...structuredClone(raw.system), equipped: heldEq(hands) } }; };
const synthetic = (over) => ({ type: "weapon", slug: "synthetic", system: { baseItem: "synthetic", group: "firearm", category: "simple", traits: { value: [] }, range: 20, reload: { value: "1" }, usage: { value: "held-in-one-hand" }, equipped: heldEq(1), ...over } });
const shield = (file) => ({ type: "shield", slug: file, system: { ...structuredClone(pack(`equipment/${file}.json`).system), baseItem: pack(`equipment/${file}.json`).system.baseItem ?? null, equipped: heldEq(1) } });
const armor = (file) => ({ type: "armor", slug: file, system: { ...structuredClone(pack(`equipment/${file}.json`).system), equipped: { carryType: "worn", inSlot: true } } });
function actor({ worn = null, weapons = [], shields = [], conditions = [], traits = ["humanoid"] } = {}) {
  return {
    wornArmor: worn, heldShield: shields[0] ?? null,
    itemTypes: { weapon: weapons, shield: shields, armor: worn ? [worn] : [], equipment: [], effect: [], feat: [] },
    conditions: conditions.map((slug) => ({ slug })), system: { traits: { value: traits } },
  };
}
const GROUND = { elevation: 0, movementAction: "walk" };
const entryOf = (slug) => table.entries.find((e) => e.key === slug);
const verdict = (slug, a, token = a.tokenFor ?? GROUND) => evaluateStanceRequirement(entryOf(slug), a, token).ok;

// #4015: Unified Stance reads the pair flag through the actor's own scene token (live shape: an actor flag { actorId, tokenId } on both actors, a token doc with x/y/width/height and `parent`).
function unitedPair(gapSquares) {
  const mk = (id, type) => ({ id, type, statuses: new Set(), flags: { "pf2e-dungeon-crawl": {} }, getFlag(m, k) { return this.flags[m]?.[k]; }, system: { attributes: { hp: { value: 20 } }, traits: { value: [] } } });
  const lord = mk("lord", "character"), wolf = mk("wolf", "npc");
  const scene = { id: "s", grid: { size: 100, distance: 5 }, tokens: [] };
  const lt = { id: "lt", x: 0, y: 0, width: 1, height: 1, parent: scene, actor: lord };
  const wt = { id: "wt", x: gapSquares * 100, y: 0, width: 1, height: 1, parent: scene, actor: wolf };
  scene.tokens.push(lt, wt);
  lord.flags["pf2e-dungeon-crawl"].unitedCompanion = { actorId: "wolf", tokenId: "wt" };
  wolf.flags["pf2e-dungeon-crawl"].unitedCompanion = { actorId: "lord", tokenId: "lt" };
  return Object.assign(actor(), lord, { itemTypes: actor().itemTypes, tokenFor: lt });
}
const UNARMORED_ONLY = ["crane-stance", "dragon-stance", "ironblood-stance", "jellyfish-stance", "kaiju-stance", "rain-of-embers-stance", "reflective-ripple-stance", "rushing-goat-stance", "six-pillars-stance", "sky-and-heaven-stance", "stoked-flame-stance", "stunt-performer-stance", "tangled-forest-stance", "tiger-stance", "twisting-petal-stance", "wolf-stance"];
const SCENARIOS = {
  "monastic-archer-stance": { pass: [actor({ weapons: [weapon("shortbow", 2)] }), actor({ weapons: [weapon("longbow", 2)] }), actor({ weapons: [weapon("gakgung", 2)] })], fail: [actor({ worn: armor("chain-mail"), weapons: [weapon("shortbow", 2)] }), actor({ weapons: [weapon("composite-longbow", 2)] }), actor({ weapons: [weapon("longsword")] }), actor()] },
  "bullet-dancer-stance": { pass: [actor({ weapons: [weapon("hand-cannon")] }), actor({ weapons: [synthetic({ group: "sword", traits: { value: ["combination"] } })] })], fail: [actor({ worn: armor("chain-mail"), weapons: [weapon("hand-cannon")] }), actor({ weapons: [weapon("blunderbuss", 2)] }), actor({ weapons: [weapon("longsword")] })] },
  "cenotaph-stance": { pass: [actor({ shields: [shield("buckler")] }), actor({ shields: [shield("wooden-shield")] })], fail: [actor()] },
  "everstand-stance": { pass: [actor({ shields: [shield("wooden-shield")] })], fail: [actor()] },
  "paragons-guard": { pass: [actor({ shields: [shield("wooden-shield")] })], fail: [actor()] },
  "buckler-dance": { pass: [actor({ shields: [shield("buckler")] })], fail: [actor({ shields: [shield("wooden-shield")] }), actor()] },
  "lunging-stance": { pass: [actor({ weapons: [weapon("longsword")] })], fail: [actor({ weapons: [weapon("shortbow", 2)] }), actor()] },
  "point-blank-stance": { pass: [actor({ weapons: [weapon("hand-cannon")] }), actor({ weapons: [weapon("shortbow", 2)] })], fail: [actor({ weapons: [weapon("longsword")] })] },
  "multishot-stance": { pass: [actor({ weapons: [weapon("shortbow", 2)] })], fail: [actor({ weapons: [weapon("hand-cannon")] }), actor({ weapons: [weapon("longsword")] })] },
  "haft-striker-stance": { pass: [actor({ weapons: [weapon("maul", 2)] }), actor({ weapons: [weapon("longspear", 2)] }), actor({ weapons: [weapon("glaive", 2)] })], fail: [actor({ weapons: [weapon("greatsword", 2)] }), actor({ weapons: [weapon("light-hammer", 1)] })] },
  "peafowl-stance": { pass: [actor({ weapons: [weapon("temple-sword")] })], fail: [actor({ weapons: [weapon("katana")] }), actor({ weapons: [weapon("dagger")] }), actor()] },
  "disarming-stance": { pass: [actor({ weapons: [weapon("shortsword")] })], fail: [actor({ weapons: [weapon("shortsword")], shields: [shield("buckler")] }), actor({ weapons: [weapon("greatsword", 2)] }), actor({ weapons: [weapon("shortbow", 2)] })] },
  "dueling-dance-fighter": { pass: [actor({ weapons: [weapon("longsword")] })], fail: [actor({ weapons: [weapon("longsword"), weapon("dagger")] }), actor({ weapons: [weapon("longsword")], shields: [shield("wooden-shield")] }), actor()] },
  "dueling-dance-swashbuckler": { pass: [actor({ weapons: [weapon("rapier")] })], fail: [actor({ weapons: [weapon("rapier"), weapon("dagger")] }), actor({ weapons: [weapon("greatsword", 2)] }), actor()] },
  "duelists-form": { pass: [actor({ weapons: [weapon("aldori-dueling-sword")] })], fail: [actor({ weapons: [weapon("aldori-dueling-sword")], conditions: ["fatigued"] }), actor({ weapons: [weapon("longsword")] }), actor({ weapons: [weapon("aldori-dueling-sword")], shields: [shield("buckler")] })] },
  "twinned-defense-fighter": { pass: [actor({ weapons: [weapon("shortsword"), weapon("dagger")] })], fail: [actor({ weapons: [weapon("shortsword")] }), actor({ weapons: [weapon("greatsword", 2)] }), actor({ weapons: [weapon("shortsword")], shields: [shield("buckler")] })] },
  "twinned-defense-swashbuckler": { pass: [actor({ weapons: [weapon("rapier"), weapon("dagger")] })], fail: [actor({ weapons: [weapon("rapier")] })] },
  "whirlwind-stance": { pass: [actor({ weapons: [weapon("bo-staff", 2)] })], fail: [actor({ weapons: [weapon("staff", 2)] }), actor({ weapons: [weapon("longsword")] }), actor()] },
  "tenacious-stance": { pass: [actor({ worn: armor("chain-mail") }), actor({ worn: armor("leather-armor") })], fail: [actor(), actor({ worn: armor("explorers-clothing") })] },
  "stellar-dance-stance": { pass: [actor(), actor({ worn: armor("leather-armor") })], fail: [actor({ worn: armor("chain-mail") }), actor({ worn: armor("full-plate") }), actor({ conditions: ["encumbered"] })] },
  "unified-stance": { pass: [unitedPair(1), unitedPair(3)], fail: [unitedPair(4), unitedPair(7)] },
  "defy-hell": { pass: [actor()], fail: [actor({ traits: ["humanoid", "unholy"] })] },
};
for (const slug of UNARMORED_ONLY) SCENARIOS[slug] = { pass: [actor(), actor({ worn: armor("explorers-clothing") })], fail: [actor({ worn: armor("chain-mail") }), actor({ worn: armor("full-plate") })] };

describe("each enforceable stance's predicates encode its real Requirements", () => {
  it("has a scenario for all 38 enforceable stances", () => {
    expect(Object.keys(SCENARIOS).sort()).toEqual(byGroup("enforceable"));
  });
  for (const [slug, sc] of Object.entries(SCENARIOS)) {
    it(`${slug}: passes who meets "${fixture.find((f) => f.slug === slug)?.requirements.slice(0, 70)}" and fails who does not`, () => {
      sc.pass.forEach((a, i) => expect(verdict(slug, a), `pass[${i}]`).toBe(true));
      sc.fail.forEach((a, i) => expect(verdict(slug, a), `fail[${i}]`).toBe(false));
    });
  }
  it("Mountain Stance: unarmored and touching the ground, as before", () => {
    expect(verdict("mountain-stance", actor())).toBe(true);
    expect(verdict("mountain-stance", actor({ worn: armor("chain-mail") }))).toBe(false);
    expect(verdict("mountain-stance", actor(), { elevation: 10, movementAction: "walk" })).toBe(false);
    expect(verdict("mountain-stance", actor(), { elevation: 0, movementAction: "fly" })).toBe(false);
    expect(verdict("mountain-stance", actor(), null)).toBe(null);
    expect(verdict("mountain-stance", actor({ worn: armor("chain-mail") }), null)).toBe(false);
  });
});

describe("wiring (source text)", () => {
  const moduleSrc = readFileSync(join(root, "scripts/module.mjs"), "utf8");
  it("module.mjs imports the loader and loads the table at ready", () => {
    expect(moduleSrc).toMatch(/import \{ loadStanceRequirementTable \} from "\.\/stance-requirements\.mjs"/);
    expect(moduleSrc).toMatch(/Hooks\.once\("ready", \(\) => loadStanceRequirementTable\(\)\)/);
  });
  it("the guard never imports dungeon-combat.mjs and imports the evaluator", () => {
    const guard = readFileSync(join(root, "scripts/stance-guard.mjs"), "utf8");
    expect(guard).not.toMatch(/from "\.\/dungeon-combat\.mjs"/);
    expect(guard).toMatch(/from "\.\/stance-requirements\.mjs"/);
  });
  it("the architecture GROUPS lists the new file", () => {
    expect(readFileSync(join(root, "tools/generate-architecture-graph.mjs"), "utf8")).toContain('"scripts/stance-requirements.mjs"');
  });
});
