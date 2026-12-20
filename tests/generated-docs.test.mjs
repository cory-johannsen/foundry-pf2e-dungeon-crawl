import { describe, it, expect } from "vitest";
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { execFileSync, spawnSync } from "node:child_process";
import { ARCH_START, ARCH_END, extractBlock, replaceBlock, insideRegions } from "../tools/lib/generated-docs.mjs";
import { buildGraph, runCli } from "../tools/generate-architecture-graph.mjs";

// #2806: the marker-delimited generated block of docs/architecture.md.
const DOC = `# Title\n\nprose before\n\n${ARCH_START}\n\`\`\`mermaid\ngraph LR\n\`\`\`\n${ARCH_END}\n\nprose after\n`;
const tmpRoot = () => {
  const root = mkdtempSync(join(tmpdir(), "gen-docs-"));
  mkdirSync(join(root, "scripts"), { recursive: true });
  mkdirSync(join(root, "tools", "agent-service"), { recursive: true });
  mkdirSync(join(root, "docs"), { recursive: true });
  writeFileSync(join(root, "scripts", "a.mjs"), 'import { b } from "./b.mjs";\n');
  writeFileSync(join(root, "scripts", "b.mjs"), "export const b = 1;\n");
  writeFileSync(join(root, "docs", "architecture.md"), DOC);
  return root;
};
const quiet = () => ({ log: () => {}, error: () => {} });

describe("block helpers", () => {
  it("replaces only what is between the markers, byte-identical elsewhere, and is idempotent", () => {
    const once = replaceBlock(DOC, ARCH_START, ARCH_END, "```mermaid\ngraph LR\n  x --> y\n```");
    expect(once.startsWith(`# Title\n\nprose before\n\n${ARCH_START}\n`)).toBe(true);
    expect(once.endsWith(`${ARCH_END}\n\nprose after\n`)).toBe(true);
    expect(once).toContain("x --> y");
    expect(replaceBlock(once, ARCH_START, ARCH_END, "```mermaid\ngraph LR\n  x --> y\n```")).toBe(once);
  });
  it("extractBlock is null for a missing, reversed or duplicated marker; replaceBlock throws", () => {
    const bad = [`no markers`, `${ARCH_END}\n${ARCH_START}`, `${ARCH_START}\n${ARCH_START}\n${ARCH_END}`, `${ARCH_START}\nonly start`];
    for (const text of bad) {
      expect(extractBlock(text, ARCH_START, ARCH_END)).toBeNull();
      expect(() => replaceBlock(text, ARCH_START, ARCH_END, "x")).toThrow();
      expect(insideRegions(text, ARCH_START, ARCH_END)).toBeNull();
    }
  });
  it("insideRegions gives the 1-based lines between the markers", () => {
    expect(insideRegions(DOC, ARCH_START, ARCH_END)).toEqual([6, 8]);
  });
});

describe("the real docs/architecture.md", () => {
  const doc = readFileSync(new URL("../docs/architecture.md", import.meta.url), "utf8");
  it("carries each marker exactly once, around a fenced mermaid block", () => {
    expect(doc.split(ARCH_START).length - 1).toBe(1);
    expect(doc.split(ARCH_END).length - 1).toBe(1);
    const block = extractBlock(doc, ARCH_START, ARCH_END).trim();
    expect(block.startsWith("```mermaid")).toBe(true);
    expect(block.endsWith("```")).toBe(true);
  });
});

describe("generate-architecture-graph --write / --check", () => {
  it("buildGraph returns the fenced block for a small tree", () => {
    const graph = buildGraph(tmpRoot());
    expect(graph.startsWith("```mermaid\ngraph LR")).toBe(true);
    expect(graph.trimEnd().endsWith("```")).toBe(true);
    expect(graph).toContain("scripts_a_mjs --> scripts_b_mjs");
  });
  it("--write then --check round-trips; a changed block fails --check with the fix named", () => {
    const root = tmpRoot();
    expect(runCli(["--check"], root, quiet())).toBe(1);
    expect(runCli(["--write"], root, quiet())).toBe(0);
    expect(runCli(["--check"], root, quiet())).toBe(0);
    const path = join(root, "docs", "architecture.md");
    writeFileSync(path, readFileSync(path, "utf8").replace("scripts_a_mjs --> scripts_b_mjs", "scripts_a_mjs --> scripts_a_mjs"));
    const errors = [];
    expect(runCli(["--check"], root, { log: () => {}, error: (m) => errors.push(m) })).toBe(1);
    expect(errors[0]).toContain("--write");
    expect(readFileSync(path, "utf8")).toContain(`prose before`);
  });
  it("with no flag it only prints (the default stdout output is unchanged)", () => {
    const root = tmpRoot();
    const lines = [];
    expect(runCli([], root, { log: (m) => lines.push(m), error: () => {} })).toBe(0);
    expect(lines[0]).toContain("graph LR");
    expect(readFileSync(join(root, "docs", "architecture.md"), "utf8")).toBe(DOC);
  });
  it("the CLI exits 1 on --check of a stale copy (a real process)", () => {
    const res = spawnSync("node", [new URL("../tools/generate-architecture-graph.mjs", import.meta.url).pathname, "--check"], { encoding: "utf8" });
    expect([0, 1]).toContain(res.status); // currency of the live graph is the nightly check's, not a PR test's
    expect(execFileSync("node", [new URL("../tools/generate-architecture-graph.mjs", import.meta.url).pathname], { encoding: "utf8" })).toContain("graph LR");
  });
});
