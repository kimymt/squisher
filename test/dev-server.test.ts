import { expect, it } from 'vitest';
import { loadConfigFromFile } from 'vite';

// Exposing the dev server to the network must stay an explicit choice (--host).
it('keeps the dev server on localhost by default', async () => {
  const loaded = await loadConfigFromFile({ command: 'serve', mode: 'development' }, 'vite.config.ts');
  expect(loaded?.config.server).toBeDefined();
  expect(loaded?.config.server?.host).toBeUndefined();
});
