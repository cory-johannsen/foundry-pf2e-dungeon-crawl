// #3225: tools/gen-npc-self-slice.mjs regenerates tests/fixtures/npc-self-ability-slice.json from the pinned
// pf2e packs. The pure core (selection, link conversion, dedup, attribution, shaping, ordering, rendering) is
// tested here on small real-shaped docs; the ratchet at the end checks the committed slice equals a regeneration.
// Regenerate with `node tools/gen-npc-self-slice.mjs`, never by hand.
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { readFileSync, mkdtempSync, rmSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { checkPf2eDataDir } from "../tools/lib/pf2e-data-dir.mjs";
import {
  isSlicePack, isActiveAction, selectsSelf, convertLinks, buildSlice, renderSlice, loadCandidates, SLICE_SOURCE, SLICE_ACTOR_TYPES,
} from "../tools/gen-npc-self-slice.mjs";

const SLICE_URL = new URL("./fixtures/npc-self-ability-slice.json", import.meta.url);
const text = readFileSync(SLICE_URL, "utf8");
const committed = JSON.parse(text);

const act = (name, description, over = {}) => ({
  _id: `id-${name}`, type: "action", name,
  system: { actionType: { value: "action" }, actions: { value: 1 }, traits: { value: ["manipulate"] }, frequency: null, selfEffect: null, description: { value: description }, rules: [], ...over },
});
const cand = (pack, actor, item) => ({ pack, actor, item });

describe("isSlicePack", () => {
  it("takes every *-bestiary pack (also -2 / -3), the Monster Core, NPC Core and gallery packs, nothing else", () => {
    for (const n of ["lost-omens-bestiary", "pathfinder-bestiary-2", "pathfinder-bestiary-3", "pathfinder-monster-core", "pathfinder-monster-core-2", "pathfinder-npc-core", "npc-gallery"]) expect(isSlicePack(n), n).toBe(true);
    for (const n of ["bestiary-effects", "bestiary-ability-glossary-srd", "actions", "pathfinder-dark-archive", "feats", "pathfinder-monster-core-3"]) expect(isSlicePack(n), n).toBe(false);
  });
});

describe("SLICE_ACTOR_TYPES", () => {
  it("npc and hazard actors (a crowd is a hazard in 8.7.2), not characters, vehicles or armies", () => {
    expect([...SLICE_ACTOR_TYPES].sort()).toEqual(["hazard", "npc"]);
  });
});

describe("isActiveAction", () => {
  const mk = (t, n, type = "action") => ({ type, system: { actionType: { value: t }, actions: { value: n } } });
  it("1-3 actions and free actions are active; passive, reaction, zero and four are not", () => {
    expect(isActiveAction(mk("action", 1))).toBe(true);
    expect(isActiveAction(mk("action", 3))).toBe(true);
    expect(isActiveAction(mk("free", null))).toBe(true);
    expect(isActiveAction(mk("passive", null))).toBe(false);
    expect(isActiveAction(mk("reaction", null))).toBe(false);
    expect(isActiveAction(mk("action", 4))).toBe(false);
    expect(isActiveAction(mk("action", null))).toBe(false);
    expect(isActiveAction(mk("action", 1, "melee"))).toBe(false);
  });
});

describe("selectsSelf: a selfEffect, a linked effect item in the text, or a healing enricher", () => {
  it("each of the three selects; plain text does not", () => {
    expect(selectsSelf(act("A", "<p>x</p>", { selfEffect: { name: "Effect: A", uuid: "Compendium.pf2e.bestiary-effects.Item.abc" } }))).toBe(true);
    expect(selectsSelf(act("B", "<p>@UUID[Compendium.pf2e.bestiary-effects.Item.Yqq4AkZ9lrm4CcID]{Effect: B}</p>"))).toBe(true);
    expect(selectsSelf(act("B2", "<p>@UUID[Compendium.pf2e.feat-effects.Item.Effect: Rage]</p>"))).toBe(true);
    expect(selectsSelf(act("C", "<p>regains @Damage[4d6[healing]] Hit Points</p>"))).toBe(true);
    expect(selectsSelf(act("D", "<p>@UUID[Compendium.pf2e.conditionitems.Item.Fatigued] and nothing else</p>"))).toBe(false);
    expect(selectsSelf(act("E", "<p>deals @Damage[4d6[fire]]</p>"))).toBe(false);
  });
});

describe("convertLinks (pf2e JSON source form -> compiled id form)", () => {
  const ids = { "Compendium.pf2e.conditionitems.Item.Fatigued": "HL2l2VRSaQHu9lUw", "Compendium.pf2e.bestiary-effects.Item.Effect: Battle Cry": "Yqq4AkZ9lrm4CcID" };
  const resolve = (u) => (ids[u] ? { uuid: u.replace(/[^.]+$/, ids[u]), name: u.split(".").pop() } : null);
  it("a name link gets its id and, without a label, the name as label; a label is kept", () => {
    expect(convertLinks("<p>@UUID[Compendium.pf2e.conditionitems.Item.Fatigued] and @UUID[Compendium.pf2e.conditionitems.Item.Fatigued]{Fatigued 2}</p>", resolve))
      .toBe("<p>@UUID[Compendium.pf2e.conditionitems.Item.HL2l2VRSaQHu9lUw]{Fatigued} and @UUID[Compendium.pf2e.conditionitems.Item.HL2l2VRSaQHu9lUw]{Fatigued 2}</p>");
  });
  it("an id link (the compiled form), an unresolvable link and non-UUID enrichers pass through unchanged", () => {
    const t = "<p>@UUID[Compendium.pf2e.conditionitems.Item.HL2l2VRSaQHu9lUw]{Fatigued} @UUID[Compendium.pf2e.spells-srd.Item.Nope] @Damage[1d6[healing]] @Template[emanation|distance:60]{60 feet}</p>";
    expect(convertLinks(t, resolve)).toBe(t);
    expect(convertLinks(t, null)).toBe(t);
  });
});

describe("buildSlice", () => {
  const D1 = "<p>The orc regains @Damage[4d6[healing]] Hit Points.</p>";
  const D2 = "<p>@UUID[Compendium.pf2e.bestiary-effects.Item.Yqq4AkZ9lrm4CcID]{Effect: Battle Cry}</p>";
  const rows = () => [
    cand("pack-b-bestiary", "Zed", act("Heal", D1)),
    cand("pack-a-bestiary", "Orc", act("Heal", D1)), // same (name, description): one row, the first by pack order
    cand("pack-a-bestiary", "Orc", act("Battle Cry", D2)),
    cand("pack-a-bestiary", "Orc", act("Strike", "<p>no</p>")), // not selected
    cand("pack-a-bestiary", "Orc", act("Reactive", D1, { actionType: { value: "reaction" }, actions: { value: null } })), // not active
    cand("pack-a-bestiary", "Orc", act("Passive", D1, { actionType: { value: "passive" }, actions: { value: null } })),
  ];
  it("keeps selected active actions, dedups by (name, description), orders by pack file then actor|name", () => {
    const { entries } = buildSlice(rows(), {});
    expect(entries.map((e) => `${e.pack}/${e.actor}/${e.name}`)).toEqual(["pack-a-bestiary/Orc/Battle Cry", "pack-a-bestiary/Orc/Heal"]);
    expect(entries.every((e) => e.expected === null)).toBe(true);
  });
  it("shapes the item: type, name and the fixed system fields in the committed key order, no rules by default", () => {
    const [e] = buildSlice(rows(), {}).entries;
    expect(Object.keys(e)).toEqual(["pack", "actor", "name", "item", "expected"]);
    expect(Object.keys(e.item)).toEqual(["type", "name", "system"]);
    expect(Object.keys(e.item.system)).toEqual(["actionType", "actions", "traits", "frequency", "selfEffect", "description"]);
    expect(e.item.system.traits).toEqual({ value: ["manipulate"] });
  });
  it("is deterministic: any input order gives the same output, byte for byte", () => {
    const a = renderSlice(buildSlice(rows(), {}));
    expect(renderSlice(buildSlice([...rows()].reverse(), {}))).toBe(a);
    expect(renderSlice(buildSlice(rows(), {}))).toBe(a);
  });
  it("a base row keeps its attribution, its expected and (for a row that had them) its rules", () => {
    const base = { entries: [{ pack: "pack-b-bestiary", actor: "Zed", name: "Heal", item: { type: "action", name: "Heal", system: { description: { value: D1 }, rules: [{ key: "x" }] } }, expected: "selfHeal" }] };
    const { entries, report } = buildSlice(rows(), base);
    const heal = entries.find((e) => e.name === "Heal");
    expect(`${heal.pack}/${heal.actor}`).toBe("pack-b-bestiary/Zed");
    expect(heal.expected).toBe("selfHeal");
    expect(heal.item.system.rules).toEqual([]); // carried from the fresh item, because the base row had a rules field
    expect(entries.find((e) => e.name === "Battle Cry").expected).toBeNull();
    expect(report.kept).toBe(1);
    expect(report.added.map((r) => r.name)).toEqual(["Battle Cry"]);
    expect(report.dropped).toEqual([]);
  });
  it("a row whose text changed is reported changed and its expected is not carried; a vanished row is dropped", () => {
    const base = { entries: [
      { pack: "pack-a-bestiary", actor: "Orc", name: "Battle Cry", item: { system: { description: { value: "<p>old text @UUID[Compendium.pf2e.bestiary-effects.Item.Yqq4AkZ9lrm4CcID]{Effect: Battle Cry}</p>" } } }, expected: "allyEffectArea" },
      { pack: "pack-a-bestiary", actor: "Gone", name: "Vanished", item: { system: { description: { value: D1 } } }, expected: "selfHeal" },
    ] };
    const { entries, report } = buildSlice(rows(), base);
    expect(entries.find((e) => e.name === "Battle Cry").expected).toBeNull();
    expect(report.changed.map((r) => `${r.actor}: ${r.name}`)).toEqual(["Orc: Battle Cry"]);
    expect(report.dropped.map((r) => `${r.actor}: ${r.name}`)).toEqual(["Gone: Vanished"]);
  });
  it("converts name links through the resolver before keying, so a name-form base row matches its id-form regeneration", () => {
    const resolve = (u) => (u.endsWith("Effect: Battle Cry") ? { uuid: "Compendium.pf2e.bestiary-effects.Item.Yqq4AkZ9lrm4CcID", name: "Effect: Battle Cry" } : null);
    const nameForm = "<p>@UUID[Compendium.pf2e.bestiary-effects.Item.Effect: Battle Cry]</p>";
    const src = [cand("pack-a-bestiary", "Orc", act("Battle Cry", nameForm))];
    const base = { entries: [{ pack: "pack-a-bestiary", actor: "Orc", name: "Battle Cry", item: { system: { description: { value: nameForm } } }, expected: "allyEffectArea" }] };
    const { entries, report } = buildSlice(src, base, { resolve });
    expect(entries[0].item.system.description.value).toBe("<p>@UUID[Compendium.pf2e.bestiary-effects.Item.Yqq4AkZ9lrm4CcID]{Effect: Battle Cry}</p>");
    expect(entries[0].expected).toBe("allyEffectArea");
    expect(report.changed).toEqual([]);
  });
});

describe("renderSlice", () => {
  it("reproduces the committed file byte for byte (header, one entry per line, key order)", () => {
    expect(renderSlice(committed)).toBe(text);
  });
  it("the header names 8.7.2 and the selection", () => {
    expect(committed.source).toBe(SLICE_SOURCE);
    expect(SLICE_SOURCE).toMatch(/8\.7\.2/);
    expect(SLICE_SOURCE).toMatch(/deduplicated by \(name, description\)/);
  });
});

const data = checkPf2eDataDir();
const needsData = process.env.CI ? false : data.missing; // skipped locally without the pack, a failure under CI
describe.skipIf(needsData)("the committed slice equals a regeneration from the pinned pf2e data (#3225)", () => {
  let fresh, scratch;
  beforeAll(async () => {
    scratch = mkdtempSync(join(tmpdir(), "self-slice-"));
    const { candidates, resolve } = await loadCandidates(data.packsDir, scratch);
    fresh = buildSlice(candidates, committed, { resolve });
  }, 240000);
  afterAll(() => { if (scratch) rmSync(scratch, { recursive: true, force: true }); });

  it("no row was added, dropped or changed (a pf2e upgrade shows up here; regenerate and review the diff)", () => {
    const names = (rs) => rs.map((r) => `${r.pack}/${r.actor}: ${r.name}`);
    expect({ added: names(fresh.report.added), dropped: names(fresh.report.dropped), changed: names(fresh.report.changed) }).toEqual({ added: [], dropped: [], changed: [] });
  });
  it("the file equals a regeneration (items, attribution, order, layout)", () => {
    expect(renderSlice(fresh)).toBe(text);
  });
});
