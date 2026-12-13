import { describe, it, expect } from "vitest";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { hooksRegisteredOnLoad } from "./helpers/combat-module-load.mjs";

describe("hooksRegisteredOnLoad (#2388 load test helper)", () => {
  it("returns the Hooks registrations a module makes while loading, in order, and restores Hooks", async () => {
    const dir = mkdtempSync(join(tmpdir(), "load-"));
    const file = join(dir, "m.mjs");
    writeFileSync(file, 'Hooks.on("createChatMessage", () => {});\nHooks.once("ready", () => {});\nHooks.on("updateCombat", () => {});\n');
    const before = globalThis.Hooks;
    expect(await hooksRegisteredOnLoad(file)).toEqual([
      { kind: "on", event: "createChatMessage" },
      { kind: "once", event: "ready" },
      { kind: "on", event: "updateCombat" },
    ]);
    expect(globalThis.Hooks).toBe(before);
  });
  it("a module that registers nothing gives an empty list", async () => {
    const dir = mkdtempSync(join(tmpdir(), "load-"));
    const file = join(dir, "n.mjs");
    writeFileSync(file, "export const x = 1;\n");
    expect(await hooksRegisteredOnLoad(file)).toEqual([]);
  });
});
