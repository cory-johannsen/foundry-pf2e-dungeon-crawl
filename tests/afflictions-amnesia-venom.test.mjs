import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, it, expect, vi } from "vitest";
import { requirePf2eDataDir } from "../tools/lib/pf2e-data-dir.mjs";
import { descriptionHash } from "../scripts/npc-prose-table.mjs";
import { loadAfflictionTable, resolveAfflictionForItem, resolveAffliction, applyExposure, findAfflictions, MODULE_ID } from "../scripts/afflictions.mjs";

// #3719: the three hash-pinned Amnesia Venom rows, pinned to the REAL pf2e 8.7.2 items (read from the pinned data checkout).
const PACKS = requirePf2eDataDir().packsDir;
const read = (f) => JSON.parse(readFileSync(join(PACKS, f), "utf8"));
const venomOf = (file) => read(file).items.find((i) => i.name === "Amnesia Venom");
const FILES = {
  thicket: "battlecry-bestiary/dezullon-thicket.json",
  dezullon: "pathfinder-monster-core/dezullon.json",
  zombie: "outlaws-of-alkenstar-bestiary/book-3-the-smoking-gun/disgorged-zombie.json",
  captured: "outlaws-of-alkenstar-bestiary/book-3-the-smoking-gun/captured-dezullon.json",
};
const item = (k) => venomOf(FILES[k]);
const html = (k) => item(k).system.description.value;
const fountainHtml = () => read("equipment/dezullon-fountain.json").system.description.value;
const raw = JSON.parse(readFileSync(new URL("../data/npc-afflictions.json", import.meta.url), "utf8"));
const table = loadAfflictionTable(raw, { hashOf: descriptionHash });
const SLUGS = ["amnesia-venom-dezullon-thicket", "amnesia-venom-dezullon", "amnesia-venom-dezullon-three-stage"];
const def = (slug) => table.entries.get(slug);
const conds = (d, i) => d.stages[i].conditions.map((c) => `${c.slug}${c.value ? ` ${c.value}` : ""}`).sort();
const resolve = (name, h) => resolveAfflictionForItem(name, h, table, descriptionHash);

describe("the rows are loaded and pinned to the real text", () => {
  it("none of the three is disabled; each is a mental poison, Fortitude, 6 rounds, every stage 1 round, no damage", () => {
    expect(table.disabled.filter((d) => SLUGS.includes(d.slug))).toEqual([]);
    for (const slug of SLUGS) {
      const d = def(slug);
      expect(d, slug).toBeTruthy();
      expect(d).toMatchObject({ name: "Amnesia Venom", traits: ["mental", "poison"], maxDuration: 36 });
      expect(d.save.type).toBe("fortitude");
      expect(d.stages.every((s) => s.duration === 6 && s.damage === undefined)).toBe(true);
    }
  });
  it("the Thicket row's reviewed text is the Thicket's own, level 15, DC 33, four stages", () => {
    const d = def(SLUGS[0]);
    expect(d.reviewed).toMatchObject({ book: "battlecry-bestiary", textHash: descriptionHash(html("thicket")), sourceText: html("thicket") });
    expect(d).toMatchObject({ level: 15, save: { type: "fortitude", dc: 33 } });
    expect(d.stages).toHaveLength(4);
  });
  it("the Dezullon row's reviewed text is the Dezullon's own, level 10, DC 29, four stages", () => {
    const d = def(SLUGS[1]);
    expect(d.reviewed).toMatchObject({ book: "pathfinder-monster-core", textHash: descriptionHash(html("dezullon")), sourceText: html("dezullon") });
    expect(d).toMatchObject({ level: 10, save: { type: "fortitude", dc: 29 } });
    expect(d.stages).toHaveLength(4);
  });
  it("the three-stage row's primary text is the Disgorged Zombie's (level 6); the captured dezullon's and the fountain's wordings are pinned alternates", () => {
    const d = def(SLUGS[2]);
    expect(d).toMatchObject({ level: 6, save: { type: "fortitude", dc: 29 } });
    expect(d.stages).toHaveLength(3);
    expect(d.reviewed).toMatchObject({ book: "outlaws-of-alkenstar-bestiary", textHash: descriptionHash(html("zombie")), sourceText: html("zombie") });
    const alts = d.reviewed.alternates;
    expect(alts).toHaveLength(2);
    expect(alts[0]).toMatchObject({ book: "outlaws-of-alkenstar-bestiary", textHash: descriptionHash(html("captured")), sourceText: html("captured") });
    expect(alts[1]).toMatchObject({ book: "equipment", textHash: descriptionHash(fountainHtml()), sourceText: fountainHtml() });
  });
  it("one changed word disables only that row (the whole-or-nothing refusal)", () => {
    for (const slug of SLUGS) {
      const changed = structuredClone(raw).map((e) => (e.slug === slug ? { ...e, reviewed: { ...e.reviewed, sourceText: e.reviewed.sourceText.replace("6 rounds", "7 rounds") } } : e));
      const off = loadAfflictionTable(changed, { hashOf: descriptionHash }).disabled.map((d) => d.slug);
      expect(off, slug).toContain(slug);
      expect(off.filter((s) => SLUGS.includes(s) && s !== slug)).toEqual([]);
    }
  });
  it("a changed alternate disables the three-stage row", () => {
    const changed = structuredClone(raw).map((e) => (e.slug === SLUGS[2] ? { ...e, reviewed: { ...e.reviewed, alternates: e.reviewed.alternates.map((a, i) => (i === 0 ? { ...a, sourceText: a.sourceText.replace("Stage 1", "Stage 9") } : a)) } } : e));
    expect(loadAfflictionTable(changed, { hashOf: descriptionHash }).disabled.map((d) => d.slug)).toContain(SLUGS[2]);
  });
});

describe("the stages", () => {
  it("Thicket: Clumsy 1; Clumsy 2; Confused, Off-Guard, Clumsy 3; the same as stage 3", () => {
    const d = def(SLUGS[0]);
    expect([0, 1, 2, 3].map((i) => conds(d, i))).toEqual([["clumsy 1"], ["clumsy 2"], ["clumsy 3", "confused", "off-guard"], ["clumsy 3", "confused", "off-guard"]]);
  });
  it("Dezullon: Off-Guard; Off-Guard + Clumsy 1; Confused, Off-Guard, Clumsy 2; the same as stage 3", () => {
    const d = def(SLUGS[1]);
    expect([0, 1, 2, 3].map((i) => conds(d, i))).toEqual([["off-guard"], ["clumsy 1", "off-guard"], ["clumsy 2", "confused", "off-guard"], ["clumsy 2", "confused", "off-guard"]]);
  });
  it("three-stage: the Dezullon's stages 1 to 3 only", () => {
    const d = def(SLUGS[2]);
    expect([0, 1, 2].map((i) => conds(d, i))).toEqual([["off-guard"], ["clumsy 1", "off-guard"], ["clumsy 2", "confused", "off-guard"]]);
    expect(d.stages.map((s) => s.text).join(" ")).not.toMatch(/forget/);
  });
  it("stage 4 keeps 'permanently forget the last hour' in its text for the GM (no new field)", () => {
    for (const slug of SLUGS.slice(0, 2)) {
      const s = def(slug).stages[3];
      expect(s.text).toMatch(/permanently forget the last hour/);
      expect(Object.keys(s).sort()).toEqual(["conditions", "duration", "text"]);
    }
  });
  it("the off-guard slug is the v8.7.2 one", () => {
    for (const slug of SLUGS) for (const s of def(slug).stages) for (const c of s.conditions) expect(c.slug).not.toBe("flat-footed");
  });
});

describe("which row each real item resolves to", () => {
  it("each real item resolves by hash to its own row; the Dezullon never resolves to the Thicket (DC 33)", () => {
    expect(resolve("Amnesia Venom", html("thicket")).slug).toBe(SLUGS[0]);
    expect(resolve("Amnesia Venom", html("dezullon")).slug).toBe(SLUGS[1]);
    expect(resolve("Amnesia Venom", html("zombie")).slug).toBe(SLUGS[2]);
    expect(resolve("Amnesia Venom", html("captured")).slug).toBe(SLUGS[2]);
    expect(resolve("Amnesia Venom", fountainHtml()).slug).toBe(SLUGS[2]);
  });
  it("a bare name is ambiguous (three rows) and resolves to nothing: a wrong DC is worse than none", () => {
    expect(resolveAffliction("Amnesia Venom", table)).toBeNull();
    expect(resolve("Amnesia Venom", "<p>something else</p>")).toBeNull();
  });
});

describe("applyExposure", () => {
  function setup({ immunities = [], source = "thicket", degree = "failure" } = {}) {
    const actor = {
      name: "Victim", uuid: "Actor.v", items: [], system: { attributes: { immunities } },
      get itemTypes() { return { effect: actor.items.filter((i) => i.type === "effect") }; },
      createEmbeddedDocuments: vi.fn(async (_t, docs) => {
        const made = docs.map((d) => ({ id: "e1", name: d.name, type: "effect", flags: structuredClone(d.flags ?? {}), system: structuredClone(d.system ?? {}), update: vi.fn(async (u) => { for (const [k, v] of Object.entries(u)) if (k.startsWith("flags.")) { const [, m, key] = k.split("."); made[0].flags[m] ??= {}; made[0].flags[m][key] = structuredClone(v); } }) }));
        actor.items.push(...made);
        return made;
      }),
      deleteEmbeddedDocuments: vi.fn(async () => {}),
    };
    const applied = [];
    const posts = [];
    const deps = { table, hashOf: descriptionHash, worldTime: () => 1000, round: () => 2, rollSave: vi.fn(async () => degree), applyCondition: vi.fn(async (_t, c) => { applied.push(c); return true; }), removeCondition: vi.fn(async () => {}), applyDamage: vi.fn(async () => {}), post: vi.fn(async (h) => { posts.push(h); }), whisper: vi.fn(async () => {}) };
    const real = item(source);
    const ctx = { combatant: { name: "Thicket", token: { id: "src" }, actor: { items: [real] } }, item: real, target: { name: "Victim", actor, token: { id: "t1" } }, afflictions: deps };
    return { actor, deps, applied, posts, ctx };
  }
  const expose = { kind: "expose", affliction: "Amnesia Venom", source: "sourceItem", saveOnExposure: true };
  it("the Thicket's venom rolls the Fortitude DC 33 save on exposure and applies stage 1's Clumsy 1 on a failure", async () => {
    const { actor, deps, applied, ctx } = setup();
    await applyExposure(ctx, expose);
    expect(deps.rollSave).toHaveBeenCalled();
    expect(JSON.stringify(deps.rollSave.mock.calls[0])).toMatch(/33/);
    expect(findAfflictions(actor)[0].flags[MODULE_ID].affliction).toMatchObject({ slug: SLUGS[0], stage: 1 });
    expect(applied.map((c) => `${c.slug} ${c.value}`)).toContain("clumsy 1");
  });
  it("the Dezullon's own venom uses the DC 29 row, not the Thicket's", async () => {
    const { actor, deps, ctx } = setup({ source: "dezullon" });
    await applyExposure(ctx, expose);
    expect(JSON.stringify(deps.rollSave.mock.calls[0])).toMatch(/29/);
    expect(findAfflictions(actor)[0].flags[MODULE_ID].affliction.slug).toBe(SLUGS[1]);
  });
  it("a mental-immune and a poison-immune target are skipped", async () => {
    for (const type of ["mental", "poison"]) {
      const { actor, ctx, posts } = setup({ immunities: [{ type }] });
      expect(await applyExposure(ctx, expose)).toMatch(/unaffected/);
      expect(actor.createEmbeddedDocuments).not.toHaveBeenCalled();
      expect(posts.join()).toMatch(/immune/);
    }
  });
});
