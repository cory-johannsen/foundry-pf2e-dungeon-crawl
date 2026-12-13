import { describe, it, expect, beforeEach, vi } from "vitest";
import { readFileSync } from "node:fs";
import { collectSkillRerollOptions, commitSkillRerollRecord, commitSkillReroll } from "../scripts/npc-skill-reaction-rolls.mjs";
import { installCheckRollWrapper, rerollDeciderFor } from "../scripts/check-roll-intercept.mjs";
import { reserveSaveRerollReactor, resetInterceptionState } from "../scripts/reaction-intercept.mjs";
import { setSkillReactionTable, validateSkillReactionTable } from "../scripts/npc-skill-reactions.mjs";

// #1893: Halfling Luck (two texts) and Fate's Threads over the REAL pf2e 8.7.2 items
// (tests/fixtures/npc-skill-reactions-slice.json) through the real table, collector, wrapper and commit.
// The rows that are `off` (Rewind Fate, Indispensable Savvy, Guidance Through Tales) offer nothing.

const MODULE = "pf2e-dungeon-crawl";
const GRID = 100;
const slice = JSON.parse(readFileSync(new URL("./fixtures/npc-skill-reactions-slice.json", import.meta.url), "utf8"));
const raw = JSON.parse(readFileSync(new URL("../data/npc-skill-reactions.json", import.meta.url), "utf8"));
const table = validateSkillReactionTable(raw).entries;
const HASH = { thiarvo: "1bb5fb130c8e20", paga: "05fa03a20c3850", fates: "0b659166a16ea6", rewind: "0b259ebc20f4d2", savvy: "13a60f3572150a", guidance: "1fd850772059d1" };

/** A live-shaped item: pf2e derives `frequency.value` from `max` on an actor-owned action; `update` writes it back. */
function realItem(hash, { liveFrequency = true, value = null } = {}) {
  const r = slice.find((x) => x.descriptionHash === hash && x.system.actionType.value === "reaction");
  if (!r) throw new Error(`no fixture item ${hash}`);
  const system = JSON.parse(JSON.stringify(r.system));
  if (system.frequency && liveFrequency) system.frequency.value = value ?? system.frequency.value ?? system.frequency.max;
  if (system.frequency && !liveFrequency) delete system.frequency.value; // the compendium shape
  const item = { id: `item-${hash}`, type: "action", name: r.name, system, updates: [] };
  item.update = vi.fn(async (data) => {
    item.updates.push(data);
    if ("system.frequency.value" in data) system.frequency.value = data["system.frequency.value"];
  });
  return item;
}

function installFoundryStubs() {
  globalThis.CONST = { WALL_MOVEMENT_TYPES: { NONE: 0, NORMAL: 20 }, WALL_DOOR_TYPES: { NONE: 0, DOOR: 1 }, WALL_DOOR_STATES: { CLOSED: 0, OPEN: 1, LOCKED: 2 } };
  globalThis.foundry = { utils: { randomID: () => "rid", escapeHTML: (s) => String(s) } };
  globalThis.ChatMessage = { calls: [], create: vi.fn(async (data) => { ChatMessage.calls.push(data); return { id: `m${ChatMessage.calls.length}`, ...data }; }), getWhisperRecipients: () => [{ id: "gm1" }] };
  globalThis.game = {
    user: { id: "gm1", isGM: true },
    users: { activeGM: { isSelf: true } },
    i18n: { format: (k, d) => `${k}|${JSON.stringify(d)}`, localize: (k) => k },
    messages: { contents: [] },
    combats: { contents: [], get(id) { return this.contents.find((c) => c.id === id) ?? null; } },
    settings: { get: () => undefined },
    actors: { party: { members: [] } },
  };
}

function combatant({ id, x = 0, y = 0, disposition = -1, items = [], agentControlled = true, name = id }) {
  const flags = { agentControlled };
  return {
    id, name, tokenId: `${id}-token`, isDefeated: false,
    token: { id: `${id}-token`, x, y, width: 1, height: 1, disposition },
    getFlag: (_m, key) => flags[key],
    actor: { id: `${id}-actor`, uuid: `Actor.${id}`, type: "npc", items },
  };
}

function makeCombat(combatants, { round = 1 } = {}) {
  const flags = { dungeonSlot: 1 };
  const combat = {
    id: "combat1", round, started: true,
    combatants: Object.assign([...combatants], { get: (id) => combatants.find((c) => c.id === id) }),
    scene: { id: "scene1", grid: { size: GRID, distance: 5 }, tokens: [] },
    getFlag: (_m, key) => flags[key],
    setFlag: async (_m, key, value) => { flags[key] = value; },
    flags,
  };
  game.combats.contents.push(combat);
  return combat;
}

const ctx = (over = {}) => ({ type: "skill-check", slug: "athletics", dc: 20, options: [], ...over });

beforeEach(() => {
  resetInterceptionState(); // the local reservations are module state
  installFoundryStubs();
  setSkillReactionTable(table);
});

describe("collectSkillRerollOptions: Halfling Luck, the creature's own roll (#1893)", () => {
  it.each([["thiarvo"], ["paga"]])("offers %s's real item for its own skill check and its own saving throw", (who) => {
    const item = realItem(HASH[who]);
    const halfling = combatant({ id: "h", items: [item] });
    const combat = makeCombat([halfling]);
    for (const type of ["skill-check", "saving-throw"]) {
      const out = collectSkillRerollOptions(combat, halfling, ctx({ type }));
      expect(out, `${who} ${type}`).toHaveLength(1);
      expect(out[0]).toMatchObject({ reactor: halfling, item, row: { key: `skill-reaction|halfling-luck-${who}`, kind: "ownReroll" } });
    }
  });

  it("offers nothing for an attack roll or a perception check (the text names a skill check or a saving throw)", () => {
    const halfling = combatant({ id: "h", items: [realItem(HASH.thiarvo)] });
    const combat = makeCombat([halfling]);
    expect(collectSkillRerollOptions(combat, halfling, ctx({ type: "attack-roll" }))).toEqual([]);
    expect(collectSkillRerollOptions(combat, halfling, ctx({ type: "perception-check" }))).toEqual([]);
  });

  it("offers nothing for ANOTHER creature's roll", () => {
    const halfling = combatant({ id: "h", items: [realItem(HASH.thiarvo)] });
    const other = combatant({ id: "o", x: 100 });
    const combat = makeCombat([halfling, other]);
    expect(collectSkillRerollOptions(combat, other, ctx())).toEqual([]);
  });

  it("offers nothing once the single use is spent (live value 0) and a compendium-shaped item still has its max", () => {
    const spent = combatant({ id: "h", items: [realItem(HASH.thiarvo, { value: 0 })] });
    expect(collectSkillRerollOptions(makeCombat([spent]), spent, ctx())).toEqual([]);
    installFoundryStubs();
    const fresh = combatant({ id: "h", items: [realItem(HASH.thiarvo, { liveFrequency: false })] });
    expect(collectSkillRerollOptions(makeCombat([fresh]), fresh, ctx())).toHaveLength(1);
  });

  it("offers nothing with the reaction spent this round, locally reserved, a defeated reactor or a player-controlled reactor", () => {
    const h = combatant({ id: "h", items: [realItem(HASH.thiarvo)] });
    const combat = makeCombat([h]);
    combat.flags.reactionUsed = { h: 1 };
    expect(collectSkillRerollOptions(combat, h, ctx())).toEqual([]);
    combat.flags.reactionUsed = {};
    reserveSaveRerollReactor(h, combat);
    expect(collectSkillRerollOptions(combat, h, ctx())).toEqual([]);
    const h2 = combatant({ id: "h2", items: [realItem(HASH.thiarvo)] });
    const c2 = makeCombat([h2], { round: 2 });
    h2.isDefeated = true;
    expect(collectSkillRerollOptions(c2, h2, ctx())).toEqual([]);
    const pcLike = combatant({ id: "p", items: [realItem(HASH.thiarvo)], agentControlled: false });
    expect(collectSkillRerollOptions(makeCombat([pcLike], { round: 3 }), pcLike, ctx())).toEqual([]);
  });

  it("a one-word change to the item text disables the row", () => {
    const item = realItem(HASH.thiarvo);
    item.system.description.value = item.system.description.value.replace("fails", "succeeds at");
    const h = combatant({ id: "h", items: [item] });
    expect(collectSkillRerollOptions(makeCombat([h]), h, ctx())).toEqual([]);
  });

  it("a table row switched off offers nothing", () => {
    setSkillReactionTable(table.map((r) => (r.key === "skill-reaction|halfling-luck-thiarvo" ? { ...r, status: "off", reason: "switched off in this test" } : r)));
    const h = combatant({ id: "h", items: [realItem(HASH.thiarvo)] });
    expect(collectSkillRerollOptions(makeCombat([h]), h, ctx())).toEqual([]);
  });
});

describe("collectSkillRerollOptions: Fate's Threads, an ally it can see within 30 feet (#1893)", () => {
  const setup = ({ allyX = 300, allyDisposition = -1, walls = [] } = {}) => {
    const anadi = combatant({ id: "anadi", items: [realItem(HASH.fates)] });
    const ally = combatant({ id: "ally", x: allyX, disposition: allyDisposition });
    const combat = makeCombat([anadi, ally]);
    combat.scene.walls = { contents: walls };
    return { anadi, ally, combat };
  };

  it("offers the real item for an ally's skill check or saving throw within 30 feet (six squares)", () => {
    const { anadi, ally, combat } = setup({ allyX: 600 });
    for (const type of ["skill-check", "saving-throw"]) {
      const out = collectSkillRerollOptions(combat, ally, ctx({ type }));
      expect(out).toHaveLength(1);
      expect(out[0]).toMatchObject({ reactor: anadi, row: { key: "skill-reaction|fates-threads", kind: "allyReroll" } });
    }
  });

  it("not beyond 30 feet, not its own roll, not an enemy's roll, not an attack roll", () => {
    const far = setup({ allyX: 700 });
    expect(collectSkillRerollOptions(far.combat, far.ally, ctx())).toEqual([]);
    installFoundryStubs();
    const near = setup();
    expect(collectSkillRerollOptions(near.combat, near.anadi, ctx())).toEqual([]); // "an ally": not itself
    expect(collectSkillRerollOptions(near.combat, near.ally, ctx({ type: "attack-roll" }))).toEqual([]);
    installFoundryStubs();
    const enemy = setup({ allyDisposition: 1 });
    expect(collectSkillRerollOptions(enemy.combat, enemy.ally, ctx())).toEqual([]);
  });

  it("not an ally it cannot see (a wall between them), and the same ally with the wall gone", () => {
    const wall = { c: [200, 0, 200, 100], move: 20, door: 0, ds: 0 };
    const blocked = setup({ walls: [wall] });
    expect(collectSkillRerollOptions(blocked.combat, blocked.ally, ctx())).toEqual([]);
    blocked.combat.scene.walls = { contents: [{ ...wall, door: 1, ds: 1 }] }; // an open door blocks nothing
    expect(collectSkillRerollOptions(blocked.combat, blocked.ally, ctx())).toHaveLength(1);
  });

  it("is spent after three uses (live frequency 0) and with its reaction used", () => {
    const anadi = combatant({ id: "anadi", items: [realItem(HASH.fates, { value: 0 })] });
    const ally = combatant({ id: "ally", x: 300 });
    expect(collectSkillRerollOptions(makeCombat([anadi, ally]), ally, ctx())).toEqual([]);
    installFoundryStubs();
    const s = setup();
    s.combat.flags.reactionUsed = { anadi: 1 };
    expect(collectSkillRerollOptions(s.combat, s.ally, ctx())).toEqual([]);
  });
});

describe("the off rows offer nothing (#1893)", () => {
  it.each([["rewind"], ["savvy"], ["guidance"]])("%s", (who) => {
    const reactor = combatant({ id: "r", items: [realItem(HASH[who])] });
    const roller = combatant({ id: "x", x: 100, disposition: who === "rewind" ? 1 : -1 });
    const combat = makeCombat([reactor, roller]);
    for (const type of ["skill-check", "saving-throw", "attack-roll"]) {
      expect(collectSkillRerollOptions(combat, roller, ctx({ type }))).toEqual([]);
      expect(collectSkillRerollOptions(combat, reactor, ctx({ type }))).toEqual([]);
    }
  });
});

describe("commitSkillRerollRecord: the active GM spends the reaction and the use (#1893)", () => {
  const record = (over = {}) => ({ commitId: "c1", combatId: "combat1", reactorId: "h", rowKey: "skill-reaction|halfling-luck-thiarvo", itemId: `item-${HASH.thiarvo}`, rollerId: "h", round: 1, type: "skill-check", dc: 20, ...over });

  it("marks the reaction used, spends one use on the item's frequency, announces it", async () => {
    const item = realItem(HASH.thiarvo);
    const h = combatant({ id: "h", items: [item] });
    const combat = makeCombat([h]);
    expect(await commitSkillRerollRecord(combat, record())).toBe(true);
    expect(combat.flags.reactionUsed).toEqual({ h: 1 });
    expect(item.updates).toEqual([{ "system.frequency.value": 0 }]);
    expect(ChatMessage.calls.at(-1).content).toContain("Halfling Luck");
  });

  it("Fate's Threads goes 3 -> 2 and never below zero; the use survives on the item (a reload re-reads it)", async () => {
    const item = realItem(HASH.fates);
    const anadi = combatant({ id: "anadi", items: [item] });
    const ally = combatant({ id: "ally", x: 300 });
    const combat = makeCombat([anadi, ally]);
    const rec = record({ reactorId: "anadi", rollerId: "ally", rowKey: "skill-reaction|fates-threads", itemId: `item-${HASH.fates}` });
    expect(await commitSkillRerollRecord(combat, rec)).toBe(true);
    expect(item.system.frequency.value).toBe(2);
    combat.flags.reactionUsed = {};
    item.system.frequency.value = 0;
    expect(await commitSkillRerollRecord(combat, rec)).toBe(false); // spent: nothing below zero
    expect(item.system.frequency.value).toBe(0);
  });

  it.each([
    ["a different round", { round: 2 }],
    ["an unknown reactor", { reactorId: "ghost" }],
    ["an unknown roller", { rollerId: "ghost" }],
    ["an item the reactor does not carry", { itemId: "nope" }],
    ["a row that does not match the item", { rowKey: "skill-reaction|fates-threads" }],
  ])("a stale record (%s) spends nothing", async (_n, over) => {
    const item = realItem(HASH.thiarvo);
    const h = combatant({ id: "h", items: [item] });
    const combat = makeCombat([h]);
    expect(await commitSkillRerollRecord(combat, record(over))).toBe(false);
    expect(combat.flags.reactionUsed).toBeUndefined();
    expect(item.update).not.toHaveBeenCalled();
  });

  it("a reaction already spent this round is not spent twice", async () => {
    const item = realItem(HASH.thiarvo);
    const h = combatant({ id: "h", items: [item] });
    const combat = makeCombat([h]);
    combat.flags.reactionUsed = { h: 1 };
    expect(await commitSkillRerollRecord(combat, record())).toBe(false);
    expect(item.update).not.toHaveBeenCalled();
  });

  it("a one-word-changed item or a switched-off row spends nothing", async () => {
    const item = realItem(HASH.thiarvo);
    item.system.description.value += "<p>Extra.</p>";
    const h = combatant({ id: "h", items: [item] });
    const combat = makeCombat([h]);
    expect(await commitSkillRerollRecord(combat, record())).toBe(false);
    expect(item.update).not.toHaveBeenCalled();
  });
});

describe("commitSkillReroll: the createChatMessage handler (#1893)", () => {
  const msg = (rec) => ({ flags: { [MODULE]: { skillReroll: rec } } });
  const rec = { commitId: "once", combatId: "combat1", reactorId: "h", rowKey: "skill-reaction|halfling-luck-thiarvo", itemId: `item-${HASH.thiarvo}`, rollerId: "h", round: 1, type: "skill-check", dc: 20 };

  it("commits once per commitId (a duplicate delivery is ignored) and ignores a card with no flag", async () => {
    const item = realItem(HASH.thiarvo);
    const combat = makeCombat([combatant({ id: "h", items: [item] })]);
    await commitSkillReroll({ flags: {} });
    await commitSkillReroll(msg({ ...rec, commitId: "dup" }));
    await commitSkillReroll(msg({ ...rec, commitId: "dup" }));
    expect(item.update).toHaveBeenCalledTimes(1);
    expect(combat.flags.reactionUsed).toEqual({ h: 1 });
    expect(ChatMessage.calls).toHaveLength(1); // one announcement, no stale-commit whisper from the duplicate
  });

  it("is a no-op off the active GM's client and never throws", async () => {
    const item = realItem(HASH.thiarvo);
    makeCombat([combatant({ id: "h", items: [item] })]);
    game.users.activeGM = { isSelf: false };
    game.user.isGM = false;
    await commitSkillReroll(msg({ ...rec, commitId: "nongm" }));
    expect(item.update).not.toHaveBeenCalled();
    game.users.activeGM = { isSelf: true };
    game.user.isGM = true;
    await expect(commitSkillReroll(msg({ ...rec, commitId: "nocombat", combatId: "nope" }))).resolves.toBeUndefined();
  });

  it("a stale record is whispered to the GM and the card stands", async () => {
    const item = realItem(HASH.thiarvo);
    makeCombat([combatant({ id: "h", items: [item] })], { round: 5 });
    await commitSkillReroll(msg({ ...rec, commitId: "stale" }));
    expect(item.update).not.toHaveBeenCalled();
    expect(ChatMessage.calls.at(-1).whisper).toEqual(["gm1"]);
  });
});

describe("end to end through the real wrapper, collector and commit (#1893)", () => {
  const roll = (total, degreeOfSuccess) => ({ total, degreeOfSuccess, dice: [{ faces: 20, results: [{ result: 9, active: true }] }] });
  /** A message that applies dotted updateSource patches the way a ChatMessage does. */
  function fakeMessage(total) {
    const data = { total, flags: {} };
    return {
      data,
      flavor: "",
      updateSource(patch) {
        for (const [path, value] of Object.entries(patch)) {
          if (path === "flavor") { data.flavor = value; continue; }
          const keys = path.split(".");
          let o = data;
          for (const k of keys.slice(0, -1)) o = o[k] ??= {};
          o[keys.at(-1)] = value;
        }
      },
      toObject: () => data,
    };
  }
  const wire = (reactor, combat) => {
    const first = { roll: roll(8, 1), message: fakeMessage(8) };
    const second = { roll: roll(26, 2), message: fakeMessage(26) };
    const queue = [first, second];
    const original = vi.fn(async (_c, _x, ev, cb) => {
      const n = queue.shift();
      await cb?.(n.roll, n.roll.degreeOfSuccess === 1 ? "failure" : "success", n.message, ev);
      return n.roll;
    });
    const checkClass = { roll: original };
    installCheckRollWrapper({
      checkClass,
      rerollDecider: (check, context) =>
        rerollDeciderFor(combat, { collectOptions: () => [], randomId: () => "e2e", skillReroll: { collectOptions: collectSkillRerollOptions, reserve: reserveSaveRerollReactor } })(check, context),
    });
    return { checkClass, original, first, second };
  };
  const context = (id = "e2e-h") => ({ type: "skill-check", token: { id: `${id}-token` }, actor: { id: `${id}-actor` }, dc: { value: 20 }, domains: ["athletics"], options: new Set(), createMessage: true });

  it("Halfling Luck: a failed check is rerolled once, the new result is the one card, and the GM's commit spends the reaction and the day's use", async () => {
    const item = realItem(HASH.thiarvo);
    const h = combatant({ id: "e2e-h", items: [item] });
    const combat = makeCombat([h]);
    const { checkClass, original, second } = wire(h, combat);
    const result = await checkClass.roll({ slug: "athletics" }, context());
    expect(result).toBe(second.roll);
    expect(original).toHaveBeenCalledTimes(2);
    expect(ChatMessage.calls).toHaveLength(1);
    const card = ChatMessage.calls[0];
    expect(card.total).toBe(26);
    expect(card.flags[MODULE].skillReroll).toMatchObject({ commitId: "e2e", reactorId: "e2e-h", rollerId: "e2e-h", rowKey: "skill-reaction|halfling-luck-thiarvo", itemId: `item-${HASH.thiarvo}`, round: 1, type: "skill-check", dc: 20 });
    // the reaction is reserved locally the moment the reroll happens: a second roll this round offers nothing
    expect(collectSkillRerollOptions(combat, h, ctx())).toEqual([]);
    await commitSkillReroll({ flags: card.flags });
    expect(combat.flags.reactionUsed).toEqual({ "e2e-h": 1 });
    expect(item.system.frequency.value).toBe(0);
  });

  it("with the item's use already spent the same roll is one plain roll", async () => {
    const h = combatant({ id: "e2e-spent", items: [realItem(HASH.thiarvo, { value: 0 })] });
    const combat = makeCombat([h]);
    const { checkClass, original } = wire(h, combat);
    await checkClass.roll({ slug: "athletics" }, context("e2e-spent"));
    expect(original).toHaveBeenCalledTimes(1);
  });
});

describe("module.mjs wiring (#1893)", () => {
  it("imports commitSkillReroll once and registers it once on createChatMessage", () => {
    const src = readFileSync(new URL("../scripts/module.mjs", import.meta.url), "utf8");
    expect(src.match(/import \{ commitSkillReroll \} from "\.\/npc-skill-reaction-rolls\.mjs";/g) ?? []).toHaveLength(1);
    expect(src.match(/Hooks\.on\("createChatMessage", commitSkillReroll\);/g) ?? []).toHaveLength(1);
  });
});
