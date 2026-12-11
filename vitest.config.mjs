import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['tests/**/*.test.mjs'],
    environment: 'node',
    // #2027: scripts/dungeon-combat.mjs is ~26,700 lines and 205 test files
    // import it. Its cold import takes about 5 s on a busy host, over vitest's
    // 5000 ms default, so a test whose only work is that import timed out.
    // 30 s leaves a large margin as the module keeps growing and as several
    // sessions share the host; a hung test still fails, just later.
    testTimeout: 30000,
    hookTimeout: 30000
  }
});
