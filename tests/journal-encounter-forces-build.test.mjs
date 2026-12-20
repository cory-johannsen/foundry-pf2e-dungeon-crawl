import { describe, it, expect, vi } from "vitest";
import { resolveCreatures } from "../scripts/journal-encounter-block.mjs";
import { splitForceSections, buildBlockForces } from "../scripts/journal-encounter-forces.mjs";

// #2406/#2407. Creature index entries carry the live shape `api.findCreatures` returns: { pack, id, name, level }.
const entry = (name, level = 1) => ({ pack: "pf2e.bestiary", id: `id-${name.toLowerCase().replace(/\W+/g, "-")}`, name, level });
const NAMES = ["Troll", "Bandit Captain", "Ruffian", "Elf Scout", "Wolf", "Orc", ...Array.from({ length: 12 }, (_, i) => `Imp ${i + 1}`)];
const INDEX = NAMES.map((n) => entry(n));
const api = () => ({ findCreatures: vi.fn(async ({ namePattern }) => INDEX.filter((c) => new RegExp(namePattern, "i").test(c.name))) });
const KNOWN = ["humanoid", "undead", "fire"];
const lang = { "PF2EDC.JournalEncounter.AutoForceAllies": "Allies*", "PF2EDC.JournalEncounter.AutoForceHostiles": "Hostiles*", "PF2EDC.JournalEncounter.BlockFromEntry": "from the entry" };
const localize = (k) => lang[k] ?? k;
const format = (k, d) => `${k}|${JSON.stringify(d)}`;
const run = (top, lines, over = {}) => {
  const { sections } = splitForceSections(lines);
  const a = over.api ?? api();
  return buildBlockForces(top, sections, { resolveCreatures: (l) => resolveCreatures(l, a), knownTraits: KNOWN, localize, format, ...over });
};
const names = (pins) => pins.map((p) => `${p.name}${p.count > 1 ? ` x${p.count}` : ""}`);
const SPEC = ["Force: Bandits", "Traits: humanoid", "Creatures: Bandit Captain, Ruffian x3", "Hostility: all", "Force: Hunters", "Creatures: Elf Scout (ally)", "Allied: yes"];

describe("buildBlockForces: forces from sections", () => {
  it("the spec example: force 1's pins, then Bandits (hostility all) and Hunters (allied)", async () => {
    const out = await run("Troll x2", SPEC);
    expect(names(out.first.pins)).toEqual(["Troll x2"]);
    expect(out.forces).toHaveLength(2);
    expect(out.forces[0]).toMatchObject({ name: "Bandits", hostility: "all", allied: false, filters: { traits: ["humanoid"], excludeTraits: [] } });
    expect(names(out.forces[0].pins)).toEqual(["Bandit Captain", "Ruffian x3"]);
    expect(out.forces[1]).toMatchObject({ name: "Hunters", hostility: "players", allied: true });
    expect(names(out.forces[1].pins)).toEqual(["Elf Scout"]);
    expect(out.problems).toEqual([]);
  });
  it("a flat block (no sections, no tags) gives force 1's pins and nothing else", async () => {
    const out = await run("Troll x2, Wolf", []);
    expect(names(out.first.pins)).toEqual(["Troll x2", "Wolf"]);
    expect(out.forces).toEqual([]);
    expect(out.problems).toEqual([]);
  });
  it("each extra field set by the block carries the entry reason", async () => {
    const out = await run("", SPEC);
    expect(out.reasons.length).toBeGreaterThan(0);
    expect(out.reasons.every((r) => r.reason === "from the entry")).toBe(true);
    expect(JSON.stringify(out.reasons)).toContain("Bandits");
    expect(JSON.stringify(out.reasons)).toContain("humanoid");
  });
  it("Exclude is validated and kept per section", async () => {
    const out = await run("", ["Force: A", "Exclude: undead", "Creatures: Wolf"]);
    expect(out.forces[0].filters.excludeTraits).toEqual(["undead"]);
  });
});

describe("buildBlockForces: (ally) and (hostile) tags", () => {
  it("a differing tag moves the creature to the shared Allies force; the tag never reaches the lookup", async () => {
    const a = api();
    const out = await run("", ["Force: Bandits", "Creatures: Ruffian x3 (ally), Wolf"], { api: a });
    expect(out.forces.map((f) => f.name)).toEqual(["Bandits", "Allies*"]);
    expect(names(out.forces[0].pins)).toEqual(["Wolf"]);
    expect(out.forces[1]).toMatchObject({ allied: true, hostility: "players" });
    expect(names(out.forces[1].pins)).toEqual(["Ruffian x3"]);
    expect(a.findCreatures.mock.calls.every(([q]) => !/ally|hostile/i.test(q.namePattern))).toBe(true);
  });
  it("one auto force per side, shared by every section and the top block", async () => {
    const out = await run("Orc (ally)", ["Force: A", "Creatures: Wolf (ally), Bandit Captain", "Force: B", "Creatures: Ruffian (ally), Elf Scout", "Allied: yes", "Force: C", "Creatures: Troll (hostile), Imp 5", "Allied: yes", "Force: D", "Creatures: Imp 1 (hostile), Imp 2"]);
    expect(out.forces.filter((f) => f.name === "Allies*")).toHaveLength(1);
    expect(out.forces.filter((f) => f.name === "Hostiles*")).toHaveLength(1);
    expect(out.first.pins).toEqual([]);
    const allies = out.forces.find((f) => f.name === "Allies*");
    expect(names(allies.pins)).toEqual(["Orc", "Wolf"]);
    const hostiles = out.forces.find((f) => f.name === "Hostiles*");
    expect(hostiles.allied).toBe(false);
    expect(names(hostiles.pins)).toEqual(["Troll"]); // D is not allied, so its (hostile) Imp 1 matches and stays
    expect(names(out.forces.find((f) => f.name === "D").pins)).toEqual(["Imp 1", "Imp 2"]);
    // the auto forces come after the sections
    expect(out.forces.map((f) => f.name)).toEqual(["A", "B", "C", "D", "Allies*", "Hostiles*"]);
  });
  it("a matching tag changes nothing: (hostile) in a non-allied force, (ally) in an allied one, (hostile) on force 1", async () => {
    const out = await run("Orc (hostile)", ["Force: A", "Creatures: Wolf (hostile)", "Force: B", "Creatures: Elf Scout (ally)", "Allied: yes"]);
    expect(out.forces.map((f) => f.name)).toEqual(["A", "B"]);
    expect(names(out.first.pins)).toEqual(["Orc"]);
    expect(names(out.forces[0].pins)).toEqual(["Wolf"]);
    expect(names(out.forces[1].pins)).toEqual(["Elf Scout"]);
  });
  it("(ally) on force 1 goes to Allies; the tag is case-insensitive and may follow a count marker", async () => {
    const out = await run("Elf Scout x2 (Ally), Troll", []);
    expect(names(out.first.pins)).toEqual(["Troll"]);
    expect(out.forces.map((f) => f.name)).toEqual(["Allies*"]);
    expect(names(out.forces[0].pins)).toEqual(["Elf Scout x2"]);
  });
  it("(hostile) in an allied section goes to Hostiles (not allied)", async () => {
    const out = await run("", ["Force: Hunters", "Creatures: Elf Scout, Wolf (hostile)", "Allied: yes"]);
    expect(out.forces.map((f) => f.name)).toEqual(["Hunters", "Hostiles*"]);
    expect(out.forces[1].allied).toBe(false);
    expect(names(out.forces[1].pins)).toEqual(["Wolf"]);
  });
  it("a section whose creatures all moved out is dropped with a moved-to notice, not an empty-force one", async () => {
    const out = await run("", ["Force: Scouts", "Creatures: Elf Scout (ally)"]);
    expect(out.forces.map((f) => f.name)).toEqual(["Allies*"]);
    expect(out.problems).toHaveLength(1);
    expect(out.problems[0]).toContain("ProblemForceMoved");
    expect(out.problems[0]).toContain("Scouts");
    expect(out.problems[0]).toContain("Allies*");
    expect(out.problems.join(" ")).not.toContain("ProblemEmptyForce");
  });
});

describe("buildBlockForces: validation (notices, never fatal)", () => {
  it("a repeated force name (any case) drops the later section", async () => {
    const out = await run("", ["Force: Bandits", "Creatures: Wolf", "Force: BANDITS", "Creatures: Troll"]);
    expect(out.forces.map((f) => f.name)).toEqual(["Bandits"]);
    expect(names(out.forces[0].pins)).toEqual(["Wolf"]);
    expect(out.problems.join(" ")).toContain("ProblemRepeatedForce");
    expect(out.problems.join(" ")).toContain("BANDITS");
  });
  it("a section named like an auto force is a repeated name", async () => {
    const out = await run("", ["Force: allies*", "Creatures: Wolf"]);
    expect(out.forces).toEqual([]);
    expect(out.problems.join(" ")).toContain("ProblemRepeatedForce");
  });
  it("an empty section is dropped with a notice", async () => {
    const out = await run("", ["Force: Ghosts", "Hostility: all", "Force: Real", "Creatures: Wolf"]);
    expect(out.forces.map((f) => f.name)).toEqual(["Real"]);
    expect(out.problems.join(" ")).toContain("ProblemEmptyForce");
    expect(out.problems.join(" ")).toContain("Ghosts");
  });
  it("an unknown key and an encounter-wide key in a section are listed; their values are not used", async () => {
    const out = await run("", ["Force: A", "Creatures: Wolf", "Foo: bar", "Difficulty: extreme", "Loot: Torch"]);
    const text = out.problems.join(" ");
    expect(text).toContain("ProblemSectionKey");
    expect(text).toContain("Foo");
    expect(text).toContain("ProblemSectionIgnored");
    expect(text).toContain("Difficulty");
    expect(text).toContain("Loot");
    expect(out.forces).toHaveLength(1);
  });
  it("an unknown Hostility or Allied value is a notice and the default is used", async () => {
    const out = await run("", ["Force: A", "Creatures: Wolf", "Hostility: everyone", "Allied: maybe"]);
    expect(out.forces[0]).toMatchObject({ hostility: "players", allied: false });
    const text = out.problems.join(" ");
    expect(text).toContain("everyone");
    expect(text).toContain("maybe");
  });
  it("values are read case-insensitively (Hostility: ALL, Allied: Yes)", async () => {
    const out = await run("", ["Force: A", "Creatures: Wolf", "Hostility: ALL", "Allied: Yes"]);
    expect(out.forces[0]).toMatchObject({ hostility: "all", allied: true });
    expect(out.problems).toEqual([]);
  });
  it("an unknown trait is a notice, dropped from the force; a trait in both lists is dropped from both", async () => {
    const out = await run("", ["Force: A", "Traits: humanoid, fluffy, fire", "Exclude: fire", "Creatures: Wolf"]);
    expect(out.forces[0].filters).toEqual({ traits: ["humanoid"], excludeTraits: [] });
    const text = out.problems.join(" ");
    expect(text).toContain("fluffy");
    expect(text).toContain("fire");
  });
  it("a creature not found is a notice naming the force; the rest stay", async () => {
    const out = await run("", ["Force: A", "Creatures: Dragon, Wolf"]);
    expect(names(out.forces[0].pins)).toEqual(["Wolf"]);
    expect(out.problems.join(" ")).toContain("Dragon");
    expect(out.problems.join(" ")).toContain("ProblemForceMissing");
  });
  it("the pin cap is per force: 11 distinct creatures in one section keep 10 and list the 11th; force 1 has its own 10", async () => {
    const eleven = Array.from({ length: 11 }, (_, i) => `Imp ${i + 1}`).join(", ");
    const out = await run("Troll, Wolf, Orc", ["Force: Imps", `Creatures: ${eleven}`]);
    expect(out.forces[0].pins).toHaveLength(10);
    expect(out.problems.join(" ")).toContain("ProblemForceOverCap");
    expect(out.problems.join(" ")).toContain("Imp 11");
    expect(out.first.pins).toHaveLength(3);
    expect(out.first.overCap).toEqual([]);
  });
  it("force 1's missing and over-cap names come back raw for the existing notice strings", async () => {
    const out = await run("Dragon, Troll", []);
    expect(out.first.missing).toEqual(["Dragon"]);
    expect(names(out.first.pins)).toEqual(["Troll"]);
  });
  it("never throws: a section whose lookup throws is dropped with a notice, the others stay", async () => {
    let n = 0;
    const out = await run("Troll", ["Force: A", "Creatures: Wolf", "Force: B", "Creatures: Orc"], {
      resolveCreatures: async (l) => { if (++n === 2) throw new Error("boom"); return resolveCreatures(l, api()); },
    });
    expect(out.forces.map((f) => f.name)).toEqual(["B"]);
    expect(out.problems.join(" ")).toContain("ProblemForceUnreadable");
  });
  it("never throws on junk input", async () => {
    await expect(buildBlockForces(undefined, undefined, undefined)).resolves.toMatchObject({ forces: [], problems: [] });
    await expect(buildBlockForces(null, [null, { name: "X" }, { lines: [1] }], { resolveCreatures: async () => ({ pins: [], missing: [], overCap: [] }) })).resolves.toBeTruthy();
  });
});
