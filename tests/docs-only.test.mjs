import { describe, it, expect } from "vitest";
import { isDocsPath, isDocsOnly } from "../tools/lib/docs-only.mjs";

// #2064: CLAUDE.md's docs-only list, exactly.
describe("isDocsPath", () => {
  it.each(["docs/superpowers/plans/x.md", "docs/architecture.md", "README.md", "CLAUDE.md", "CLAUDE.local.md", ".claude/skills/a/SKILL.md"])("%s is docs", (p) => {
    expect(isDocsPath(p)).toBe(true);
  });
  it.each(["scripts/a.mjs", "module.json", "modules/art/module.json", ".github/workflows/test.yml", "tools/a.mjs", "tests/a.test.mjs", "package.json", "package-lock.json", "docsx/a.md", "src/docs/a.md", "README.md.bak"])("%s is not docs", (p) => {
    expect(isDocsPath(p)).toBe(false);
  });
  it("normalizes backslashes and a leading ./", () => {
    expect(isDocsPath("docs\\a.md")).toBe(true);
    expect(isDocsPath("./docs/a.md")).toBe(true);
    expect(isDocsPath(".\\scripts\\a.mjs")).toBe(false);
  });
});

describe("isDocsOnly", () => {
  it("an empty list is docs-only", () => expect(isDocsOnly([])).toBe(true));
  it("a mix is not docs-only", () => expect(isDocsOnly(["docs/a.md", "scripts/b.mjs"])).toBe(false));
  it("all docs is docs-only", () => expect(isDocsOnly(["docs/a.md", "README.md"])).toBe(true));
});
