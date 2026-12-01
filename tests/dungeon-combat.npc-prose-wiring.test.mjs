import { describe, it, expect, vi, beforeAll } from "vitest";
import { readFileSync } from "node:fs";

// #984: the dungeon-combat.mjs wiring -- the table is fetched through the
// module's data path, the prose vocabulary is built from the actor's items,
// and executeNpcSelfCandidate routes family "prose" to the prose executor.
const raw = readFileSync(new URL("../data/npc-prose-abilities.json", import.meta.url), "utf8");
const GO_DARK_HTML = "<p>The will-o'-wisp extinguishes its glow, becoming @UUID[Compendium.pf2e.conditionitems.Item.Invisible]. It can end this effect with another use of this action. If it uses its shock attack while invisible, the arc of electricity lets any observer determine its location, making the will-o'-wisp only @UUID[Compendium.pf2e.conditionitems.Item.Hidden] to all observers until it moves.</p>";

let combatApi;
beforeAll(async () => {
  globalThis.fetch = vi.fn(async () => ({ ok: true, json: async () => JSON.parse(raw) }));
  combatApi = await import("../scripts/dungeon-combat.mjs");
});

function setup() {
  const item = { id: "i1", name: "Go Dark", type: "action", system: { description: { value: GO_DARK_HTML }, frequency: null, actions: { value: 1 }, actionType: { value: "action" }, traits: { value: [] } }, toMessage: vi.fn(), update: vi.fn() };
  const flags = {};
  const actor = {
    type: "npc", items: [item], itemTypes: { action: [item] }, rollOptions: {},
    getFlag: (_ns, k) => flags[k], setFlag: vi.fn(async (_ns, k, v) => { flags[k] = v; }), unsetFlag: vi.fn(),
    toggleRollOption: vi.fn(), hasCondition: () => false,
  };
  const combatant = { id: "cb1", actor, token: { id: "tk1" } };
  const combat = { id: "c1", round: 1, turn: 0, getFlag: () => undefined, combatants: [combatant], scene: { grid: { size: 100, distance: 5 } } };
  return { item, actor, combatant, combat };
}

describe("prose wiring in dungeon-combat (#984)", () => {
  it("computeNpcProseEntries offers Go Dark from the real fixture text (hash matches the shipped table)", async () => {
    const s = setup();
    const entries = await combatApi.computeNpcProseEntries(s.combat, s.combatant, 3);
    expect(entries).toHaveLength(1);
    expect(entries[0]).toMatchObject({ type: "npcSelf", family: "prose", slug: "go-dark:on", mode: "on", cost: 1 });
  });

  it("executeNpcSelfCandidate routes a prose candidate to the prose executor", async () => {
    const s = setup();
    const out = await combatApi.executeNpcSelfCandidate(s.combat, s.combatant, { type: "npcSelf", family: "prose", itemId: "i1", entryKey: "go-dark|will-o-wisp", mode: "on" });
    expect(out.performed).toBe(true);
    expect(s.actor.toggleRollOption).toHaveBeenCalledWith("all", "go-dark", "i1", true);
  });
});
