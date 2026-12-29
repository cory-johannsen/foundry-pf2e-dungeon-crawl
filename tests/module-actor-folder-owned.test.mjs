// #4194: only an actor the module created (in its "Dungeon Crawl" folder, not a character) may be deleted at combat end. Fake names only.
import { describe, it, expect, beforeEach } from "vitest";
import { isModuleOwnedActor, isModuleCreatedActor, moduleCreatedActorIds } from "../scripts/module-actor-folder.mjs";

const M = "pf2e-dungeon-crawl";
const folder = { id: "F1", type: "Actor", name: "Dungeon Crawl", flags: { [M]: { actorFolder: true } } };
const other = { id: "F2", type: "Actor", name: "My Monsters", flags: {} };

describe("isModuleOwnedActor", () => {
  it("a folder NPC is owned (live shape: actor.folder is a Folder document)", () => {
    expect(isModuleOwnedActor({ id: "a", type: "npc", folder }, folder)).toBe(true);
  });
  it("a bare folder id string is owned too (source shape)", () => {
    expect(isModuleOwnedActor({ id: "a", type: "npc", folder: "F1" }, folder)).toBe(true);
  });
  it("a loot actor in the folder is owned", () => {
    expect(isModuleOwnedActor({ id: "l", type: "loot", folder }, folder)).toBe(true);
  });
  it("a character in the folder is not", () => {
    expect(isModuleOwnedActor({ id: "c", type: "character", folder }, folder)).toBe(false);
  });
  it("an NPC in another folder, or none, is not", () => {
    expect(isModuleOwnedActor({ id: "a", type: "npc", folder: other }, folder)).toBe(false);
    expect(isModuleOwnedActor({ id: "a", type: "npc", folder: null }, folder)).toBe(false);
    expect(isModuleOwnedActor({ id: "a", type: "npc" }, folder)).toBe(false);
  });
  it("no folder gives false; no actor gives false", () => {
    expect(isModuleOwnedActor({ id: "a", type: "npc", folder }, null)).toBe(false);
    expect(isModuleOwnedActor(null, folder)).toBe(false);
  });
});

describe("isModuleCreatedActor / moduleCreatedActorIds (call-time glue)", () => {
  beforeEach(() => { globalThis.game = { folders: [other, folder], actors: new Map() }; });
  it("finds the folder by flag", () => {
    expect(isModuleCreatedActor({ id: "a", type: "npc", folder })).toBe(true);
  });
  it("finds the folder by name when the flag is missing", () => {
    const named = { id: "F3", type: "Actor", name: "Dungeon Crawl", flags: {} };
    globalThis.game = { folders: [named] };
    expect(isModuleCreatedActor({ id: "a", type: "npc", folder: named })).toBe(true);
  });
  it("false when game.folders throws or there is no folder", () => {
    globalThis.game = { get folders() { throw new Error("x"); } };
    expect(isModuleCreatedActor({ id: "a", type: "npc", folder })).toBe(false);
    globalThis.game = { folders: [] };
    expect(isModuleCreatedActor({ id: "a", type: "npc", folder })).toBe(false);
  });
  it("moduleCreatedActorIds reads the BASE world actor and skips a missing one", () => {
    const actors = new Map([["own", { id: "own", type: "npc", folder }], ["world", { id: "world", type: "npc", folder: null }], ["pc", { id: "pc", type: "character", folder }]]);
    globalThis.game = { folders: [folder], actors };
    expect(moduleCreatedActorIds(["own", "world", "pc", "gone"])).toEqual(["own"]);
  });
  it("moduleCreatedActorIds is [] when game throws", () => {
    globalThis.game = { get folders() { throw new Error("x"); } };
    expect(moduleCreatedActorIds(["a"])).toEqual([]);
  });
});
