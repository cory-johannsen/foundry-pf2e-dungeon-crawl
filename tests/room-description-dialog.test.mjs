import { describe, it, expect, vi, beforeEach } from "vitest";

vi.mock("../scripts/ui/dungeon-app.mjs", () => ({ skillLabel: (s) => s }));

let lastConfig;
beforeEach(() => {
  lastConfig = null;
  globalThis.foundry = {
    applications: { api: { DialogV2: { wait: vi.fn(async (c) => ((lastConfig = c), null)) } } },
    utils: { escapeHTML: (s) => s.replace(/</g, "&lt;") },
  };
  globalThis.game = { i18n: { localize: (k) => k, format: (k) => k } };
});

const { promptPuzzleStage } = await import("../scripts/ui/puzzle-stage-dialog.mjs");
const { promptSkillChallenge } = await import("../scripts/ui/skill-challenge-dialog.mjs");
const { descriptionBlockHtml } = await import("../scripts/room-description.mjs");

describe("#1267 dialog description block", () => {
  it("puzzle dialog shows the escaped description above the pickers", async () => {
    await promptPuzzleStage([{ index: 0, skill: "arcana", dc: 10, label: "Arcana" }], [{ id: "a", name: "A" }], "A <b>hall</b>");
    expect(lastConfig.content).toContain("A &lt;b&gt;hall&lt;/b&gt;");
    expect(lastConfig.content.indexOf("pf2edc-room-description__text")).toBeLessThan(lastConfig.content.indexOf("actorId"));
  });
  it("skill-challenge dialog shows it; omitted when null", async () => {
    await promptSkillChallenge(["stealth"], [{ id: "a", name: "A" }], "Dim hall");
    expect(lastConfig.content).toContain("Dim hall");
    await promptSkillChallenge(["stealth"], [{ id: "a", name: "A" }], null);
    expect(lastConfig.content).not.toContain("pf2edc-room-description__text");
  });
  it("descriptionBlockHtml converts newlines", () => {
    expect(descriptionBlockHtml("a\nb")).toContain("a<br>b");
  });
});
