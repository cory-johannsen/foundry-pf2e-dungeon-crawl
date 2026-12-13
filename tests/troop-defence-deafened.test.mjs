import { readFileSync } from "node:fs";
import { describe, it, expect, vi } from "vitest";
import { withEndFlags, endsWhenDeafenedIds } from "../scripts/troop-defence.mjs";
import { handleDeafenedCreated, registerTroopDefenceHooks } from "../scripts/troop-defence-hooks.mjs";

// #2270: an effect flagged endsWhenDeafened (Commanding Shout, "within earshot") is removed from a creature that becomes Deafened. The condition item
// has the live shape (type "condition", slug "deafened", parent = the actor).
const MOD = "pf2e-dungeon-crawl";
const effect = (id, flags = {}) => ({ id, type: "effect", name: `E${id}`, flags: { [MOD]: flags } });
function actorWith(effects) {
  const a = { id: "a", itemTypes: { effect: effects }, deleteEmbeddedDocuments: vi.fn(async () => []) };
  return a;
}
const deafened = (actor, slug = "deafened") => ({ type: "condition", slug, parent: actor });
const gm = { isActiveGm: () => true };

describe("withEndFlags (#2270)", () => {
  const src = () => ({ name: "Effect", flags: { core: { sourceId: "x" } }, system: {} });
  it("stamps endsWhenDeafened when the entry asks for it and keeps the other flags", () => {
    const out = withEndFlags(src(), { endsWhenDeafened: true }, { token: { id: "t1" } }, { token: { id: "t2" } });
    expect(out.flags[MOD].endsWhenDeafened).toBe(true);
    expect(out.flags.core.sourceId).toBe("x");
  });
  it("adds nothing for an entry with neither flag", () => {
    const out = withEndFlags(src(), {}, { token: { id: "t1" } }, { token: { id: "t2" } });
    expect(out.flags[MOD]).toBeUndefined();
  });
});

describe("handleDeafenedCreated (#2270)", () => {
  it("removes the flagged effects of the actor that became Deafened and nothing else", async () => {
    const actor = actorWith([effect("1", { endsWhenDeafened: true }), effect("2"), effect("3", { endsWhenDeafened: true })]);
    expect(endsWhenDeafenedIds(actor)).toEqual(["1", "3"]);
    await handleDeafenedCreated(deafened(actor), gm);
    expect(actor.deleteEmbeddedDocuments).toHaveBeenCalledWith("Item", ["1", "3"]);
  });
  it("ignores another condition, a non-condition, a missing parent and a creature with no flagged effect", async () => {
    const actor = actorWith([effect("1", { endsWhenDeafened: true })]);
    await handleDeafenedCreated(deafened(actor, "blinded"), gm);
    await handleDeafenedCreated({ type: "effect", slug: "deafened", parent: actor }, gm);
    await handleDeafenedCreated({ type: "condition", slug: "deafened", parent: null }, gm);
    const none = actorWith([effect("2")]);
    await handleDeafenedCreated(deafened(none), gm);
    expect(actor.deleteEmbeddedDocuments).not.toHaveBeenCalled();
    expect(none.deleteEmbeddedDocuments).not.toHaveBeenCalled();
  });
  it("does nothing on a client that is not the active GM", async () => {
    const actor = actorWith([effect("1", { endsWhenDeafened: true })]);
    await handleDeafenedCreated(deafened(actor), { isActiveGm: () => false });
    expect(actor.deleteEmbeddedDocuments).not.toHaveBeenCalled();
  });
  it("never throws when the delete fails", async () => {
    const actor = actorWith([effect("1", { endsWhenDeafened: true })]);
    actor.deleteEmbeddedDocuments = vi.fn(async () => { throw new Error("gone"); });
    vi.spyOn(console, "error").mockImplementation(() => {});
    await expect(handleDeafenedCreated(deafened(actor), gm)).resolves.toBeUndefined();
  });
});

describe("registration (#2270)", () => {
  it("registers a createItem handler that routes a Deafened condition to the removal", async () => {
    const on = vi.fn();
    registerTroopDefenceHooks({ on }, gm);
    const hook = on.mock.calls.find(([name]) => name === "createItem");
    expect(hook).toBeTruthy();
    const actor = actorWith([effect("1", { endsWhenDeafened: true })]);
    await hook[1](deafened(actor));
    expect(actor.deleteEmbeddedDocuments).toHaveBeenCalledWith("Item", ["1"]);
  });
  it("module.mjs registers the hooks through safeRegister", () => {
    const text = readFileSync(new URL("../scripts/module.mjs", import.meta.url), "utf8");
    expect(text).toMatch(/import \{ registerTroopDefenceHooks \} from "\.\/troop-defence-hooks\.mjs";/);
    expect(text).toMatch(/safeRegister\("registerTroopDefenceHooks", \(\) => registerTroopDefenceHooks\(Hooks\)\);/);
  });
});
