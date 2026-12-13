import { describe, it, expect } from "vitest";
import { readFileSync, readdirSync } from "node:fs";
import path from "node:path";
import { checkPf2eDataDir } from "../tools/lib/pf2e-data-dir.mjs";
import { descriptionHash } from "../scripts/npc-prose-table.mjs";
import { validateTriggerTable } from "../scripts/npc-trigger-abilities.mjs";

// #2166: Imperious Aura's reviewed `stances` list, pinned against the real pf2e 8.7.2 pack (skipped without ~/pf2e-data).
const data = checkPf2eDataDir();
const table = validateTriggerTable(JSON.parse(readFileSync(new URL("../data/npc-trigger-abilities.json", import.meta.url), "utf8"))).entries;
const entry = table.find((e) => e.key === "imperious-aura|kineticist");
const plain = (html) => String(html ?? "").replace(/<[^>]+>/g, " ").replace(/\s+/g, " ");

function kineticistFeats(packsDir) {
  const root = path.join(packsDir, "feats", "class", "kineticist");
  const out = [];
  for (const level of readdirSync(root)) {
    for (const file of readdirSync(path.join(root, level))) {
      if (file.endsWith(".json")) out.push({ slug: file.replace(/\.json$/, ""), json: JSON.parse(readFileSync(path.join(root, level, file), "utf8")) });
    }
  }
  return out;
}

describe.skipIf(!data.ok)("Imperious Aura's reviewed stance list against the pack (#2166)", () => {
  const feats = data.ok ? kineticistFeats(data.packsDir) : [];
  const stanceImpulses = feats.filter((f) => f.json.system.traits.value.includes("stance") && f.json.system.traits.value.includes("impulse"));
  const namingAura = stanceImpulses.filter((f) => /kinetic aura/i.test(plain(f.json.system.description.value)));

  it("is pinned to the 8.7.2 text of Imperious Aura (kineticist 16, free, Trigger: your turn begins)", () => {
    const aura = feats.find((f) => f.slug === "imperious-aura");
    expect(aura.json.system.actionType.value).toBe("free");
    expect(aura.json.system.level.value).toBe(16);
    expect(plain(aura.json.system.description.value)).toContain("Trigger Your turn begins.");
    expect(plain(aura.json.system.description.value)).toContain("Use a stance impulse that affects your kinetic aura");
    expect(entry).toBeTruthy();
    expect(descriptionHash(aura.json.system.description.value)).toBe(entry.descriptionHash);
    expect(entry.name).toBe(aura.json.name);
    expect(entry.trigger).toBe("turnStart");
  });
  it("lists exactly the stance impulses whose text names the kinetic aura and that carry a runnable selfEffect", () => {
    const expected = namingAura.filter((f) => f.json.system.selfEffect?.uuid).map((f) => f.slug).sort();
    expect(expected.length).toBeGreaterThan(10);
    expect([...entry.stances].sort()).toEqual(expected);
  });
  it("every listed slug is a real stance impulse of the pack (both traits, text names the kinetic aura, has a selfEffect)", () => {
    for (const slug of entry.stances) {
      const f = stanceImpulses.find((x) => x.slug === slug);
      expect(f, slug).toBeTruthy();
      expect(/kinetic aura/i.test(plain(f.json.system.description.value)), slug).toBe(true);
      expect(f.json.system.selfEffect?.uuid, slug).toBeTruthy();
    }
  });
  it("leaves out the stances that do not name the kinetic aura or cannot run (Assume Earth's Mantle, Drowning Mist)", () => {
    for (const slug of ["assume-earths-mantle", "drowning-mist"]) {
      expect(entry.stances, slug).not.toContain(slug);
      const f = stanceImpulses.find((x) => x.slug === slug);
      expect(f, slug).toBeTruthy();
      expect(namingAura.includes(f) && f.json.system.selfEffect?.uuid, slug).toBeFalsy();
    }
  });
});
