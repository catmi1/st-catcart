import test from 'node:test';
import assert from 'node:assert/strict';
import { readdir } from 'node:fs/promises';
import { createScheduler } from '../shell/scheduler.js';
import { createLiteDom } from './dom-lite.mjs';

for (const dir of await readdir(new URL('../games/', import.meta.url), { withFileTypes: true })) {
  if (!dir.isDirectory()) continue;
  test(`${dir.name} cleanup is idempotent and cannot overwrite an imported save`, async () => {
    const mod = await import(`../games/${dir.name}/index.js`);
    const game = Object.values(mod).find((g) => typeof g?.mount === 'function');
    const env = createLiteDom();
    const scheduler = createScheduler();
    let writes = 0;
    let instance;
    try {
      instance = game.mount({
        container: env.container, scheduler,
        storage: {
          getGameData: () => null, setGameData: () => { writes++; },
          getPrefs: () => ({}), updatePrefs() {},
        },
        sound: { play() {} },
      });
      const initial = writes;
      instance.destroy({ skipPersist: true });
      assert.equal(scheduler.pendingCount(), 0);
      assert.equal(env.container.children.length, 0);
      assert.equal(env.document.listenerCount('keydown'), 0);
      instance.unmount();
      assert.equal(writes, initial);
    } finally {
      instance?.unmount({ skipPersist: true });
      scheduler.cancelAll();
      env.restore();
    }
  });
}
