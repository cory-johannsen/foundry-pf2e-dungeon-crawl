import { readFileSync, readdirSync } from "node:fs";
import { describe, it, expect } from "vitest";
import { checkPf2eDataDir, resolvePf2eDataDir } from "../tools/lib/pf2e-data-dir.mjs";
import { MOUNTAIN_STANCE_EFFECT_SLUG } from "../scripts/mountain-stance.mjs";
import { STANCE_SLUG as MONASTIC_ARCHER_STANCE_SLUG } from "../scripts/triangle-shot-logic.mjs";
import { ARCANE_CASCADE_STANCE_SLUG } from "../scripts/spellstrike.mjs";
import { KINETIC_SLUGS } from "../scripts/kinetic-state.mjs";
import { STRATEGIST, DEVRINS } from "../scripts/marshal-stance-riders.mjs";
import { REVIEWED_EFFECT_NAMES } from "../scripts/marked-target-requirements.mjs";
import { SELF_EFFECT_DENYLIST } from "../scripts/self-effect-denylist.mjs";
import { FRESH_PRODUCE_EFFECT_SLUG } from "../scripts/fresh-produce.mjs";
import { EFFECT_SLUG as INVENTIVE_OFFENSIVE_SLUG } from "../scripts/inventive-offensive.mjs";
import { SPIRIT_GUIDE_EFFECT_SLUG } from "../scripts/battle-form.mjs";
import { IMMUNITY_SLUG as BATTLE_MEDICINE_IMMUNITY_SLUG } from "../scripts/battle-medicine.mjs";
import { COVER_EFFECT_SLUG } from "../scripts/combat-primitives.mjs";

// #4020: a pack item with no system.slug gets sluggify(name) as its live slug ("Effect: Raise a Shield" -> "effect-raise-a-shield", not
// "raise-a-shield"). Each slug the module compares against a PF2e pack effect/feat must equal what pf2e derives for the real pack item
// (explicit system.slug, else the sluggified name). A table over the real pack: it fails if a compared slug stops matching.
const sluggify = (name) => name.replace(/([\p{Ll}])(\p{Lu})/gu, "$1-$2").toLowerCase().replace(/['’]/g, "").replace(/[^\p{L}\p{M}\p{Nd}]/gu, " ").trim().replace(/[-\s]+/g, "-");
const pack = checkPf2eDataDir();
const { packsDir } = pack.ok ? resolvePf2eDataDir() : {};
const derived = (path) => { const j = JSON.parse(readFileSync(`${packsDir}/${path}`, "utf8")); return j.system?.slug ?? (j.name ? sluggify(j.name) : null); };
const walk = (dir) => readdirSync(`${packsDir}/${dir}`, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(`${dir}/${e.name}`) : e.name.endsWith(".json") ? [`${dir}/${e.name}`] : []));

describe.skipIf(!pack.ok)("compared effect slugs equal the real pack's derived slug (#4020)", () => {
  it("the sluggify replica matches the one fact verified live", () => {
    expect(sluggify("Effect: Raise a Shield")).toBe("effect-raise-a-shield");
    expect(derived("equipment-effects/effect-raise-a-shield.json")).toBe("effect-raise-a-shield");
  });
  const rows = [
    ["Mountain Stance", MOUNTAIN_STANCE_EFFECT_SLUG, "feat-effects/stance-mountain-stance.json"],
    ["Monastic Archer Stance", MONASTIC_ARCHER_STANCE_SLUG, "feat-effects/stance-monastic-archer-stance.json"],
    ["Arcane Cascade", ARCANE_CASCADE_STANCE_SLUG, "feat-effects/stance-arcane-cascade.json"],
    ["Kinetic Aura", KINETIC_SLUGS.auraEffect, "feat-effects/effect-kinetic-aura.json"],
    ["Strategist Stance", STRATEGIST.effectSlug, "feat-effects/effect-strategist-stance.json"],
    ["Devrin's Cunning Stance", DEVRINS.effectSlug, "feat-effects/effect-devrins-cunning-stance.json"],
    ["Enter Spirit Trance", REVIEWED_EFFECT_NAMES["enter spirit trance"].slug, "feat-effects/effect-enter-spirit-trance.json"],
    ["Overflowing", REVIEWED_EFFECT_NAMES.overflowing.slug, "feat-effects/effect-overflowing.json"],
    ["Fresh Produce", FRESH_PRODUCE_EFFECT_SLUG, "feat-effects/effect-fresh-produce.json"],
    ["Inventive Offensive", INVENTIVE_OFFENSIVE_SLUG, "feat-effects/effect-inventive-offensive.json"],
    ["Spirit Guide Form", SPIRIT_GUIDE_EFFECT_SLUG, "feat-effects/effect-spirit-guide-form.json"],
    ["Battle Medicine Immunity", BATTLE_MEDICINE_IMMUNITY_SLUG, "feat-effects/effect-battle-medicine-immunity.json"],
    ["Cover", COVER_EFFECT_SLUG, "other-effects/effect-cover.json"],
    ["Rage", "effect-rage", "feat-effects/effect-rage.json"],
    ["Panache", "effect-panache", "feat-effects/effect-panache.json"],
  ];
  it.each(rows)("%s", (_n, compared, file) => { expect(compared).toBe(derived(file)); });

  it("every SELF_EFFECT_DENYLIST slug is the derived slug of a real pack feat or action", () => {
    const files = [...walk("feats"), ...walk("actions")];
    const slugs = new Set(files.filter((f) => !f.endsWith("_folders.json")).map(derived));
    expect([...SELF_EFFECT_DENYLIST].filter((s) => !slugs.has(s))).toEqual([]);
  });
});
