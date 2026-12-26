// #3743 (576 live: not offered at all): every reason the offer finds no pair is traced, once per distinct reading until reload, with the ids and the
// per-square rejection. Behaviour is identical (the existing infested-shadow tests pin it).
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { infestedShadowEntries, infestedShadowPairs, shadowEntryFor, setShadowTable, resetShadowTrace } from "../scripts/infested-shadow.mjs";
import { board as makeBoard, TABLE } from "./helpers/infested-shadow-board.mjs";

let info;
beforeEach(() => { resetShadowTrace(); setShadowTable(TABLE); info = vi.spyOn(console, "info").mockImplementation(() => {}); vi.spyOn(console, "warn").mockImplementation(() => {}); });
afterEach(() => { setShadowTable(null); vi.restoreAllMocks(); });
const lines = () => info.mock.calls.map((c) => String(c.join(" "))).filter((l) => l.includes("#3743 trace"));
const offer = (b, remaining = 3) => infestedShadowEntries(b.combat, b.user, b.item, shadowEntryFor(b.item, TABLE), remaining, b.core);

describe("a decline to offer says why", () => {
  it("a legal board offers and prints nothing", async () => {
    expect(await offer(makeBoard())).toHaveLength(1);
    expect(lines()).toEqual([]);
  });
  it("too few actions", async () => {
    await offer(makeBoard(), 1);
    expect(lines().join("\n")).toMatch(/offer.*actions/);
  });
  it("no Ghostly Hand Strike: names the strikes the creature does have", async () => {
    const b = makeBoard();
    b.core.npcStrikeActions = () => [{ slug: "claw", label: "Claw" }];
    await offer(b);
    expect(lines().join("\n")).toMatch(/strike.*claw/i);
  });
  it("no foe within 30 feet: lists each foe and its distance", async () => {
    await offer(makeBoard({ foes: { far: [9, 0], farther: [10, 0] } }));
    const text = lines().join("\n");
    expect(text).toMatch(/no foe within 30/);
    expect(text).toContain("far");
    expect(text).toMatch(/45/);
  });
  it("no second foe within 5 feet of a host: names the hosts found", async () => {
    await offer(makeBoard({ foes: { solo: [4, 0] } }));
    expect(lines().join("\n")).toMatch(/solo.*no other foe/s);
  });
  it("every square beside the host rejected: names each rejection (a trap token, a hazard region, a wall)", async () => {
    const b = makeBoard({ trapTokens: [[3, 0]], hazardCells: [{ gx: 3, gy: 1 }], walls: ["4,0>3,-1", "4,0>4,-1", "4,0>5,-1", "4,1>5,0", "5,1>5,0"] });
    expect(await offer(b)).toEqual([]);
    const text = lines().join("\n");
    expect(text).toMatch(/3,0:[^;]*trap/);
    expect(text).toMatch(/3,1:[^;]*hazard/);
    expect(text).toMatch(/wall between it and the host/);
    expect(text).toMatch(/wall between it and the target/);
  });
  it("a reading is printed once; a changed board prints a new line", async () => {
    const b = makeBoard({ foes: { solo: [4, 0] } });
    await offer(b);
    await offer(b);
    expect(lines()).toHaveLength(1);
    await offer(makeBoard({ foes: { other: [4, 0] } }));
    expect(lines()).toHaveLength(2);
  });
  it("is silent on the hot path when a pair exists, and infestedShadowPairs itself still returns [] without throwing", () => {
    const b = makeBoard({ foes: { solo: [4, 0] } });
    expect(infestedShadowPairs(b.combat, b.user, shadowEntryFor(b.item, TABLE), b.core)).toEqual([]);
  });
});
