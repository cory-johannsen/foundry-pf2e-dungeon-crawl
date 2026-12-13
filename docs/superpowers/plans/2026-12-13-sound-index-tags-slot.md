# Sound index: explicit `— tags:` slot and typo hints (#2784)

Refs #2784. Tooling only; no version step. Fake names only (licence).

- [x] 1. Write failing tests (lib, CLI wiring) and capture the red output
- [x] 2. renderIndex: empty `— tags: ` slot on every entry (also Missing); header worked example
- [x] 3. parseBullet: accept the empty slot; old format still parses
- [x] 4. Typo detectors (colon in tag, wrong dash, missing dash/colon, `tag:`) with hints
- [x] 5. renderIndex `unparsed` accepts {text, line, hint}; hint line regenerated each run
- [x] 6. CLI passes line/hint through and prints them
- [x] 7. Mutation checks per wiring point
- [x] 8. Targeted test run, commit
