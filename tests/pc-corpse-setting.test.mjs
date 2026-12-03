// #1065: the deadPcCorpses world setting and its gate on corpse queries.
import { readFileSync } from "node:fs";
import { describe, it, expect, afterEach } from "vitest";
import { pcCorpsesEnabled, corpsesNear } from "../scripts/corpses.mjs";

const MODULE = "pf2e-dungeon-crawl";
const tok = (id, record) => ({ id, x: 0, y: 0, getFlag: (m, k) => (m === MODULE && k === "corpse" ? record : undefined) });
const rec = (extra = {}) => ({ diedAtWorldTime: 0, x: 0, y: 0, traits: [], consumedBy: [], ...extra });
const near = (tokens, opts = {}) => corpsesNear(tokens, { x: 0, y: 0 }, { adjacent: true, now: 10, ...opts });

afterEach(() => {
  delete globalThis.game;
});

describe("deadPcCorpses setting (#1065)", () => {
  it("registers world-scoped, boolean, default true, with lang keys", () => {
    const src = readFileSync(new URL("../scripts/module.mjs", import.meta.url), "utf8");
    const block = src.slice(src.indexOf('"deadPcCorpses"'), src.indexOf('"deadPcCorpses"') + 400);
    expect(block).toContain('scope: "world"');
    expect(block).toContain("config: true");
    expect(block).toContain("type: Boolean");
    expect(block).toContain("default: true");
    const lang = JSON.parse(readFileSync(new URL("../lang/en.json", import.meta.url), "utf8"));
    expect(lang["PF2EDC.Settings.DeadPcCorpses.Name"]).toBe("Dead party characters leave corpses");
    expect(lang["PF2EDC.Settings.DeadPcCorpses.Hint"]).toBeTruthy();
  });

  it("pcCorpsesEnabled defaults to true without game or setting", () => {
    expect(pcCorpsesEnabled()).toBe(true);
    globalThis.game = {};
    expect(pcCorpsesEnabled()).toBe(true);
    globalThis.game = { settings: { get: () => { throw new Error("unregistered"); } } };
    expect(pcCorpsesEnabled()).toBe(true);
  });

  it("pcCorpsesEnabled reads the stubbed setting", () => {
    globalThis.game = { settings: { get: (m, k) => (m === MODULE && k === "deadPcCorpses" ? false : undefined) } };
    expect(pcCorpsesEnabled()).toBe(false);
  });

  it("corpsesNear skips pc records when includePcs is false, keeps monsters", () => {
    const tokens = [tok("pc", rec({ pc: true })), tok("mon", rec())];
    expect(near(tokens, { includePcs: false }).map((c) => c.tokenId)).toEqual(["mon"]);
    expect(near(tokens, { includePcs: true }).map((c) => c.tokenId).sort()).toEqual(["mon", "pc"]);
  });

  it("corpsesNear default follows the setting, and toggling back restores", () => {
    const tokens = [tok("pc", rec({ pc: true })), tok("mon", rec())];
    globalThis.game = { settings: { get: () => false } };
    expect(near(tokens).map((c) => c.tokenId)).toEqual(["mon"]);
    globalThis.game = { settings: { get: () => true } };
    expect(near(tokens)).toHaveLength(2);
  });
});
