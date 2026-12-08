// #1209: the GM curse panel's pure collector.
import { describe, it, expect } from "vitest";
import { collectCurseRows, formatCurseDuration, curseStatus } from "../scripts/curse-panel.mjs";

const MODULE = "pf2e-dungeon-crawl";
const effect = (id, curse, system = {}) => ({ id, uuid: `Actor.a.Item.${id}`, name: id, flags: { [MODULE]: { curse } }, system });
const curse = (over = {}) => ({ sourceAbility: "Curse of Darkness", counteractLevel: 7, counteractDC: 28, suppressedUntil: null, removableOnlyBy: null, ...over });
const actor = (id, name, effects = []) => ({ id, uuid: `Actor.${id}`, name, itemTypes: { effect: effects } });
const token = (a) => ({ actor: a });

describe("formatCurseDuration", () => {
  it("reads unlimited, rounds, singular and plural units, and an odd unit", () => {
    expect(formatCurseDuration(effect("e", curse(), { duration: { unit: "unlimited" } }))).toBe("unlimited");
    expect(formatCurseDuration(effect("e", curse(), { duration: { value: 10, unit: "rounds" } }))).toBe("10 rounds");
    expect(formatCurseDuration(effect("e", curse(), { duration: { value: 1, unit: "minutes" } }))).toBe("1 minute");
    expect(formatCurseDuration(effect("e", curse(), { duration: { value: 3, unit: "hours" } }))).toBe("3 hours");
    expect(formatCurseDuration(effect("e", curse(), { duration: { value: 2, unit: "fortnights" } }))).toBe("?");
    expect(formatCurseDuration(effect("e", curse(), { duration: { value: "x", unit: "rounds" } }))).toBe("?");
    expect(formatCurseDuration(effect("e", curse(), {}))).toBe("?");
  });
});

describe("curseStatus", () => {
  it("covers each combination", () => {
    expect(curseStatus(curse())).toBe("");
    expect(curseStatus(curse({ suppressedUntil: { round: 4 } }))).toBe("suppressed until round 4");
    expect(curseStatus(curse({ suppressedUntil: {} }))).toBe("suppressed");
    expect(curseStatus(curse({ removableOnlyBy: "wish" }))).toBe("removable only by Wish");
    expect(curseStatus(curse({ suppressedUntil: { round: 2 }, removableOnlyBy: "wish" }))).toBe("suppressed until round 2; removable only by Wish");
  });
});

describe("collectCurseRows", () => {
  it("is empty for empty input", () => {
    expect(collectCurseRows({})).toEqual([]);
    expect(collectCurseRows({ tokens: [], partyActors: [] })).toEqual([]);
  });

  it("lists a curse once for two tokens of one linked actor that is also in the party", () => {
    const a = actor("a", "Seoni", [effect("e1", curse())]);
    const rows = collectCurseRows({ tokens: [token(a), token(a)], partyActors: [a] });
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ target: "Seoni", source: "Curse of Darkness", level: 7, dc: 28, effectUuid: "Actor.a.Item.e1", actorId: "a" });
  });

  it("does not list an actor that is neither on the scene nor in the party", () => {
    expect(collectCurseRows({ tokens: [], partyActors: [] })).toEqual([]);
    const elsewhere = actor("z", "Elsewhere", [effect("e9", curse())]);
    expect(collectCurseRows({ tokens: [token(actor("a", "A"))], partyActors: [] }).some((r) => r.target === elsewhere.name)).toBe(false);
  });

  it("includes party members who have no token, and ignores effects that are not curses", () => {
    const a = actor("a", "Seoni", [effect("e1", curse()), { id: "x", uuid: "u", flags: {} }]);
    expect(collectCurseRows({ tokens: [], partyActors: [a] })).toHaveLength(1);
  });

  it("passes a null DC through and formats a suppressed Wish-only curse without error", () => {
    const a = actor("a", "Seoni", [effect("e1", curse({ counteractDC: null, suppressedUntil: {}, removableOnlyBy: "wish" }), { duration: { unit: "unlimited" } })]);
    const [row] = collectCurseRows({ tokens: [token(a)] });
    expect(row).toMatchObject({ dc: null, duration: "unlimited", status: "suppressed; removable only by Wish", wishOnly: true });
  });

  it("sorts by target, then by source ability", () => {
    const b = actor("b", "Bram", [effect("e2", curse({ sourceAbility: "Zeal" })), effect("e3", curse({ sourceAbility: "Ache" }))]);
    const a = actor("a", "Amiri", [effect("e1", curse())]);
    expect(collectCurseRows({ tokens: [token(b), token(a)] }).map((r) => `${r.target}/${r.source}`)).toEqual(["Amiri/Curse of Darkness", "Bram/Ache", "Bram/Zeal"]);
  });

  it("skips a token whose actor getter throws, and an actor whose effects are unreadable", () => {
    const bad = { get actor() { throw new Error("boom"); } };
    const broken = { id: "b", name: "Broken", get itemTypes() { throw new Error("nope"); } };
    const good = actor("a", "Seoni", [effect("e1", curse())]);
    expect(collectCurseRows({ tokens: [bad, token(broken), token(good)] })).toHaveLength(1);
  });
});
