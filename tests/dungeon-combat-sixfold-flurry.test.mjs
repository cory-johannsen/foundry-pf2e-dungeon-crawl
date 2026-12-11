import { describe, it, expect, beforeEach } from "vitest";
import { applyAgentDecision, getPendingAgentTurn } from "../scripts/dungeon-combat.mjs";
import { turnState } from "./helpers/feat-execution-fixture.mjs";
import { ability, strike, opponent, setup, installStrikeGlobals } from "./helpers/npc-strike-fixture.mjs";
import { T } from "./helpers/strike-plus-texts.mjs";

// #1763: Sixfold Flurry (Calikang), real compendium text, through the real
// getPendingAgentTurn rebuild and executor.

const SIXFOLD =
  "<p>The calikang makes up to two longsword Strikes and up to four fist Strikes. Each Strike must be against a different target.</p>\n<p>These attacks count toward the calikang's multiple attack penalty, which doesn't increase until after all the attacks are complete.</p>\n<p>For 1 round, the calikang gains a circumstance bonus to their AC equal to the number of Strikes they choose not to take, to a maximum of +4 for taking only two Strikes.</p>\n<p>@UUID[Compendium.pf2e.bestiary-effects.Item.Effect: Sixfold Flurry]</p>";

// The eight squares around the calikang at (1,1).
const CELLS = [[2, 1], [2, 2], [1, 2], [0, 1], [0, 2], [0, 0], [1, 0], [2, 0]];
const foes = (n) => CELLS.slice(0, n).map(([x, y], i) => opponent(`f${i}`, x, y));

beforeEach(() => {
  installStrikeGlobals();
  globalThis.game.packs = {
    get: (id) =>
      id === "pf2e.bestiary-effects"
        ? {
            getIndex: async () => [{ _id: "sf", name: "Effect: Sixfold Flurry" }],
            getDocument: async () => ({
              toObject: () => ({ _id: "sf", name: "Effect: Sixfold Flurry", system: { rules: [{ key: "ChoiceSet", flag: "bonusValue" }, { key: "FlatModifier", selector: "ac" }] } }),
            }),
          }
        : null,
  };
});

function board(n, { strikes } = {}) {
  const longsword = strike("longsword");
  const fist = strike("fist");
  const item = ability({ name: "Sixfold Flurry", description: SIXFOLD, cost: 2 });
  const opponents = foes(n);
  const { npc, combat } = setup({ item, strikes: strikes?.(longsword, fist) ?? [longsword, fist], opponents, picks: [{ type: "npcStrike", slug: "sixfold-flurry", targetId: "f0" }] });
  return { longsword, fist, item, opponents, npc, combat };
}

describe("Sixfold Flurry candidates", () => {
  it("offers one entry per legal total, 2 up to the foes in reach", async () => {
    const { combat } = board(4);
    const vocab = (await getPendingAgentTurn(combat)).npcStrikeVocabulary;
    expect(vocab.map((v) => v.targetIds.length)).toEqual([2, 3, 4]);
    expect(vocab[2].targetIds).toHaveLength(new Set(vocab[2].targetIds).size);
  });

  it("is not offered against a single foe; two foes offer only the total of 2", async () => {
    expect((await getPendingAgentTurn(board(1).combat)).npcStrikeVocabulary).toEqual([]);
    const two = (await getPendingAgentTurn(board(2).combat)).npcStrikeVocabulary;
    expect(two.map((v) => v.targetIds.length)).toEqual([2]);
  });

  it("caps the total at six however many foes are in reach", async () => {
    const vocab = (await getPendingAgentTurn(board(8).combat)).npcStrikeVocabulary;
    expect(vocab.map((v) => v.targetIds.length)).toEqual([2, 3, 4, 5, 6]);
  });

  it("with only the longsword the total is bounded by the two-longsword cap", async () => {
    const { combat } = board(5, { strikes: (longsword) => [longsword] });
    const vocab = (await getPendingAgentTurn(combat)).npcStrikeVocabulary;
    expect(vocab.map((v) => v.targetIds.length)).toEqual([2]);
  });

  it("is described with its total and AC bonus", async () => {
    const vocab = (await getPendingAgentTurn(board(3).combat)).npcStrikeVocabulary;
    expect(vocab[1].summary).toMatch(/^3 Strikes \(up to 2 longsword and up to 4 fist\), one on each of .*; MAP rises after all of them; \+3 circumstance bonus to AC for 1 round$/);
    expect(vocab[0].summary).toMatch(/\+4 circumstance bonus to AC/);
  });

  it("is not offered when the compendium text has changed", async () => {
    const longsword = strike("longsword");
    const fist = strike("fist");
    const item = ability({ name: "Sixfold Flurry", description: SIXFOLD.replace("four fist", "five fist"), cost: 2 });
    const { combat } = setup({ item, strikes: [longsword, fist], opponents: foes(3), picks: [] });
    expect((await getPendingAgentTurn(combat)).npcStrikeVocabulary).toEqual([]);
  });
});

describe("Sixfold Flurry execution", () => {
  async function run(n) {
    const b = board(n);
    const vocab = (await getPendingAgentTurn(b.combat)).npcStrikeVocabulary;
    const entry = vocab.find((v) => v.targetIds.length === n);
    await applyAgentDecision(b.combat, "npc", `npcStrike:ab1:${entry.targetIds.join(",")}`, "r");
    return { ...b, entry };
  }
  const calls = (s) => s.variants[0].roll.mock.calls.length;
  const created = (npc) => npc.actor.createEmbeddedDocuments.mock.calls.map((c) => c[1][0]);

  it("four Strikes: two longswords then two fists, each at a different target, all at the current MAP, then MAP rises by four; AC +2", async () => {
    const { longsword, fist, npc, combat, entry } = await run(4);
    expect(calls(longsword)).toBe(2);
    expect(calls(fist)).toBe(2);
    expect(longsword.variants[1].roll).not.toHaveBeenCalled();
    const targets = [...longsword.variants[0].roll.mock.calls, ...fist.variants[0].roll.mock.calls].map((c) => c[0].target.document);
    expect(new Set(targets).size).toBe(4);
    expect(turnState(combat)).toMatchObject({ actionsRemaining: 1, mapIncrement: 4 });
    const [effect] = created(npc);
    expect(effect.name).toBe("Effect: Sixfold Flurry");
    expect(effect.system.rules[0]).toMatchObject({ key: "ChoiceSet", selection: 2 });
    expect(effect.flags["pf2e-dungeon-crawl"].agentSelfEffect).toBe(true);
    expect(entry.targetIds).toHaveLength(4);
  });

  it("two Strikes: both longswords, AC +4", async () => {
    const { longsword, fist, npc } = await run(2);
    expect(calls(longsword)).toBe(2);
    expect(fist.variants[0].roll).not.toHaveBeenCalled();
    expect(created(npc)[0].system.rules[0].selection).toBe(4);
  });

  it("six Strikes: two longswords and four fists, no AC bonus", async () => {
    const { longsword, fist, npc } = await run(6);
    expect(calls(longsword)).toBe(2);
    expect(calls(fist)).toBe(4);
    expect(created(npc)).toEqual([]);
  });

  it("a Strike that kills its target does not stop the rest", async () => {
    const b = board(3);
    const vocab = (await getPendingAgentTurn(b.combat)).npcStrikeVocabulary;
    const entry = vocab.find((v) => v.targetIds.length === 3);
    b.longsword.variants[0].roll.mockImplementationOnce(async () => {
      b.opponents.find((o) => o.id === entry.targetIds[0]).isDefeated = true;
      globalThis.game.messages.contents.push({ flags: { pf2e: { context: { outcome: "criticalSuccess" } } }, rolls: [{ total: 30, dice: [{ faces: 20, results: [{ result: 15, active: true }] }] }] });
    });
    await applyAgentDecision(b.combat, "npc", `npcStrike:ab1:${entry.targetIds.join(",")}`, "r");
    expect(calls(b.longsword)).toBe(2);
    expect(calls(b.fist)).toBe(1);
  });

  it("Hungry Flurry keeps its own reading", async () => {
    const leaf = strike("leaf");
    const item = ability({ name: "Hungry Flurry", description: T.hungryFlurry, cost: 2 });
    const { combat } = setup({ item, strikes: [leaf], opponents: foes(4), picks: [{ type: "npcStrike", slug: "hungry-flurry", targetId: "f0" }] });
    const [v] = (await getPendingAgentTurn(combat)).npcStrikeVocabulary;
    expect(v.summary).toMatch(/^4 leaf Strikes at -2, one on each of /);
  });
});
