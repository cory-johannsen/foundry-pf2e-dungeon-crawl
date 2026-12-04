import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { classifyRoll, decideRoll } from "../scripts/action-restriction.mjs";

const shapes = JSON.parse(readFileSync(new URL("./fixtures/chat-message-shapes.json", import.meta.url), "utf8"));
const kindOf = (name) => classifyRoll(shapes[name]).kind;

describe("classifyRoll", () => {
  it.each([
    ["strike", "action"], ["spellAttack", "action"], ["spellCast", "action"], ["spellCastContext", "action"],
    ["featAction", "action"], ["featReaction", "reaction"], ["featFree", "free"],
    ["skillAction", "action"], ["skillActionField", "action"],
    ["fortitudeSave", "escapeSave"], ["reflexSave", "escapeSave"],
    ["plainSkill", "other"], ["damage", "other"], ["flatCheck", "other"], ["initiative", "other"],
    ["featPassive", "other"], ["noRoll", "other"], ["unknown", "other"],
  ])("%s -> %s", (name, kind) => expect(kindOf(name)).toBe(kind));

  it("reports the save of a saving throw and a label", () => {
    expect(classifyRoll(shapes.fortitudeSave).save).toBe("fortitude");
    expect(classifyRoll(shapes.strike).label).toBe("Longsword");
    expect(classifyRoll(shapes.skillAction).label).toBe("trip");
  });
  it("never throws and treats garbage as other", () => {
    for (const bad of [null, undefined, 5, { flags: null }, { flags: { pf2e: { context: 3 } } }]) expect(classifyRoll(bad).kind).toBe("other");
  });
});

describe("decideRoll", () => {
  const restriction = { save: "fortitude", restricts: ["action"] };
  const d = (over) => decideRoll({ restriction, kind: "action", label: "x", isOwnTurn: true, ...over });
  it("blocks an action on the own turn", () => expect(d({}).block).toBe(true));
  it("does not block an action on someone else's turn", () => expect(d({ isOwnTurn: false }).block).toBe(false));
  it("never blocks other", () => expect(d({ kind: "other" }).block).toBe(false));
  it("allows the escape save and any save", () => {
    expect(d({ kind: "escapeSave", save: "fortitude" }).block).toBe(false);
    expect(d({ kind: "escapeSave", save: "reflex" }).block).toBe(false);
  });
  it("reaction/free blocked only when restricted, whole duration", () => {
    expect(d({ kind: "reaction", isOwnTurn: false }).block).toBe(false);
    const r = { save: "fortitude", restricts: ["action", "reaction", "free"] };
    expect(d({ restriction: r, kind: "reaction", isOwnTurn: false }).block).toBe(true);
    expect(d({ restriction: r, kind: "free", isOwnTurn: false }).block).toBe(true);
  });
  it("defaults restricts to action", () => {
    expect(decideRoll({ restriction: { save: "fortitude" }, kind: "action", isOwnTurn: true }).block).toBe(true);
    expect(decideRoll({ restriction: { save: "fortitude" }, kind: "reaction", isOwnTurn: true }).block).toBe(false);
  });
  it("allowOnce of the same kind passes and is consumed; another kind does not", () => {
    expect(d({ allowOnce: { kind: "action" } })).toEqual({ block: false, consumeAllowOnce: true });
    expect(d({ allowOnce: { kind: "reaction" } }).block).toBe(true);
  });
  it("a block carries a reason", () => expect(d({}).reason).toMatch(/restricted/));
});
