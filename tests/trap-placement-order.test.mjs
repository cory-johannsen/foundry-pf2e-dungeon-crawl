import { describe, it, expect } from "vitest";
import { childIdsOf, parentIdsOf, readyRoomIds } from "../scripts/trap-placement-order.mjs";

// #4193: `state.edges` is a plain object roomId -> [childId] (live shape), `state.hiddenEdges` the same for hidden children.
const chain = { edges: { A: ["B"], B: ["C"], C: [] } };
const fork = { edges: { A: ["B", "C"], B: [], C: [] } };
const merge = { edges: { A: ["B", "C"], B: ["D"], C: ["D"], D: [] } };
const built = (...ids) => (id) => ids.includes(id);

describe("readyRoomIds", () => {
  it("a chain: building C makes C then B ready (B's only child exists); A was readied by B's own build", () => {
    expect(readyRoomIds(chain, "C", built("A", "B", "C"))).toEqual(["C", "B"]);
  });
  it("a chain built in order: each build readies the room before it, never the room itself while its child is missing", () => {
    expect(readyRoomIds(chain, "A", built("A"))).toEqual([]);
    expect(readyRoomIds(chain, "B", built("A", "B"))).toEqual(["A"]);
  });
  it("a fork: A is ready only after both children", () => {
    expect(readyRoomIds(fork, "B", built("A", "B"))).toEqual(["B"]);
    expect(readyRoomIds(fork, "C", built("A", "B", "C"))).toEqual(["C", "A"]);
  });
  it("a merge room is judged per parent", () => {
    expect(readyRoomIds(merge, "D", built("A", "B", "D"))).toEqual(["D", "B"]); // C is not built: A and C are not ready
    expect(readyRoomIds(merge, "D", built("A", "B", "C", "D"))).toEqual(["D", "B", "C"]);
    expect(readyRoomIds(merge, "C", built("A", "B", "C", "D"))).toEqual(["C", "A"]);
  });
  it("a leaf is ready at its own build", () => {
    expect(readyRoomIds({ edges: { Z: [] } }, "Z", built("Z"))).toEqual(["Z"]);
    expect(readyRoomIds({ edges: {} }, "Z", built("Z"))).toEqual(["Z"]);
  });
  it("a hidden child is not waited for", () => {
    const st = { edges: { A: ["B"] }, hiddenEdges: { A: ["H"] } };
    expect(readyRoomIds(st, "B", built("A", "B"))).toEqual(["B", "A"]);
  });
  it("an unbuilt room is never listed; no duplicates; unknown input gives []", () => {
    expect(readyRoomIds(chain, "C", built("B", "C"))).toEqual(["C", "B"]);
    expect(readyRoomIds(chain, "C", built("C"))).toEqual(["C"]);
    expect(readyRoomIds(chain, "B", built("B"))).toEqual([]);
    expect(readyRoomIds(chain, "nope", built())).toEqual([]);
    expect(readyRoomIds(chain, undefined, built("A"))).toEqual([]);
    expect(readyRoomIds(chain, "C", null)).toEqual([]);
    expect(readyRoomIds(undefined, "C", built("C"))).toEqual(["C"]);
    expect(readyRoomIds({ edges: { A: ["B", "B"], B: [] } }, "B", built("A", "B"))).toEqual(["B", "A"]);
  });
  it("childIdsOf and parentIdsOf", () => {
    expect(childIdsOf(merge, "A")).toEqual(["B", "C"]);
    expect(childIdsOf(merge, "zz")).toEqual([]);
    expect(parentIdsOf(merge, "D")).toEqual(["B", "C"]);
    expect(parentIdsOf(merge, "A")).toEqual([]);
  });
});
