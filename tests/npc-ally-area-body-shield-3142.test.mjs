// #3142: Body Shield (the Favored Thrall's 1-action Stride to Ilnaphrae or Xarbaene, then +1 circumstance AC for the adjacent
// vampires) stays NEVER offered: the real item yields no table entry, no regex offer and no vocabulary row, and its LEFT_OUT
// reason (scripts/npc-ally-area-table.mjs) names what no module family does. Real pf2e 8.7.2 item (npc-ally-area-slice.json).
import { readFileSync } from "node:fs";
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { getPendingAgentTurn } from "../scripts/dungeon-combat.mjs";
import { validateAllyAreaTable, setAllyAreaTable, allyAreaEntryFor, LEFT_OUT } from "../scripts/npc-ally-area-table.mjs";
import { parseSelfAbility } from "../scripts/npc-self-parse.mjs";
import { installGlobals, makeCombatant, makeCombat } from "./helpers/feat-execution-fixture.mjs";

const load = (rel) => JSON.parse(readFileSync(new URL(`../${rel}`, import.meta.url), "utf8"));
const slice = load("tests/fixtures/npc-ally-area-slice.json");
const { entries } = validateAllyAreaTable(load("data/npc-ally-area-effects.json"));

beforeEach(() => {
  installGlobals();
  globalThis.game.settings = { get: (_m, key) => (key === "movementStepDelayMs" ? 0 : undefined) };
  globalThis.fromUuid = vi.fn(async () => null);
  setAllyAreaTable(entries);
});
afterEach(() => setAllyAreaTable(null));

function member(id, gx, gy, name, traits) {
  const c = makeCombatant({ id, gx, gy, disposition: -1 });
  c.actor.name = name;
  c.actor.system.traits.value = traits;
  c.actor.system.details = { level: { value: 5 }, languages: { value: [] } };
  c.actor.system.attributes.hp = { value: 100, max: 100, temp: 0 };
  c.actor.conditions = [];
  c.actor.flags = {};
  return c;
}
function setup(item, allies, npc) {
  npc.actor.itemTypes.action = [item];
  npc.actor.items = [item];
  const combat = makeCombat(npc, allies, { picks: [], actionsRemaining: 3, width: 40 });
  combat.turns = [npc, ...allies];
  return combat;
}

describe("Body Shield stays never offered (#3142)", () => {
  const f = () => slice.neverOffered.find((x) => x.name === "Body Shield");
  it("the real item yields no table entry and no offer through the real parse and vocabulary path", async () => {
    expect(f().item.system.actions.value).toBe(1);
    expect(allyAreaEntryFor(f().item, entries)).toBeNull();
    expect(parseSelfAbility(f().item)).toBeNull();
    const thrall = member("npc", 1, 1, "Favored Thrall", ["vampire"]);
    const item = { ...structuredClone(f().item), id: "bs1", slug: null, uuid: "Actor.npc.Item.bs1", getOriginData: () => ({ rollOptions: [] }), update: vi.fn(async () => {}), toMessage: vi.fn(async () => {}) };
    const vamp = member("v", 2, 1, "Ilnaphrae", ["vampire"]);
    const combat = setup(item, [vamp], thrall);
    const vocab = (await getPendingAgentTurn(combat)).npcSelfVocabulary ?? [];
    expect(vocab.find((v) => v.slug === "body-shield")).toBeUndefined();
  });
  it("is recorded as left out with its real reason, in one sentence, and with no entry", () => {
    const l = LEFT_OUT.find((x) => x.name === "Body Shield");
    expect(l.reason).toMatch(/Stride/);
    expect(l.reason).toMatch(/Ilnaphrae/);
    expect(l.reason).toMatch(/Xarbaene/);
    expect(l.reason).toMatch(/\+1 circumstance/);
    expect(l.reason).not.toMatch(/#1758/);
    expect(l.reason.split(/\.\s/)).toHaveLength(1);
    expect(entries.some((e) => e.name === "Body Shield")).toBe(false);
  });
});
