import { describe, it, expect, vi } from "vitest";
import { readFileSync } from "node:fs";
import { generateFromJournal } from "../scripts/journal-encounter.mjs";
import { prefillForces } from "../scripts/encounter-forces-dialog.mjs";

// #2406/#2407 wiring: a live-shaped journal entry (ProseMirror HTML, one <p> per line) with the spec's example plus a tag, run
// through generateFromJournal with a stubbed API and builder; the builder's own prefill step then yields the initial forces.
const ix = (name, level) => ({ pack: "pf2e.bestiary", id: `id-${name.toLowerCase().replace(/\W+/g, "-")}`, name, level });
const INDEX = [ix("Troll", 5), ix("Bandit Captain", 3), ix("Ruffian", 1), ix("Elf Scout", 2), ix("Wolf", 1)];
const LINES = [
  "Environment: forest", "Boss: no", "Difficulty: moderate", "Traits: giant", "Creatures: Troll x2, Wolf (ally)",
  "Force: Bandits", "Traits: humanoid", "Creatures: Bandit Captain, Ruffian x3", "Hostility: all",
  "Force: Hunters", "Creatures: Elf Scout (ally)", "Allied: yes",
];
const html = `<h2>The camp</h2><p>The guild posts a job to clear the camp before the harvest begins.</p><p><strong>Encounter:</strong></p>${LINES.map((l) => `<p>${l}</p>`).join("")}`;

async function opened() {
  const generateEncounter = vi.fn(async () => {});
  const deps = {
    notify: { info: vi.fn(), warn: vi.fn() }, generateEncounter, getSetting: () => "", fetchImpl: vi.fn(),
    listTraits: async () => ["giant", "humanoid"], localize: (k) => ({ "PF2EDC.JournalEncounter.AutoForceAllies": "Allies" })[k] ?? k, format: (k, d) => `${k}|${JSON.stringify(d)}`,
    api: async () => ({ findCreatures: async ({ namePattern }) => INDEX.filter((c) => new RegExp(namePattern, "i").test(c.name)), findItems: async () => [] }),
    resolveUuid: async () => null,
  };
  await generateFromJournal({ document: { name: "Camp", pages: [{ type: "text", sort: 0, text: { content: html } }] }, pageIndex: 0 }, deps);
  return { deps, arg: generateEncounter.mock.calls[0][0] };
}

describe("journal entry -> Generate Encounter builder (#2406, #2407)", () => {
  it("the builder opens with force 1, Bandits, Hunters and the shared Allies force, each with its pinned creatures", async () => {
    const { deps, arg } = await opened();
    expect(deps.notify.warn).not.toHaveBeenCalled();
    const forces = prefillForces(arg.prefill);
    expect(forces.map((f) => f.name)).toEqual(["", "Bandits", "Hunters", "Allies"]);
    expect(forces.map((f) => f.id)).toEqual(["f1", "f2", "f3", "f4"]);
    expect(forces.map((f) => f.share)).toEqual([25, 25, 25, 25]);
    expect(forces[0].filters.traits).toEqual(["giant"]);
    expect(forces[0].pinned.map((p) => [p.name, p.count])).toEqual([["Troll", 2]]);
    expect(forces[1]).toMatchObject({ hostility: "all", filters: { traits: ["humanoid"] } });
    expect("allied" in forces[1]).toBe(false);
    expect(forces[1].pinned.map((p) => [p.name, p.count])).toEqual([["Bandit Captain", 1], ["Ruffian", 3]]);
    expect(forces[2]).toMatchObject({ allied: true, hostility: "players" });
    expect(forces[2].pinned.map((p) => p.name)).toEqual(["Elf Scout"]);
    expect(forces[3]).toMatchObject({ allied: true, hostility: "players" });
    expect(forces[3].pinned.map((p) => p.name)).toEqual(["Wolf"]);
  });
  it("the flat block still gives a one-force builder", async () => {
    const generateEncounter = vi.fn(async () => {});
    const flat = `<p>The guild posts a job to clear the camp before the harvest begins.</p><p>Encounter:</p>${LINES.slice(0, 5).filter((l) => !/Wolf/.test(l)).map((l) => `<p>${l}</p>`).join("")}<p>Creatures: Troll x2</p>`;
    await generateFromJournal({ document: { name: "Camp", pages: [{ type: "text", sort: 0, text: { content: flat } }] }, pageIndex: 0 }, {
      notify: { warn: vi.fn() }, generateEncounter, getSetting: () => "", listTraits: async () => ["giant"], localize: (k) => k, format: (k) => k,
      api: async () => ({ findCreatures: async ({ namePattern }) => INDEX.filter((c) => new RegExp(namePattern, "i").test(c.name)), findItems: async () => [] }), resolveUuid: async () => null,
    });
    expect(prefillForces(generateEncounter.mock.calls[0][0].prefill)).toHaveLength(1);
  });
  it("every lang key the forces module and the flow use exists in lang/en.json, and the file is in the architecture GROUPS", () => {
    const read = (f) => readFileSync(new URL(`../${f}`, import.meta.url), "utf8");
    const lang = JSON.parse(read("lang/en.json"));
    const keys = [...read("scripts/journal-encounter-forces.mjs").matchAll(/\$\{L\}(\w+)/g)].map((m) => `PF2EDC.JournalEncounter.${m[1]}`);
    expect(keys.length).toBeGreaterThan(10);
    for (const k of new Set(keys)) expect(lang[k], k).toBeTruthy();
    expect(lang["PF2EDC.JournalEncounter.AutoForceAllies"]).toBe("Allies");
    expect(lang["PF2EDC.JournalEncounter.AutoForceHostiles"]).toBe("Hostiles");
    expect(read("tools/generate-architecture-graph.mjs")).toContain('"scripts/journal-encounter-forces.mjs"');
  });
  it("the entry's traits are listed once for the whole block", async () => {
    const listTraits = vi.fn(async () => ["giant", "humanoid"]);
    const deps = { notify: { warn: vi.fn() }, generateEncounter: vi.fn(async () => {}), getSetting: () => "", listTraits, localize: (k) => k, format: (k) => k,
      api: async () => ({ findCreatures: async () => [], findItems: async () => [] }), resolveUuid: async () => null };
    await generateFromJournal({ document: { name: "Camp", pages: [{ type: "text", sort: 0, text: { content: html } }] }, pageIndex: 0 }, deps);
    expect(listTraits).toHaveBeenCalledTimes(1);
  });
  it("the dialog builds its initial forces through prefillForces (source-text pin)", () => {
    const src = readFileSync(new URL("../scripts/encounter-forces-dialog.mjs", import.meta.url), "utf8");
    expect(src).toMatch(/let forces = prefillForces\(prefill\);/);
    expect(src).toMatch(/let nextIndex = forces\.length;/);
  });
});
