// #1917 Task 4: the AI's Grab Strike candidates say what the Grab releases and prefer a free Grab limb.
import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { buildStrikeCandidates, buildCandidateList, initAgentTurnState } from "../scripts/agent-candidates.mjs";
import { grabHoldsOf } from "../scripts/grab-limb-holds.mjs";
import { checkPf2eDataDir } from "../tools/lib/pf2e-data-dir.mjs";
import { liveCombat, liveCombatant, liveActor } from "./helpers/live-grab-combat.mjs";

const data = checkPf2eDataDir();
const seaSerpent = data.missing ? null : JSON.parse(readFileSync(`${data.packsDir}/pathfinder-monster-core/sea-serpent.json`, "utf8"));

const plainActions = () => [
  { slug: "jaws", label: "Jaws", item: { slug: "jaws", type: "melee", system: { attackEffects: { value: ["grab"] } } } },
  { slug: "tail", label: "Tail", item: { slug: "tail", type: "melee", system: { attackEffects: { value: ["grab"] } } } },
  { slug: "spit", label: "Spit", item: { slug: "spit", type: "melee", system: { attackEffects: { value: [] } } } },
];
const realActions = () => seaSerpent.items.filter((i) => i.type === "melee").map((m) => ({ slug: m.system.slug ?? m.name.toLowerCase(), label: m.name, item: { slug: m.system.slug ?? null, type: "melee", system: { ...m.system } } }));
const realItems = () => seaSerpent.items.filter((i) => i.type === "action").map((i) => ({ ...i, slug: i.system.slug }));

function snakeWith(actions, items, seed) {
  const actor = liveActor("snake", { items });
  actor.system = { actions };
  const snake = liveCombatant("snake", { actor });
  const a = liveCombatant("a", { conditions: ["grabbed"] });
  const b = liveCombatant("b");
  return { snake, a, b, combat: liveCombat([snake, a, b], seed) };
}
const heldSeed = (limb, targetId) => ({ snake: { targets: [{ targetId, targetActorUuid: `Actor.${targetId}`, limb, round: 1, condition: "grabbed" }] } });

describe.each([
  ["plain strike shape", () => plainActions(), () => [{ slug: "grab", name: "Grab", type: "action" }]],
  ["real sea-serpent pack data", () => realActions(), () => realItems()],
])("grabHoldsOf (%s)", (name, actions, items) => {
  const skip = name.startsWith("real") && data.missing;
  it.skipIf(skip)("names the captive each Grab limb holds (null when free) and ignores Strikes without Grab", () => {
    const { snake, combat } = snakeWith(actions(), items(), heldSeed("jaws", "a"));
    const holds = grabHoldsOf(combat, snake);
    expect(holds.jaws).toMatchObject({ targetId: "a", name: "a" });
    expect(holds.tail).toBeNull();
    expect("spit" in holds).toBe(false);
  });
});

describe("buildStrikeCandidates with grabHolds (#1917)", () => {
  const readyActions = [{ slug: "jaws", label: "Jaws", variantCount: 3, reachSquares: 1 }, { slug: "tail", label: "Tail", variantCount: 3, reachSquares: 1 }, { slug: "spit", label: "Spit", variantCount: 3, reachSquares: 1 }];
  const opponents = [{ id: "b", name: "Bob", distanceSquares: 1 }, { id: "a", name: "Ann", distanceSquares: 1 }];
  const grabHolds = { jaws: { targetId: "a", name: "Ann" }, tail: null };
  const by = (list, slug, id) => list.find((c) => c.id === `strike:${slug}:${id}`);

  it("an occupied limb against a different creature says what it releases", () => {
    const list = buildStrikeCandidates({ readyActions, opponents, mapIncrement: 0, grabHolds });
    expect(by(list, "jaws", "b").summary).toContain("releases Ann");
  });
  it("the same creature on its own limb releases nothing", () => {
    const list = buildStrikeCandidates({ readyActions, opponents, mapIncrement: 0, grabHolds });
    expect(by(list, "jaws", "a").summary).not.toContain("releases");
  });
  it("the free Grab limb is preferred over the occupied one, and only then", () => {
    const list = buildStrikeCandidates({ readyActions, opponents, mapIncrement: 0, grabHolds });
    expect(by(list, "tail", "b").preferred).toBe(true);
    expect(by(list, "jaws", "b").preferred).toBeUndefined();
    const noContest = buildStrikeCandidates({ readyActions, opponents, mapIncrement: 0, grabHolds: { jaws: null, tail: null } });
    expect(by(noContest, "tail", "b").preferred).toBeUndefined();
  });
  it("no change for a creature holding nothing, or for a Strike without Grab", () => {
    const none = buildStrikeCandidates({ readyActions, opponents, mapIncrement: 0 });
    const empty = buildStrikeCandidates({ readyActions, opponents, mapIncrement: 0, grabHolds: {} });
    expect(empty).toEqual(none);
    const list = buildStrikeCandidates({ readyActions, opponents, mapIncrement: 0, grabHolds });
    expect(by(list, "spit", "b")).toEqual(by(none, "spit", "b"));
  });
  it("buildCandidateList threads grabHolds through", () => {
    const list = buildCandidateList({ opponents, readyActions, turnState: initAgentTurnState(), grabHolds });
    expect(by(list, "jaws", "b").summary).toContain("releases Ann");
  });
});
