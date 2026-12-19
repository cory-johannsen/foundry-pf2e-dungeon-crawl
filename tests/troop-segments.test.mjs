import { describe, it, expect, vi } from "vitest";
import { readFileSync, readdirSync } from "node:fs";
import { descriptionHash } from "../scripts/npc-prose-table.mjs";
import {
  isTroop,
  parseTroopDefensesText,
  troopThresholds,
  troopSegments,
  TROOP_DEFENSES_HASHES,
  TROOP_HP_CAP_FLAG,
  MODULE_ID,
  troopCapAfterDamage,
  clampTroopHealing,
  troopDispersalNote,
  onPreUpdateTroop,
  onUpdateTroop,
  troopImmuneNote,
  noteTroopDemoralize,
  handleTroopDemoralizeMessage,
} from "../scripts/troop-segments.mjs";

const PACKS = process.env.PF2E_DATA_PACKS_DIR ?? `${process.env.HOME}/pf2e-data/packs/pf2e`;
const pack = (rel) => JSON.parse(readFileSync(`${PACKS}/${rel}`, "utf8"));
const antPack = pack("battlecry-bestiary/giant-ant-army.json");

/** pf2e 8.7.2 NPC prepareDerivedData (pf2e.mjs ~37900): the live derived thresholds. */
const systemThresholds = (max) => [
  { hp: max, segments: 4 },
  { hp: Math.floor((max * 2) / 3), segments: 3 },
  { hp: Math.floor(max / 3), segments: 2 },
];

/** A prepared NPC as it is live: traits.value an Array, hp.thresholds derived, items a Map-like Collection. */
function liveTroop({ value = 120, max = 120, thresholds = systemThresholds(max), traits = ["animal", "troop"], items = [] } = {}) {
  return {
    type: "npc",
    system: { traits: { value: traits }, attributes: { hp: { value, max, thresholds } } },
    items: new Set(items), // iterable of values, as a Foundry Collection iterates
  };
}

/** The compendium shape of the Giant Ant Army: no `thresholds`, only hp.details, raw item text. */
function packTroop({ value = 120, html = null } = {}) {
  const actor = structuredClone(antPack);
  actor.system.attributes.hp.value = value;
  if (html !== null) actor.items.find((i) => i.name === "Troop Defenses").system.description.value = html;
  return actor;
}

describe("troop identity", () => {
  it("is a troop for the troop trait (Array) and for derived thresholds", () => {
    expect(isTroop(liveTroop())).toBe(true);
    expect(isTroop(liveTroop({ traits: ["animal"], thresholds: systemThresholds(120) }))).toBe(true);
    expect(isTroop(liveTroop({ traits: ["troop"], thresholds: null }))).toBe(true);
  });
  it("is not a troop for other NPCs, non-actors and a Set of traits without troop", () => {
    expect(isTroop(liveTroop({ traits: ["animal"], thresholds: null }))).toBe(false);
    expect(isTroop(null)).toBe(false);
    expect(isTroop({})).toBe(false);
    expect(isTroop({ type: "character", system: { traits: { value: ["troop"] } } })).toBe(false);
  });
  it("accepts a Set of traits", () => {
    const a = liveTroop({ thresholds: null });
    a.system.traits.value = new Set(["troop"]);
    expect(isTroop(a)).toBe(true);
  });
});

describe("parseTroopDefensesText", () => {
  it("parses the Giant Ant Army's HP line", () => {
    const html = packTroop().items.find((i) => i.name === "Troop Defenses").system.description.value;
    expect(parseTroopDefensesText(html)).toEqual([
      { hp: 120, segments: 4 },
      { hp: 80, segments: 3 },
      { hp: 40, segments: 2 },
    ]);
  });
  it("is null for the bare glossary link, drifted wording and junk", () => {
    expect(parseTroopDefensesText("<p>@Localize[PF2E.NPC.Abilities.Glossary.TroopDefenses]</p>")).toBe(null);
    expect(parseTroopDefensesText("<p>HP 120 (4 segments); Thresholds 80 (3 segments)</p>")).toBe(null);
    expect(parseTroopDefensesText("")).toBe(null);
    expect(parseTroopDefensesText(undefined)).toBe(null);
  });
  it("is null when the thresholds are not descending below the full HP", () => {
    expect(parseTroopDefensesText("<p>HP 60 (4 segments); Thresholds 80 (3 segments), 40 (2 segments)</p>")).toBe(null);
  });
});

describe("the pinned hash", () => {
  it("is the real Giant Ant Army Troop Defenses description hash", () => {
    const item = antPack.items.find((i) => i.name === "Troop Defenses");
    expect(descriptionHash(item.system.description.value)).toBe("0b86c51adabafa");
    expect(TROOP_DEFENSES_HASHES.has("0b86c51adabafa")).toBe(true);
    expect(TROOP_DEFENSES_HASHES.size).toBe(1);
  });
});

describe("troopThresholds", () => {
  it("reads the system's derived thresholds (live shape)", () => {
    expect(troopThresholds(liveTroop())).toEqual([
      { hp: 120, segments: 4 },
      { hp: 80, segments: 3 },
      { hp: 40, segments: 2 },
    ]);
  });
  it("falls back to the pinned text on the compendium shape (no thresholds field)", () => {
    expect(troopThresholds(packTroop())).toEqual([
      { hp: 120, segments: 4 },
      { hp: 80, segments: 3 },
      { hp: 40, segments: 2 },
    ]);
  });
  it("falls back for a live troop whose thresholds are null but whose item matches the pin", () => {
    const item = packTroop().items.find((i) => i.name === "Troop Defenses");
    expect(troopThresholds(liveTroop({ thresholds: null, items: [item] }))).toEqual([
      { hp: 120, segments: 4 },
      { hp: 80, segments: 3 },
      { hp: 40, segments: 2 },
    ]);
  });
  it("is null when the text drifted from the pin", () => {
    const html = "<p><strong>HP</strong> 120 (4 segments); <strong>Thresholds</strong> 90 (3 segments), 40 (2 segments)</p>";
    expect(troopThresholds(packTroop({ html }))).toBe(null);
  });
  it("is null when the pinned text disagrees with the actor's maximum HP", () => {
    const a = packTroop();
    a.system.attributes.hp.max = 150;
    expect(troopThresholds(a)).toBe(null);
  });
  it("is null for a non-troop, an unreadable actor and malformed threshold arrays", () => {
    expect(troopThresholds(liveTroop({ traits: ["animal"], thresholds: null }))).toBe(null);
    expect(troopThresholds({})).toBe(null);
    expect(troopThresholds(null)).toBe(null);
    expect(troopThresholds(liveTroop({ thresholds: [{ hp: "x", segments: 3 }] }))).toBe(null);
    expect(troopThresholds(liveTroop({ thresholds: [] }))).toBe(null);
  });
});

describe("troopSegments", () => {
  const at = (value) => troopSegments(liveTroop({ value }));
  it("loses a segment only when the HP drops BELOW a threshold (rules as written; the system's own display is 1 HP earlier, #2735)", () => {
    expect([120, 119, 81, 80].map(at)).toEqual([4, 4, 4, 4]); // exactly 80 is not below 80
    expect([79, 41, 40].map(at)).toEqual([3, 3, 3]); // 79 is below 80; exactly 40 is not below 40
    expect([39, 1].map(at)).toEqual([2, 2]);
  });
  it("gives 2 at 0 and below (the caller checks 0 HP)", () => {
    expect(at(0)).toBe(2);
    expect(at(-5)).toBe(2);
  });
  it("reads HP above the full HP as 4", () => {
    expect(at(130)).toBe(4);
  });
  it("is null for non-troops, unreadable HP and actors without system data", () => {
    expect(troopSegments(liveTroop({ traits: ["animal"], thresholds: null }))).toBe(null);
    const noHp = liveTroop();
    delete noHp.system.attributes.hp.value;
    expect(troopSegments(noHp)).toBe(null);
    expect(troopSegments(liveTroop({ value: "80" }))).toBe(null);
    expect(troopSegments({})).toBe(null);
    expect(troopSegments(null)).toBe(null);
  });
  it("reads the compendium shape through the pinned fallback", () => {
    expect(troopSegments(packTroop({ value: 80 }))).toBe(4);
    expect(troopSegments(packTroop({ value: 79 }))).toBe(3);
    expect(troopSegments(packTroop({ value: 40 }))).toBe(3);
    expect(troopSegments(packTroop({ value: 39 }))).toBe(2);
  });
  it("is null for a troop whose thresholds are null and whose text is unreadable", () => {
    expect(troopSegments(packTroop({ html: "<p>@Localize[PF2E.NPC.Abilities.Glossary.TroopDefenses]</p>" }))).toBe(null);
  });
});

describe("every real pack troop", () => {
  const troops = [];
  for (const dir of readdirSync(PACKS)) {
    let files;
    try {
      files = readdirSync(`${PACKS}/${dir}`).filter((f) => f.endsWith(".json"));
    } catch {
      continue;
    }
    for (const f of files) {
      let d;
      try {
        d = pack(`${dir}/${f}`);
      } catch {
        continue;
      }
      if (d?.type === "npc" && d.system?.traits?.value?.includes("troop")) troops.push({ file: `${dir}/${f}`, d });
    }
  }
  it("finds the pack's troops", () => {
    expect(troops.length).toBeGreaterThanOrEqual(90);
  });
  it("gives 4 segments at full HP and 2 at 1 HP under the system's derived thresholds", () => {
    for (const { file, d } of troops) {
      const max = d.system.attributes.hp.max;
      const live = liveTroop({ value: max, max });
      expect(troopSegments(live), file).toBe(4);
      live.system.attributes.hp.value = 1;
      expect(troopSegments(live), file).toBe(2);
    }
  });
  it("the system formula equals the stat block's own text thresholds wherever the text states them and agrees with the max", () => {
    const disagree = [];
    for (const { file, d } of troops) {
      const text = d.items.find((i) => i.name === "Troop Defenses")?.system.description.value;
      const parsed = parseTroopDefensesText(text);
      if (!parsed) continue;
      const max = d.system.attributes.hp.max;
      if (parsed[0].hp !== max) continue; // stat block text drifted from its own max (checked below)
      if (JSON.stringify(parsed) !== JSON.stringify(systemThresholds(max))) disagree.push(file);
    }
    expect(disagree).toEqual([]);
  });
  it("the pinned fallback accepts only the Giant Ant Army text, and every pack Giant Ant Army uses it", () => {
    const ants = troops.filter(({ d }) => d.name === "Giant Ant Army");
    expect(ants.length).toBeGreaterThan(0);
    for (const { file, d } of ants) expect(troopThresholds(d), file).not.toBe(null);
    const others = troops.filter(({ d }) => d.name !== "Giant Ant Army" && d.items.find((i) => i.name === "Troop Defenses") && !TROOP_DEFENSES_HASHES.has(descriptionHash(d.items.find((i) => i.name === "Troop Defenses").system.description.value)));
    for (const { file, d } of others) expect(troopThresholds(d), file).toBe(null);
  });
});

// --- Task 2: the HP cap, healing clamp and 0 HP note ------------------------------

const T = systemThresholds(120);

describe("troopCapAfterDamage", () => {
  const cap = (before, after, currentCap = null) => troopCapAfterDamage({ thresholds: T, before, after, currentCap });
  it("sets the cap to the threshold the troop dropped to", () => {
    expect(cap(120, 79)).toBe(80);
    expect(cap(120, 80)).toBe(null); // exactly at the threshold is not below it: no cap yet
    expect(cap(120, 81)).toBe(null);
    expect(cap(100, 39)).toBe(40);
    expect(cap(100, 40)).toBe(80); // exactly 40 is still in the 3-segment tier, capped at 80
    expect(cap(79, 40, 80)).toBe(80);
  });
  it("sets none while the troop stays in its top tier", () => {
    expect(cap(120, 100)).toBe(null);
    expect(cap(120, 81)).toBe(null);
    expect(cap(120, 100, 80)).toBe(80);
  });
  it("keeps the lower of the existing cap and the new threshold", () => {
    expect(cap(79, 39, 80)).toBe(40);
    expect(cap(79, 60, 80)).toBe(80);
    expect(cap(30, 10, 40)).toBe(40);
  });
  it("is the lowest threshold at 0 HP and below", () => {
    expect(cap(50, 0, 80)).toBe(40);
    expect(cap(50, -10, 80)).toBe(40);
  });
  it("never raises or sets a cap for a rise in HP", () => {
    expect(cap(79, 100, 80)).toBe(80);
    expect(cap(120, 120)).toBe(null);
  });
  it("is unchanged for unreadable input", () => {
    expect(troopCapAfterDamage({ thresholds: null, before: 120, after: 10, currentCap: 80 })).toBe(80);
    expect(troopCapAfterDamage({ thresholds: T, before: "x", after: 10, currentCap: null })).toBe(null);
  });
});

describe("clampTroopHealing", () => {
  it("clamps a rise above the cap to the cap", () => {
    expect(clampTroopHealing({ cap: 80, requestedHp: 120, currentHp: 79, flagWritten: false })).toBe(80);
    expect(clampTroopHealing({ cap: 80, requestedHp: 81, currentHp: 79, flagWritten: false })).toBe(80);
  });
  it("leaves healing within the cap alone", () => {
    expect(clampTroopHealing({ cap: 80, requestedHp: 80, currentHp: 70, flagWritten: false })).toBe(80);
    expect(clampTroopHealing({ cap: 80, requestedHp: 75, currentHp: 70, flagWritten: false })).toBe(75);
  });
  it("is not clamped when the same update writes the cap flag (the GM restoring it)", () => {
    expect(clampTroopHealing({ cap: 80, requestedHp: 120, currentHp: 79, flagWritten: true })).toBe(120);
  });
  it("is not clamped without a cap, and a drop is never touched", () => {
    expect(clampTroopHealing({ cap: null, requestedHp: 120, currentHp: 79, flagWritten: false })).toBe(120);
    expect(clampTroopHealing({ cap: 80, requestedHp: 50, currentHp: 90, flagWritten: false })).toBe(50);
  });
  it("never lowers HP that already sits above the cap", () => {
    expect(clampTroopHealing({ cap: 80, requestedHp: 100, currentHp: 110, flagWritten: false })).toBe(100);
    expect(clampTroopHealing({ cap: 80, requestedHp: 115, currentHp: 110, flagWritten: false })).toBe(110);
  });
});

describe("troopDispersalNote", () => {
  it("says the troop disperses and leaves the call to the GM, escaping the name", () => {
    const note = troopDispersalNote("Giant Ant <b>Army</b>");
    expect(note).toContain("disperses");
    expect(note).toContain("surrender, flee or are easily dispatched");
    expect(note).toContain("your call");
    expect(note).toContain("Giant Ant &lt;b&gt;Army&lt;/b&gt;");
    expect(note).not.toContain("<b>Army");
  });
});

/**
 * A Foundry-shaped update loop for the hooks: preUpdateActor on `changes`
 * (expanded, as Foundry hands them over), apply them to the stored actor,
 * re-derive what pf2e derives (thresholds from max), then updateActor.
 * The flag lives under actor.flags like a real actor's, read through getFlag.
 */
function harness({ value = 120, max = 120, flags = {}, gm = true, traits = ["animal", "troop"], name = "Giant Ant Army" } = {}) {
  const store = { value, flags: structuredClone(flags) };
  const actor = {
    type: "npc",
    name,
    id: "A1",
    get system() {
      return { traits: { value: traits }, attributes: { hp: { value: store.value, max, thresholds: systemThresholds(max) } } };
    },
    items: new Set(),
    getFlag: (scope, key) => store.flags?.[scope]?.[key],
  };
  const whispers = [];
  const deps = { isActiveGM: () => gm, whisper: vi.fn(async (html) => whispers.push(html)) };
  const apply = (changes) => {
    const hp = changes?.system?.attributes?.hp?.value;
    if (typeof hp === "number") store.value = hp;
    const f = changes?.flags?.[MODULE_ID];
    if (f) {
      for (const [k, v] of Object.entries(f)) {
        if (k.startsWith("-=")) delete (store.flags[MODULE_ID] ?? {})[k.slice(2)];
        else (store.flags[MODULE_ID] ??= {})[k] = v;
      }
    }
  };
  async function update(changes, extraOptions = {}) {
    const options = { ...extraOptions };
    onPreUpdateTroop(actor, changes, options, deps);
    apply(changes);
    await onUpdateTroop(actor, changes, options, deps);
    return { changes, options };
  }
  const hpUpdate = (v, extra = {}) => ({ system: { attributes: { hp: { value: v } } }, ...extra });
  return { actor, store, update, hpUpdate, whispers, deps };
}

describe("troop HP cap hooks (real update order: preUpdate, apply, updateActor)", () => {
  it("records the cap in the same update that crosses a threshold", async () => {
    const h = harness();
    const { changes } = await h.update(h.hpUpdate(79));
    expect(changes.flags[MODULE_ID][TROOP_HP_CAP_FLAG]).toBe(80);
    expect(h.store.flags[MODULE_ID][TROOP_HP_CAP_FLAG]).toBe(80);
  });
  it("records no cap while the troop stays in its top tier", async () => {
    const h = harness();
    const { changes } = await h.update(h.hpUpdate(100));
    expect(changes.flags).toBeUndefined();
  });
  it("lowers the cap on the next threshold", async () => {
    const h = harness();
    await h.update(h.hpUpdate(79));
    await h.update(h.hpUpdate(39));
    expect(h.store.flags[MODULE_ID][TROOP_HP_CAP_FLAG]).toBe(40);
  });
  it("clamps healing to the cap: 79, heal to 120 gives 80", async () => {
    const h = harness();
    await h.update(h.hpUpdate(79));
    await h.update(h.hpUpdate(120));
    expect(h.store.value).toBe(80);
  });
  it("leaves healing within the cap alone", async () => {
    const h = harness();
    await h.update(h.hpUpdate(60));
    await h.update(h.hpUpdate(75));
    expect(h.store.value).toBe(75);
  });
  it("does not clamp an update that also writes the flag; clearing the flag restores healing", async () => {
    const h = harness();
    await h.update(h.hpUpdate(79));
    await h.update(h.hpUpdate(120, { flags: { [MODULE_ID]: { [`-=${TROOP_HP_CAP_FLAG}`]: null } } }));
    expect(h.store.value).toBe(120);
    expect(h.store.flags[MODULE_ID][TROOP_HP_CAP_FLAG]).toBeUndefined();
    await h.update(h.hpUpdate(70));
    await h.update(h.hpUpdate(120));
    expect(h.store.value).toBe(80);
  });
  it("clamps a dotted-key flag write the same way (flagWritten)", async () => {
    const h = harness();
    await h.update(h.hpUpdate(79));
    const changes = h.hpUpdate(110);
    changes[`flags.${MODULE_ID}.${TROOP_HP_CAP_FLAG}`] = 120;
    await h.update(changes);
    expect(h.store.value).toBe(110);
  });
  it("never overrides a cap the same damaging update writes (a GM setting both)", async () => {
    const h = harness();
    const { changes } = await h.update(h.hpUpdate(79, { flags: { [MODULE_ID]: { [TROOP_HP_CAP_FLAG]: 60 } } }));
    expect(changes.flags[MODULE_ID][TROOP_HP_CAP_FLAG]).toBe(60);
  });
  it("applies to a segment's fromTroop copy of the HP update", async () => {
    const h = harness({ flags: { [MODULE_ID]: { [TROOP_HP_CAP_FLAG]: 80 } }, value: 79 });
    await h.update(h.hpUpdate(120), { fromTroop: true });
    expect(h.store.value).toBe(80);
  });
  it("never touches a non-troop NPC, a character or an update without HP", async () => {
    const npc = harness({ traits: ["animal"] });
    npc.actor.system.attributes; // eslint-disable-line no-unused-expressions
    const a = npc.actor;
    Object.defineProperty(a, "system", { get: () => ({ traits: { value: ["animal"] }, attributes: { hp: { value: 50, max: 120, thresholds: null } } }) });
    const c1 = { system: { attributes: { hp: { value: 10 } } } };
    onPreUpdateTroop(a, c1, {}, npc.deps);
    expect(c1).toEqual({ system: { attributes: { hp: { value: 10 } } } });
    const h = harness();
    const c2 = { name: "Renamed" };
    onPreUpdateTroop(h.actor, c2, {}, h.deps);
    expect(c2).toEqual({ name: "Renamed" });
    const pc = { type: "character", system: { traits: { value: ["troop"] }, attributes: { hp: { value: 50, max: 100 } } }, getFlag: () => 40 };
    const c3 = { system: { attributes: { hp: { value: 99 } } } };
    onPreUpdateTroop(pc, c3, {}, h.deps);
    expect(c3.system.attributes.hp.value).toBe(99);
  });
  it("a throwing actor is logged and does not break the update", async () => {
    const err = vi.spyOn(console, "warn").mockImplementation(() => {});
    const boom = { type: "npc", get system() { throw new Error("boom"); } };
    const changes = { system: { attributes: { hp: { value: 5 } } } };
    expect(() => onPreUpdateTroop(boom, changes, {}, { isActiveGM: () => true })).not.toThrow();
    await expect(onUpdateTroop(boom, changes, {}, { isActiveGM: () => true, whisper: async () => {} })).resolves.toBeDefined();
    expect(changes.system.attributes.hp.value).toBe(5);
    err.mockRestore();
  });
});

describe("troop segment-loss note (#2530)", () => {
  it("whispers once when an update crosses a threshold: the GM removes the segment (Troop Defenses leaves it to the GM)", async () => {
    const h = harness({ value: 120 });
    await h.update(h.hpUpdate(79));
    expect(h.whispers).toHaveLength(1);
    expect(h.whispers[0]).toContain("Giant Ant Army");
    expect(h.whispers[0]).toContain("loses a segment");
    expect(h.whispers[0]).toContain("your call");
  });
  it("is silent for damage that stays above a threshold, below an already crossed one, a fromTroop copy, and at 0 HP (the dispersal note instead)", async () => {
    const above = harness({ value: 120 });
    await above.update(above.hpUpdate(100));
    expect(above.whispers).toHaveLength(0);
    const below = harness({ value: 79, flags: { [MODULE_ID]: { [TROOP_HP_CAP_FLAG]: 80 } } });
    await below.update(below.hpUpdate(60));
    expect(below.whispers).toHaveLength(0);
    const copy = harness({ value: 120 });
    await copy.update(copy.hpUpdate(79), { fromTroop: true });
    expect(copy.whispers).toHaveLength(0);
    const dead = harness({ value: 30, flags: { [MODULE_ID]: { [TROOP_HP_CAP_FLAG]: 40 } } });
    await dead.update(dead.hpUpdate(0));
    expect(dead.whispers).toHaveLength(1);
    expect(dead.whispers[0]).toContain("disperses");
  });
  it("is silent off the active GM", async () => {
    const h = harness({ value: 120, gm: false });
    await h.update(h.hpUpdate(79));
    expect(h.whispers).toHaveLength(0);
  });
});

describe("troop dispersal note (0 HP)", () => {
  it("whispers once when the troop reaches 0 HP and applies no condition", async () => {
    const h = harness({ value: 20 });
    const createCondition = vi.fn();
    h.actor.increaseCondition = createCondition;
    h.actor.createEmbeddedDocuments = createCondition;
    await h.update(h.hpUpdate(0));
    expect(h.whispers).toHaveLength(1);
    expect(h.whispers[0]).toContain("Giant Ant Army");
    expect(h.whispers[0]).toContain("disperses");
    expect(createCondition).not.toHaveBeenCalled();
  });
  it("does not repeat for a segment's fromTroop copy or for an update that stays at 0", async () => {
    const h = harness({ value: 20 });
    await h.update(h.hpUpdate(0), { fromTroop: true });
    expect(h.whispers).toHaveLength(0);
    await h.update(h.hpUpdate(0));
    expect(h.whispers).toHaveLength(0);
  });
  it("is silent above 0 HP, off the active GM, and for a non-troop", async () => {
    const h = harness({ value: 20 });
    await h.update(h.hpUpdate(1));
    expect(h.whispers).toHaveLength(0);
    const g = harness({ value: 20, gm: false });
    await g.update(g.hpUpdate(0));
    expect(g.whispers).toHaveLength(0);
    const n = harness({ value: 20, traits: ["animal"] });
    Object.defineProperty(n.actor, "system", { get: () => ({ traits: { value: ["animal"] }, attributes: { hp: { value: 0, max: 20, thresholds: null } } }) });
    await onUpdateTroop(n.actor, { system: { attributes: { hp: { value: 0 } } } }, { pf2edcTroopHpBefore: 5 }, n.deps);
    expect(n.whispers).toHaveLength(0);
  });
  it("posts nothing when the HP before the update is unknown", async () => {
    const h = harness({ value: 0 });
    await onUpdateTroop(h.actor, { system: { attributes: { hp: { value: 0 } } } }, {}, h.deps);
    expect(h.whispers).toHaveLength(0);
  });
});

// --- the player-side note: a player's Demoralize aimed at a troop -------------------

/** The live message shape (pf2e skill-check with a target), as tests/dungeon-combat-antagonize.test.mjs builds it. */
function demoralizeMessage({ outcome = "success", targetToken = "Scene.s1.Token.tAnts", options = ["action:demoralize"], type = "skill-check" } = {}) {
  return {
    speaker: { scene: "s1", token: "tSwash" },
    flags: { pf2e: { context: { type, options, outcome, target: targetToken ? { actor: "Scene.s1.Token.tAnts.Actor.ants", token: targetToken } : null } } },
  };
}

describe("troopImmuneNote / noteTroopDemoralize", () => {
  const deps = (actor, gm = true) => ({
    isActiveGM: () => gm,
    resolveTokenActor: vi.fn((uuid) => (uuid === "Scene.s1.Token.tAnts" ? actor : null)),
    whisper: vi.fn(async () => {}),
  });
  it("words the GM note and escapes the name", () => {
    const n = troopImmuneNote("Ants <i>x</i>");
    expect(n).toContain("immune to non-damaging effects that target a single creature");
    expect(n).toContain("Demoralize");
    expect(n).toContain("Ants &lt;i&gt;x&lt;/i&gt;");
  });
  it("whispers once when a Demoralize targets a troop", async () => {
    const d = deps(liveTroop());
    expect(await noteTroopDemoralize(demoralizeMessage(), d)).toEqual({ noted: true });
    expect(d.whisper).toHaveBeenCalledTimes(1);
  });
  it("notes failures and successes alike (the troop is immune whatever the roll)", async () => {
    const d = deps(liveTroop());
    await noteTroopDemoralize(demoralizeMessage({ outcome: "failure" }), d);
    expect(d.whisper).toHaveBeenCalledTimes(1);
  });
  it("is silent for a non-troop target, other skill checks, no target (the AI's own Demoralize), non-GM clients and other message types", async () => {
    const plain = liveTroop({ traits: ["animal"], thresholds: null });
    for (const [msg, d] of [
      [demoralizeMessage(), deps(plain)],
      [demoralizeMessage({ options: ["action:feint"] }), deps(liveTroop())],
      [demoralizeMessage({ targetToken: null }), deps(liveTroop())],
      [demoralizeMessage(), deps(liveTroop(), false)],
      [demoralizeMessage({ type: "attack-roll" }), deps(liveTroop())],
      [demoralizeMessage({ targetToken: "Scene.s1.Token.other" }), deps(liveTroop())],
      [{}, deps(liveTroop())],
    ]) {
      expect(await noteTroopDemoralize(msg, d)).toEqual({ noted: false });
      expect(d.whisper).not.toHaveBeenCalled();
    }
  });
  it("the hook target ignores Foundry's second argument (options) as dependencies", async () => {
    const whisper = vi.fn();
    expect(await handleTroopDemoralizeMessage(demoralizeMessage(), { isActiveGM: () => true, whisper, resolveTokenActor: () => liveTroop() })).toEqual({ noted: false });
    expect(whisper).not.toHaveBeenCalled();
  });
  it("never throws", async () => {
    const d = { isActiveGM: () => true, resolveTokenActor: () => { throw new Error("x"); }, whisper: async () => {} };
    await expect(noteTroopDemoralize(demoralizeMessage(), d)).resolves.toEqual({ noted: false });
  });
});
