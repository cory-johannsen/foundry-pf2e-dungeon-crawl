import { describe, it, expect } from "vitest";
import { readFileSync, writeFileSync } from "node:fs";
import { descriptionHash } from "../scripts/npc-prose-table.mjs";
import { validateCheckTable, checkEntryFor, LEFT_OUT } from "../scripts/npc-check-abilities.mjs";

// #1761: the audit of every real check-ability text (accepted or left out, with the missing part). Regenerate the
// fixture with UPDATE_NPC_CHECK_AUDIT=1 after reviewing a new variant into the table or into LEFT_OUT.
const load = (rel) => JSON.parse(readFileSync(new URL(`../${rel}`, import.meta.url), "utf8"));
const slice = load("tests/fixtures/npc-check-abilities-slice.json");
const { entries } = validateCheckTable(load("data/npc-check-abilities.json"));
const FIXTURE = new URL("./fixtures/npc-check-abilities-audit.json", import.meta.url);

/** One audit row per real text: accepted (its entry key) or left out (its missing part), or unreviewed. */
export function auditRows(all = slice.entries, table = entries) {
  return all.map((f) => {
    const base = { name: f.name, descriptionHash: f.descriptionHash, actors: f.actors };
    const entry = checkEntryFor(f.item, table);
    const left = LEFT_OUT.find((l) => l.name === f.name);
    if (entry) return { ...base, status: "accepted", key: entry.key };
    if (left) return { ...base, status: "left out", missing: left.reason };
    return { ...base, status: "unreviewed" };
  });
}

describe("the check-ability audit", () => {
  it("covers every real text with no unreviewed variant", () => {
    const rows = auditRows();
    expect(rows.filter((r) => r.status === "unreviewed")).toEqual([]);
    expect(rows.filter((r) => r.status === "accepted")).toHaveLength(14); // #4549: + Witty Repartee (one item, an ally row and a foe row: one audit row); #3627: + Threatening Dance; #3268: + Conduct the Experiment and Medical Malpractice; #3215: + Devrin's Cunning Stance and Strategist Stance (marshal archetype feats, self mode); #3266: + Sage's Analysis; #3267: + Accelerating Inquest
    expect(rows.filter((r) => r.status === "left out")).toHaveLength(6);
  });
  it("lists the aura-style, uncovered-benefit and unmodelable abilities with the part the table cannot express", () => {
    const rows = auditRows();
    const row = (n) => rows.find((r) => r.name === n);
    expect(row("Hunted Fear")).toMatchObject({ status: "left out" });
    expect(row("Hunted Fear").missing).toMatch(/maze/);
    expect(row("Cite Precedent").missing).toMatch(/legal-argument/);
    expect(row("Kharnas's Blessing").missing).toMatch(/serves-kharnas/);
    expect(row("Hypnotic Stare").missing).toMatch(/turn short/);
    expect(row("Sage's Analysis")).toMatchObject({ status: "accepted", key: "check-vs-dc|sages-analysis" }); // #3266
    expect(row("Accelerating Inquest")).toMatchObject({ status: "accepted", key: "check-vs-dc|accelerating-inquest" }); // #3267
    expect(row("Conduct the Experiment")).toMatchObject({ status: "accepted", key: "check-vs-dc|conduct-the-experiment" }); // #3268
    expect(row("Medical Malpractice")).toMatchObject({ status: "accepted", key: "check-vs-dc|medical-malpractice" }); // #3268
    expect(row("Fickle Prophecy").missing).toMatch(/rebuk/);
  });
  it("fails on a new unreviewed variant: a changed text of an accepted ability, or an unknown ability", () => {
    const f = slice.entries.find((x) => x.name === "Call to Halt");
    const changed = { ...f, item: { ...f.item, system: { ...f.item.system, description: { value: f.item.system.description.value.replace("30 feet", "40 feet") } } } };
    expect(descriptionHash(changed.item.system.description.value)).not.toBe(f.descriptionHash);
    expect(auditRows([changed])[0].status).toBe("unreviewed");
    expect(auditRows([{ ...f, name: "Brand New Ability", item: { ...f.item, name: "Brand New Ability" } }])[0].status).toBe("unreviewed");
  });
  // #3491: every row says whether its effect lands ON the target (the troop filter's input), read from the pack text
  it("every row carries a boolean effectOnTarget that matches what its outcomes put on the target (#3491)", () => {
    for (const e of entries) {
      expect(typeof e.effectOnTarget, e.key).toBe("boolean");
      if (e.check?.kind === "demoralize") expect(e.effectOnTarget, e.key).toBe(true);
      const kinds = [...(e.onUse ?? []), ...Object.values(e.outcomes ?? {}).flat()].map((o) => o.kind);
      if (kinds.includes("condition")) expect(e.effectOnTarget, e.key).toBe(true);
      if (e.targets?.mode === "self") expect(e.effectOnTarget, e.key).toBe(false);
      if (e.check?.kind === "recallKnowledge") expect(e.effectOnTarget, e.key).toBe(false);
      if (kinds.length && kinds.every((k) => k === "mark" || k === "step")) expect(e.effectOnTarget, e.key).toBe(false);
    }
  });
  it("rejects a non-boolean effectOnTarget", () => {
    const raw = load("data/npc-check-abilities.json");
    raw.entries[0].effectOnTarget = "yes";
    expect(validateCheckTable(raw).problems.join("\n")).toMatch(/effectOnTarget/);
  });
  it("matches the committed audit fixture", () => {
    const rows = auditRows();
    if (process.env.UPDATE_NPC_CHECK_AUDIT === "1") writeFileSync(FIXTURE, JSON.stringify(rows, null, 1) + "\n");
    expect(rows).toEqual(JSON.parse(readFileSync(FIXTURE, "utf8")));
  });
});
