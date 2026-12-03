import { describe, it, expect } from "vitest";
import { auditCharacterReactions } from "../tools/audit-character-reactions.mjs";
import { CHARACTER_REACTION_GROUPS } from "../scripts/character-reaction-feats.mjs";

const reaction = (name, category, traits, html) => ({
  name,
  type: "feat",
  system: { category, traits: { value: traits }, actionType: { value: "reaction" }, description: { value: html } },
});

const LESHY =
  "<p><strong>Trigger</strong> You attempt a saving throw against a spell or magical effect, but haven't rolled yet.</p><hr /><p>You focus on the power of a lucky object, granting you a +1 circumstance bonus to your saving throw against the triggering effect.</p>";

describe("auditCharacterReactions", () => {
  const items = [
    reaction("Leshy Superstition", "ancestry", ["leshy"], LESHY),
    reaction("Wizardly Thing", "class", ["wizard"], "<p><strong>Trigger</strong> x</p>"),
    reaction("Mystery", "general", [], "<p>No trigger here.</p>"),
    reaction("Costly", "ancestry", [], "<p><strong>Requirements</strong> You have at least 1 Focus Point.</p>"),
    reaction("Another Leshy", "skill", [], LESHY.replace("Leshy", "Leshy")),
    { name: "Not A Reaction", type: "feat", system: { category: "ancestry", actionType: { value: "action" }, description: { value: "" } } },
  ];
  const { rows, counts } = auditCharacterReactions(items);

  it("ignores non-reactions and sorts rows by name", () => {
    expect(rows.map((r) => r.item)).toEqual(["Another Leshy", "Costly", "Leshy Superstition", "Mystery", "Wizardly Thing"]);
  });
  it("records one outcome per row", () => {
    const by = Object.fromEntries(rows.map((r) => [r.item, r]));
    expect(by["Leshy Superstition"]).toMatchObject({ group: "ancestry", offered: true, reason: null, trigger: "saveVsSpell", effect: "saveBonus" });
    expect(by["Wizardly Thing"]).toMatchObject({ group: null, offered: false, reason: "group" });
    expect(by["Mystery"]).toMatchObject({ group: "general-skill", offered: false, reason: "trigger" });
    expect(by["Costly"]).toMatchObject({ offered: false, reason: "focus-cost" });
    expect(by["Another Leshy"]).toMatchObject({ group: "general-skill", offered: false, reason: "trigger" });
  });
  it("counts totals, groups and reasons", () => {
    expect(counts.total).toBe(5);
    expect(counts.offered).toBe(1);
    expect(counts.offeredByGroup).toEqual({ ancestry: 1 });
    expect(counts.byReason).toEqual({ offered: 1, group: 1, trigger: 2, "focus-cost": 1 });
  });
  it("reports a disabled group", () => {
    const enabledGroups = new Set(CHARACTER_REACTION_GROUPS.filter((g) => g !== "ancestry"));
    const out = auditCharacterReactions(items, { enabledGroups });
    expect(out.rows.find((r) => r.item === "Leshy Superstition").reason).toBe("disabled-group");
    expect(out.counts.offered).toBe(0);
  });
});
