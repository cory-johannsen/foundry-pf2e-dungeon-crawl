import { readFileSync } from "node:fs";
import { describe, it, expect } from "vitest";
import { resolveSiblingCheck } from "../scripts/npc-aura-linked-abilities.mjs";
import { checkPf2eDataDir } from "../tools/lib/pf2e-data-dir.mjs";
import { readCombatSource } from "./helpers/combat-source.mjs";

// #3635: the sibling-linked aura damage carries the `|options:` tail of the aura's own `@Damage` and nothing else.
// Live-shaped siblings: an action item whose `system.description.value` is the pack's HTML (real Solar Flare from the
// Anguished Flame fixture; Avatar of Yig's real Erosion Aura; Guthallath's real Erosion Aura, no tail).
const data = checkPf2eDataDir();
if (!data.ok) throw new Error(data.reason);
const FIXTURE = JSON.parse(readFileSync(new URL("./fixtures/anguished-flame-items.json", import.meta.url), "utf8"));
const erosion = (rel) => JSON.parse(readFileSync(`${data.packsDir}/${rel}.json`, "utf8")).items.find((i) => i.name === "Erosion Aura");

const TEXT = ["The ability's own text names the sibling aura."];
const entry = (siblingName) => ({
  name: "Focus Gaze", save: "fortitude", siblingSave: true, siblingBasic: true, siblingName, verifiedText: TEXT, creatures: ["Anguished Flame"], descriptor: {},
});
// a stand-in for npc-ability-parse's private parseCheck (the same stand-in npc-ability-parse-aura-requires.test.mjs uses)
const parseCheck = (params) => {
  const out = { type: null, dc: null, basic: false, traits: [], overrideTraits: false, options: [] };
  params.split("|").forEach((part, i) => {
    const colon = part.indexOf(":");
    const key = colon < 0 ? part : part.slice(0, colon);
    const value = colon < 0 ? "" : part.slice(colon + 1);
    if (i === 0 && colon < 0) out.type = part;
    else if (key === "dc") out.dc = Number(value);
    else if (key === "basic") out.basic = true;
  });
  return out;
};
const item = { name: "Focus Gaze" };
const resolve = (sibling, siblingName = sibling.name.toLowerCase()) => resolveSiblingCheck(item, TEXT.join(" "), [sibling], { parseCheck, entries: [entry(siblingName)] });
const withHtml = (base, html) => ({ ...structuredClone(base), system: { ...base.system, description: { value: html } } });

describe("the sibling aura's damage carries its own options (#3635)", () => {
  it("Solar Flare's real `@Damage[2d6[fire]|options:area-damage]` yields area-damage", () => {
    expect(resolve(structuredClone(FIXTURE.aura)).damage).toEqual({ formula: "2d6", damageType: "fire", rollOptions: ["area-damage"] });
  });
  it("a sibling with no tail yields an empty list, never an invented area-damage (Guthallath's real text)", () => {
    const guth = erosion("pathfinder-monster-core/guthallath");
    const r = resolve({ ...guth, name: "Erosion Aura" }, "erosion aura");
    expect(r.damage).toEqual({ formula: "6d6", damageType: "bludgeoning", rollOptions: [] });
  });
  it("Avatar of Yig's real Erosion Aura as the sibling carries area-damage (the area-effect on the check is not forwarded)", () => {
    const yig = erosion("vaultlines-bestiary/chapter-9-rotten-to-the-core/avatar-of-yig");
    const r = resolve({ ...yig, name: "Erosion Aura" }, "erosion aura");
    expect(r).toMatchObject({ ok: true, check: { type: "fortitude", dc: 43, basic: true }, damage: { formula: "6d10", damageType: "bludgeoning", rollOptions: ["area-damage"] } });
  });
  it("a multi-option tail keeps both options in order", () => {
    const sib = withHtml(FIXTURE.aura, "<p>30 feet. takes @Damage[2d6[fire]|options:area-damage,sinful-bite] damage (@Check[fortitude|dc:33|basic] save).</p>");
    expect(resolve(sib).damage.rollOptions).toEqual(["area-damage", "sinful-bite"]);
  });
  it("an unreadable damage line is still siblingNoDamage: a malformed tail, a multi-term formula, no @Damage", () => {
    for (const dmg of ["@Damage[2d6[fire]|options:]", "@Damage[2d6[fire]|options:a|options:b]", "@Damage[2d6[fire],1d6[cold]]", "damage"]) {
      const sib = withHtml(FIXTURE.aura, `<p>30 feet. takes ${dmg} (@Check[fortitude|dc:33|basic] save).</p>`);
      expect(resolve(sib), dmg).toEqual({ ok: false, reason: "siblingNoDamage" });
    }
  });
});

describe("applyAuraBasicDamage forwards exactly the carried options (source pin: dungeon-combat.mjs is frozen, #2388)", () => {
  const src = readCombatSource();
  const start = src.indexOf("async function applyAuraBasicDamage(");
  const body = src.slice(start, src.indexOf("\n}\n", start));
  it("passes basic.rollOptions (empty when absent) to applyBasicSaveDamage", () => {
    expect(start).toBeGreaterThan(0);
    expect(body).toContain("await applyBasicSaveDamage(roll, outcome, target, attacker, { rollOptions: basic.rollOptions ?? [] });") // #4318: the bearer is the attacker;
  });
  it("never invents the option: no area-damage, no emanation default, no areaDamageOptionsFor here", () => {
    expect(body).not.toContain("area-damage");
    expect(body).not.toContain('"emanation"');
    expect(body).not.toContain("areaDamageOptionsFor");
  });
});
