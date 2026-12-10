import { describe, it, expect, vi, beforeEach } from "vitest";
import { readFileSync } from "node:fs";
import { executeNpcProseCandidate, endProseToggles } from "../scripts/npc-prose-execute.mjs";
import { descriptionHash } from "../scripts/npc-prose-table.mjs";

const table = JSON.parse(readFileSync(new URL("../data/npc-prose-abilities.json", import.meta.url), "utf8"));
const goDarkEntry = table.find((e) => e.key === "go-dark|will-o-wisp");
const GREASE_HTML = "<p>The slurk coats the floor, uneven ground for 10 minutes.</p>";
const WISP_HTML = "<p>The wisp goes dark.</p>";
const STORM_HTML = "<p>The turtle conjures a storm.</p>";

// Entries re-fixtured against synthetic descriptions so the hash gate is exercised for real.
const fx = (key, html) => {
  const e = structuredClone(table.find((t) => t.key === key));
  e.fixture.descriptionHash = descriptionHash(html);
  return e;
};
const TABLE = [fx("go-dark|will-o-wisp", WISP_HTML), fx("belly-grease|slurk", GREASE_HTML), fx("conjure-storm|dragon-turtle", STORM_HTML)];

function setup({ name, html, flags = {}, sceneCreate } = {}) {
  const regions = [];
  const scene = {
    grid: { size: 100, distance: 5 },
    regions: { get contents() { return regions; }, get: (id) => regions.find((r) => r.id === id) },
    createEmbeddedDocuments: sceneCreate ?? vi.fn(async (_t, docs) => docs.map((d, i) => {
      const r = { id: `r${regions.length + i}`, ...d, getFlag: (ns, k) => r.flags?.[ns]?.[k] };
      regions.push(r);
      return r;
    })),
    deleteEmbeddedDocuments: vi.fn(async (_t, ids) => { for (const id of ids) regions.splice(regions.findIndex((r) => r.id === id), 1); }),
  };
  const item = { id: "i1", name, system: { description: { value: html }, frequency: null }, toMessage: vi.fn(), update: vi.fn() };
  const actor = {
    type: "npc", rollOptions: {}, items: [item],
    getFlag: (_ns, k) => flags[k],
    setFlag: vi.fn(async (_ns, k, v) => { flags[k] = v; }),
    unsetFlag: vi.fn(async (_ns, k) => { delete flags[k]; }),
    toggleRollOption: vi.fn(), increaseCondition: vi.fn(), decreaseCondition: vi.fn(),
  };
  const combatant = { id: "cb1", name: "Mover", actor, token: { id: "tk1", x: 200, y: 300, width: 1, height: 1 }, tokenId: "tk1" };
  const combat = { round: 2, turn: 1, scene, combatants: [combatant] };
  const deps = {
    table: TABLE,
    actorActionItems: () => [item],
    record: vi.fn(),
    endOfNextTurn: () => ({ round: 3, turn: 2 }),
    createTimedEffectFromRules: vi.fn(),
  };
  return { combat, combatant, actor, item, deps, scene, regions, flags };
}

describe("prose execution (#984)", () => {
  beforeEach(() => vi.spyOn(console, "error").mockImplementation(() => {}));

  it("Go Dark on: flips the native roll option, posts the card, records the toggle, reports limitations to the GM", async () => {
    const s = setup({ name: "Go Dark", html: WISP_HTML });
    const out = await executeNpcProseCandidate(s.combat, s.combatant, { itemId: "i1", entryKey: "go-dark|will-o-wisp", mode: "on" }, s.deps);
    expect(s.actor.toggleRollOption).toHaveBeenCalledWith("all", "go-dark", "i1", true);
    expect(s.actor.decreaseCondition).not.toHaveBeenCalled();
    expect(s.item.toMessage).toHaveBeenCalled();
    expect(s.flags.activeToggles).toEqual([{ stateKey: "go-dark|will-o-wisp", itemId: "i1", regionIds: [] }]);
    expect(out).toMatchObject({ performed: true, tone: "success", attacks: 0, text: goDarkEntry.summary });
    expect(out.gmNote).toMatch(/not modeled: Shock attack reveal .*#1394 reveal adds Hidden when the shock Strike is rolled/);
  });

  it("Go Dark off: reverses the same way and clears the recorded state", async () => {
    const s = setup({ name: "Go Dark", html: WISP_HTML, flags: { activeToggles: [{ stateKey: "go-dark|will-o-wisp", itemId: "i1", regionIds: [] }] } });
    const out = await executeNpcProseCandidate(s.combat, s.combatant, { itemId: "i1", entryKey: "go-dark|will-o-wisp", mode: "off" }, s.deps);
    expect(s.actor.toggleRollOption).toHaveBeenCalledWith("all", "go-dark", "i1", false);
    expect(s.flags.activeToggles).toBeUndefined();
    expect(out.text).toBe(goDarkEntry.offSummary);
  });

  it("refuses a stale candidate: already on, off when not on, wrong entry, or a changed description", async () => {
    const on = setup({ name: "Go Dark", html: WISP_HTML, flags: { activeToggles: [{ stateKey: "go-dark|will-o-wisp", itemId: "i1", regionIds: [] }] } });
    expect(await executeNpcProseCandidate(on.combat, on.combatant, { itemId: "i1", entryKey: "go-dark|will-o-wisp", mode: "on" }, on.deps)).toEqual({ performed: false });
    const off = setup({ name: "Go Dark", html: WISP_HTML });
    expect(await executeNpcProseCandidate(off.combat, off.combatant, { itemId: "i1", entryKey: "go-dark|will-o-wisp", mode: "off" }, off.deps)).toEqual({ performed: false });
    expect(await executeNpcProseCandidate(off.combat, off.combatant, { itemId: "i1", entryKey: "nope", mode: "on" }, off.deps)).toEqual({ performed: false });
    const changed = setup({ name: "Go Dark", html: "<p>Reworded.</p>" });
    expect(await executeNpcProseCandidate(changed.combat, changed.combatant, { itemId: "i1", entryKey: "go-dark|will-o-wisp", mode: "on" }, changed.deps)).toEqual({ performed: false });
    expect(changed.actor.toggleRollOption).not.toHaveBeenCalled();
  });

  it("a toggle that cannot be flipped leaves the action unspent", async () => {
    const s = setup({ name: "Go Dark", html: WISP_HTML });
    s.actor.toggleRollOption.mockRejectedValue(new Error("boom"));
    expect(await executeNpcProseCandidate(s.combat, s.combatant, { itemId: "i1", entryKey: "go-dark|will-o-wisp", mode: "on" }, s.deps)).toEqual({ performed: false });
    expect(s.item.toMessage).not.toHaveBeenCalled();
  });

  it("Belly Grease: creates the uneven zone centered on the token, 150 px for a 5-ft emanation around a 1-square token", async () => {
    const s = setup({ name: "Belly Grease", html: GREASE_HTML });
    const out = await executeNpcProseCandidate(s.combat, s.combatant, { itemId: "i1", entryKey: "belly-grease|slurk", mode: "on" }, s.deps);
    expect(out.performed).toBe(true);
    expect(s.regions).toHaveLength(1);
    expect(s.regions[0].shapes[0]).toMatchObject({ type: "circle", x: 250, y: 350, radius: 150 });
    expect(s.regions[0].flags["pf2e-dungeon-crawl"].zone).toMatchObject({ itemKey: "belly-grease|slurk", sourceTokenId: "tk1", followsSource: false });
    expect(s.flags.activeToggles).toBeUndefined();
  });

  it("Belly Grease with a failed region creation spends nothing (no card)", async () => {
    const s = setup({ name: "Belly Grease", html: GREASE_HTML, sceneCreate: vi.fn(async () => { throw new Error("no region"); }) });
    expect(await executeNpcProseCandidate(s.combat, s.combatant, { itemId: "i1", entryKey: "belly-grease|slurk", mode: "on" }, s.deps)).toEqual({ performed: false });
    expect(s.item.toMessage).not.toHaveBeenCalled();
  });

  it("Conjure Storm on then off: native toggle + a following zone excluding exactly the source; off removes the zone", async () => {
    const s = setup({ name: "Conjure Storm", html: STORM_HTML });
    await executeNpcProseCandidate(s.combat, s.combatant, { itemId: "i1", entryKey: "conjure-storm|dragon-turtle", mode: "on" }, s.deps);
    expect(s.actor.toggleRollOption).toHaveBeenCalledWith("all", "conjure-storm", "i1", true);
    expect(s.regions).toHaveLength(1);
    expect(s.flags.activeToggles[0]).toMatchObject({ stateKey: "conjure-storm|dragon-turtle", regionIds: [s.regions[0].id] });
    const zone = s.regions[0].flags["pf2e-dungeon-crawl"].zone;
    expect(zone).toMatchObject({ followsSource: true, expiresAtWorldTime: null });
    expect(zone.terrain).toMatchObject({ kind: "rubble", appliesToModes: ["fly", "swim"], excludeSourceTokenId: "tk1" });
    const out = await executeNpcProseCandidate(s.combat, s.combatant, { itemId: "i1", entryKey: "conjure-storm|dragon-turtle", mode: "off" }, s.deps);
    expect(s.actor.toggleRollOption).toHaveBeenLastCalledWith("all", "conjure-storm", "i1", false);
    expect(s.regions).toHaveLength(0);
    expect(out.removedZones).toBe(1);
  });

  it("runs each step in order; a failing step is reported but later steps still run", async () => {
    const entry = {
      ...structuredClone(TABLE[1]), key: "multi|x", name: "Multi", fixture: { name: "Multi", cost: 1, descriptionHash: descriptionHash("<p>m</p>") },
      steps: [
        { op: "applyCondition", target: "self", slug: "dazzled", value: 1, duration: 60 },
        { op: "applyEffect", target: "self", rules: [{ key: "FlatModifier", selector: "ac", value: 1 }], duration: 60 },
        { op: "applyCondition", target: "self", slug: "concealed", duration: "untilEndOfNextTurn" },
        { op: "note", text: "GM adjudicates the grease" },
      ],
    };
    const s = setup({ name: "Multi", html: "<p>m</p>" });
    s.deps.table = [entry];
    s.deps.createTimedEffectFromRules.mockRejectedValue(new Error("effect failed"));
    const out = await executeNpcProseCandidate(s.combat, s.combatant, { itemId: "i1", entryKey: "multi|x", mode: "on" }, s.deps);
    expect(s.actor.increaseCondition).toHaveBeenNthCalledWith(1, "dazzled", { value: 1 });
    expect(s.actor.increaseCondition).toHaveBeenNthCalledWith(2, "concealed");
    expect(s.deps.record).toHaveBeenCalledTimes(2);
    expect(s.deps.record.mock.calls[0][1]).toMatchObject({ conditionSlug: "dazzled", targetId: "cb1" });
    expect(s.deps.record.mock.calls[1][1]).toMatchObject({ conditionSlug: "concealed", expiry: { untilRoundTurn: { round: 3, turn: 2 } } });
    expect(out.tone).toBe("neutral");
    expect(out.text).toMatch(/partly applied/);
    expect(out.gmNote).toMatch(/step failed \(applyEffect: effect failed\)/);
    expect(out.gmNote).toMatch(/GM adjudicates the grease/);
  });

  it("spends a frequency use when turning on", async () => {
    const s = setup({ name: "Go Dark", html: WISP_HTML });
    s.item.system.frequency = { value: 1, max: 1 };
    await executeNpcProseCandidate(s.combat, s.combatant, { itemId: "i1", entryKey: "go-dark|will-o-wisp", mode: "on" }, s.deps);
    expect(s.item.update).toHaveBeenCalledWith({ "system.frequency.value": 0 });
  });
});

describe("endProseToggles (#984)", () => {
  it("turns every toggle still on off at combat end and clears the record", async () => {
    const s = setup({ name: "Go Dark", html: WISP_HTML, flags: { activeToggles: [{ stateKey: "go-dark|will-o-wisp", itemId: "i1", regionIds: [] }] } });
    await endProseToggles(s.combat, s.deps);
    expect(s.actor.toggleRollOption).toHaveBeenCalledWith("all", "go-dark", "i1", false);
    expect(s.flags.activeToggles).toBeUndefined();
  });

  it("never throws and tolerates a combatant with no toggles", async () => {
    const s = setup({ name: "Go Dark", html: WISP_HTML });
    await expect(endProseToggles(s.combat, s.deps)).resolves.toBeUndefined();
    expect(s.actor.toggleRollOption).not.toHaveBeenCalled();
  });
});

describe("ink cloud: water requirement, obscure zone, recharge (#1774)", () => {
  const INK_HTML = "<p>The octopus releases ink.</p>";
  const inkEntry = (over = {}) => ({
    key: "ink-cloud|test", name: "Ink Cloud", source: "x", cost: 1, requirements: ["onTerrain:water"], recharge: "2d6",
    limitations: ["creatures inside the cloud can't use their sense of smell"],
    steps: [
      { op: "createZone", shape: "emanation", distanceFeet: 30, center: "self", duration: 60, followsSource: false, obscure: { blocksSight: false } },
      { op: "note", text: "exposed creatures face kraken ink poison" },
    ],
    summary: "Ink Cloud: 30 ft cloud", reviewer: "r", fixture: { name: "Ink Cloud", cost: 1, descriptionHash: descriptionHash(INK_HTML) }, ...over,
  });
  const cand = { itemId: "i1", entryKey: "ink-cloud|test", mode: "on" };
  function inkSetup({ kinds = new Set(["water"]), entry = inkEntry(), sceneCreate } = {}) {
    const s = setup({ name: "Ink Cloud", html: INK_HTML, sceneCreate });
    s.deps.table = [entry];
    s.deps.actionItemSlug = (i) => i.name.toLowerCase().replace(/[^a-z0-9]+/g, "-");
    s.deps.terrainKindsAt = vi.fn(() => kinds);
    s.deps.setAbilityRecharge = vi.fn(async () => {});
    return s;
  }

  it("a performed obscure zone is created with obscure, 60 s, the radius, followsSource false, and the region id recorded", async () => {
    const s = inkSetup();
    const out = await executeNpcProseCandidate(s.combat, s.combatant, cand, s.deps);
    expect(out.performed).toBe(true);
    expect(s.regions).toHaveLength(1);
    expect(s.regions[0].shapes[0]).toMatchObject({ type: "circle", x: 250, y: 350, radius: 650 });
    expect(s.regions[0].behaviors).toEqual([]);
    expect(s.regions[0].flags["pf2e-dungeon-crawl"].zone).toMatchObject({ obscuring: { blocksSight: false }, followsSource: false, itemKey: "ink-cloud|test", sourceTokenId: "tk1" });
    const zone = s.regions[0].flags["pf2e-dungeon-crawl"].zone;
    expect(zone.expiresAtWorldTime - zone.createdAtWorldTime).toBe(60);
    expect(out.text).toBe("Ink Cloud: 30 ft cloud");
  });

  it("re-checks the water requirement: leaving the water returns performed false and creates nothing", async () => {
    const s = inkSetup({ kinds: new Set(["lava"]) });
    expect(await executeNpcProseCandidate(s.combat, s.combatant, cand, s.deps)).toEqual({ performed: false });
    expect(s.regions).toHaveLength(0);
    expect(s.item.toMessage).not.toHaveBeenCalled();
    expect(s.deps.setAbilityRecharge).not.toHaveBeenCalled();
    const unreadable = inkSetup({ kinds: null });
    expect(await executeNpcProseCandidate(unreadable.combat, unreadable.combatant, cand, unreadable.deps)).toEqual({ performed: false });
    const noDep = inkSetup();
    delete noDep.deps.terrainKindsAt;
    expect(await executeNpcProseCandidate(noDep.combat, noDep.combatant, cand, noDep.deps)).toEqual({ performed: false });
  });

  it("a failed region creation leaves the action unspent and does not recharge", async () => {
    const s = inkSetup({ sceneCreate: vi.fn(async () => { throw new Error("no region"); }) });
    expect(await executeNpcProseCandidate(s.combat, s.combatant, cand, s.deps)).toEqual({ performed: false });
    expect(s.item.toMessage).not.toHaveBeenCalled();
    expect(s.deps.setAbilityRecharge).not.toHaveBeenCalled();
  });

  it("records the recharge once, with the entry's formula, after a performed use", async () => {
    const s = inkSetup();
    await executeNpcProseCandidate(s.combat, s.combatant, cand, s.deps);
    expect(s.deps.setAbilityRecharge).toHaveBeenCalledTimes(1);
    expect(s.deps.setAbilityRecharge).toHaveBeenCalledWith(s.combat, "cb1", "ink-cloud", "2d6");
  });

  it("an entry without recharge never calls setAbilityRecharge", async () => {
    const s = inkSetup({ entry: inkEntry({ recharge: undefined }) });
    await executeNpcProseCandidate(s.combat, s.combatant, cand, s.deps);
    expect(s.deps.setAbilityRecharge).not.toHaveBeenCalled();
  });

  it("the note step lands in the GM note, with the smell limitation", async () => {
    const s = inkSetup();
    const out = await executeNpcProseCandidate(s.combat, s.combatant, cand, s.deps);
    expect(out.gmNote).toMatch(/exposed creatures face kraken ink poison/);
    expect(out.gmNote).toMatch(/not modeled: creatures inside the cloud can't use their sense of smell/);
  });
});
