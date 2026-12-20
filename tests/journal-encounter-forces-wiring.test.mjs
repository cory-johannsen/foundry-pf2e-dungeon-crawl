import { describe, it, expect, vi } from "vitest";
import { generateFromJournal } from "../scripts/journal-encounter.mjs";
import { prefillExtraForces, prefillForces, prefillFirstForce, prefillInitialState, defaultForce } from "../scripts/encounter-forces-dialog.mjs";
import { ENVIRONMENTS } from "../scripts/environments.mjs";

// #2406/#2407. Live shapes: a journal page's text.content is ProseMirror HTML (one <p> per line); creature index entries are
// { pack, id, name, level } as api.findCreatures returns them; builder forces are defaultForce(...) objects, `allied` only when true.
const ix = (name, level = 1) => ({ pack: "pf2e.bestiary", id: `id-${name.toLowerCase().replace(/\W+/g, "-")}`, name, level });
const INDEX = ["Troll", "Bandit Captain", "Ruffian", "Elf Scout", "Wolf"].map((n) => ix(n));
const LONG = "<p>The merchant guild posts a job: clear the camp beyond the old mill before the harvest.</p>";
const sheetFor = (html) => ({ document: { name: "Camp", pages: [{ type: "text", sort: 0, text: { content: html } }] }, pageIndex: 0 });
const blockPage = (...lines) => `${LONG}<p>Encounter:</p>${lines.map((l) => `<p>${l}</p>`).join("")}`;
const makeDeps = (over = {}) => ({
  notify: { info: vi.fn(), warn: vi.fn() },
  generateEncounter: vi.fn(async () => {}),
  listTraits: vi.fn(async () => ["humanoid", "undead"]),
  getSetting: vi.fn(() => ""),
  fetchImpl: vi.fn(),
  localize: (k) => k,
  format: (k, d) => `${k}|${JSON.stringify(d)}`,
  api: async () => ({ findCreatures: vi.fn(async ({ namePattern }) => INDEX.filter((c) => new RegExp(namePattern, "i").test(c.name))), findItems: vi.fn(async () => []) }),
  resolveUuid: async () => null,
  ...over,
});
const ALL = ["Traits: humanoid", `Environment: ${ENVIRONMENTS[0]}`, "Boss: no", "Difficulty: moderate"];
const SECTIONS = ["Force: Bandits", "Traits: humanoid", "Creatures: Bandit Captain, Ruffian x3", "Hostility: all", "Force: Hunters", "Creatures: Elf Scout (ally)", "Allied: yes"];
const opened = async (html, over) => {
  const deps = makeDeps(over);
  await generateFromJournal(sheetFor(html), deps);
  return { deps, arg: deps.generateEncounter.mock.calls[0]?.[0] };
};

describe("generateFromJournal with Force sections (#2406, #2407)", () => {
  it("hands the builder the extra forces after force 1, each with its pins (HTML page)", async () => {
    const { deps, arg } = await opened(blockPage(...ALL, "Creatures: Troll x2", ...SECTIONS));
    expect(arg.prefill.pins).toEqual([{ ...INDEX[0], count: 2 }]);
    expect(arg.prefill.forces.map((f) => f.name)).toEqual(["Bandits", "Hunters"]);
    expect(arg.prefill.forces[0]).toMatchObject({ hostility: "all", allied: false, filters: { traits: ["humanoid"], excludeTraits: [] } });
    expect(arg.prefill.forces[0].pins.map((p) => [p.name, p.count])).toEqual([["Bandit Captain", 1], ["Ruffian", 3]]);
    expect(arg.prefill.forces[1]).toMatchObject({ hostility: "players", allied: true });
    expect(arg.prefill.forces[1].pins.map((p) => p.name)).toEqual(["Elf Scout"]);
    expect(deps.notify.warn).not.toHaveBeenCalled();
    expect(deps.fetchImpl).not.toHaveBeenCalled();
  });
  it("shows 'from the entry' as the reason of every extra-force field", async () => {
    const { arg } = await opened(blockPage(...ALL, ...SECTIONS));
    const extra = arg.prefillReasons.filter((r) => String(r.field).startsWith("force"));
    expect(extra.length).toBeGreaterThanOrEqual(5);
    expect(extra.every((r) => r.reason === "PF2EDC.JournalEncounter.BlockFromEntry")).toBe(true);
  });
  it("a block with no sections yields exactly today's prefill (no forces key)", async () => {
    const { arg } = await opened(blockPage(...ALL, "Creatures: Troll x2"));
    expect("forces" in arg.prefill).toBe(false);
    expect(Object.keys(arg.prefill).sort()).toEqual(["boss", "difficulty", "environments", "excludeTraits", "loot", "pins", "traits"]);
  });
  it("sections alone are content: the builder opens with them even when force 1 has nothing", async () => {
    const { arg } = await opened(blockPage(...SECTIONS));
    expect(arg.prefill.forces).toHaveLength(2);
  });
  it("a differing tag lands in the shared auto force, localized", async () => {
    const { arg } = await opened(blockPage(...ALL, "Creatures: Troll, Wolf (ally)"));
    expect(arg.prefill.pins.map((p) => p.name)).toEqual(["Troll"]);
    expect(arg.prefill.forces).toHaveLength(1);
    expect(arg.prefill.forces[0]).toMatchObject({ name: "PF2EDC.JournalEncounter.AutoForceAllies", allied: true });
  });
  it("plain-text lines (markdown page) read the same", async () => {
    const { arg } = await opened(`${LONG}\nEncounter:\n${[...ALL, ...SECTIONS].join("\n")}\n`);
    expect(arg.prefill.forces.map((f) => f.name)).toEqual(["Bandits", "Hunters"]);
  });
  it("every unusable part is one combined notice and the builder still opens with what could be read", async () => {
    const { deps, arg } = await opened(blockPage(...ALL, "Force: A", "Creatures: Dragon, Wolf", "Foo: bar", "Force: a", "Creatures: Troll", "Force: Empty", "Allied: yes"));
    const notices = deps.notify.warn.mock.calls.map((c) => c[0]);
    expect(notices).toHaveLength(1);
    expect(notices[0]).toContain("BlockNotice");
    for (const part of ["Dragon", "Foo", "ProblemRepeatedForce", "Empty"]) expect(notices[0]).toContain(part);
    expect(arg.prefill.forces.map((f) => f.name)).toEqual(["A"]);
  });
  it("the top block keeps today's result: Hostility and Allied there are still unknown keys, not read", async () => {
    const { deps, arg } = await opened(blockPage(...ALL, "Hostility: all", "Allied: yes", "Creatures: Troll"));
    const notice = deps.notify.warn.mock.calls[0][0];
    expect(notice).toContain("Hostility (unknown key)");
    expect(notice).toContain("Allied (unknown key)");
    expect("forces" in arg.prefill).toBe(false);
  });
  it("never throws when the compendium lookup fails: force 1's parameters survive", async () => {
    const deps = makeDeps({ api: async () => ({ findCreatures: async () => { throw new Error("down"); }, findItems: async () => [] }) });
    await expect(generateFromJournal(sheetFor(blockPage(...ALL, ...SECTIONS)), deps)).resolves.toBeUndefined();
    expect(deps.generateEncounter.mock.calls[0][0].prefill).toMatchObject({ traits: ["humanoid"], difficulty: "moderate" });
  });
});

describe("the builder's prefill of extra forces", () => {
  const pin = { pack: "pf2e.bestiary", id: "x1", name: "Ruffian", level: 1, count: 3 };
  const prefill = {
    traits: ["undead"], pins: [],
    forces: [
      { name: "Bandits", hostility: "all", allied: false, filters: { traits: ["humanoid"], excludeTraits: ["undead"] }, pins: [pin] },
      { name: "Hunters", hostility: "players", allied: true, filters: { traits: [], excludeTraits: [] }, pins: [] },
    ],
  };
  it("builds each through defaultForce: ids after force 1, name, hostility, filters over the defaults, pinned", () => {
    const extra = prefillExtraForces(prefill);
    expect(extra).toHaveLength(2);
    expect(extra[0]).toEqual(defaultForce(1, { name: "Bandits", hostility: "all", filters: { ...defaultForce(1).filters, traits: ["humanoid"], excludeTraits: ["undead"] }, pinned: [pin] }));
    expect(extra[0].id).toBe("f2");
    expect(extra[1].id).toBe("f3");
  });
  it("allied is present only when true (the model's live shape)", () => {
    const [a, b] = prefillExtraForces(prefill);
    expect("allied" in a).toBe(false);
    expect(b.allied).toBe(true);
  });
  it("no forces, junk or a missing prefill: none", () => {
    expect(prefillExtraForces(undefined)).toEqual([]);
    expect(prefillExtraForces({})).toEqual([]);
    expect(prefillExtraForces({ forces: "nope" })).toEqual([]);
    expect(prefillExtraForces({ forces: [null, 3, {}] })).toEqual([]);
  });
  it("an unknown hostility falls back to players; pins are normalized", () => {
    const [f] = prefillExtraForces({ forces: [{ name: "X", hostility: "everyone", filters: { traits: ["a"] }, pins: [pin, { pack: "", id: "" }] }] });
    expect(f.hostility).toBe("players");
    expect(f.pinned).toEqual([pin]);
  });
  it("prefillForces: force 1 as today, then the extras, shares from equalShares", () => {
    const forces = prefillForces(prefill);
    expect(forces).toHaveLength(3);
    expect(forces[0]).toEqual({ ...prefillFirstForce(prefill), share: 34 });
    expect(forces.map((f) => f.share)).toEqual([34, 33, 33]);
    expect(forces.map((f) => f.id)).toEqual(["f1", "f2", "f3"]);
  });
  it("prefillForces with no extra forces is exactly force 1 (share 100)", () => {
    expect(prefillForces({ traits: ["undead"] })).toEqual([prefillFirstForce({ traits: ["undead"] })]);
    expect(prefillForces(null)).toEqual([defaultForce(0)]);
  });
  it("prefillInitialState is unchanged by forces", () => {
    expect(Object.keys(prefillInitialState(prefill)).sort()).toEqual(["difficulty", "environments", "excludeTraits", "loot", "pins", "traits"]);
  });
});
