// Run with the same Playwright setup as catnest.browser.mjs. No external requests.
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createInitialWatersortState, dispatchWatersortCommand } from '../games/watersort/engine.js';
import { renderMarkup } from '../games/watersort/ui.js';
import { renderHud } from '../games/snake/ui.js';

const { chromium } = await import(process.env.PLAYWRIGHT_MODULE || 'playwright');
const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH || undefined });
try {
  const page = await browser.newPage();
  await page.setContent('<!doctype html><body class="spa-root" style="margin:0"><div class="spa-ws"></div><div class="spa-sn"></div>');
  for (const path of ['style.css', 'games/watersort/styles/watersort.css', 'games/snake/styles/snake.css']) {
    await page.addStyleTag({ content: await readFile(new URL('../' + path, import.meta.url), 'utf8') });
  }
  const levels = [1, 2, 3, 5, 7, 10, 13, 17, 21, 26, 31, 36].map((level) => {
    const base = createInitialWatersortState({ level, seed: 20261228 });
    const added = dispatchWatersortCommand(base, { type: 'ADD_BOTTLE' }).state;
    return [base, added, ...['UNDO', 'RESTART_LEVEL'].map((type) => dispatchWatersortCommand(added, { type }).state)]
      .map((s) => renderMarkup(s));
  });
  for (const [width, height] of [[340, 740], [350, 740], [360, 740], [360, 680], [340, 580], [740, 360]]) {
    await page.setViewportSize({ width, height });
    await page.evaluate((levels) => {
      const host = document.querySelector('.spa-ws');
      for (const [i, states] of levels.entries()) {
        let original;
        for (const [step, html] of states.entries()) {
          host.innerHTML = html;
          const bottles = [...host.querySelectorAll('[data-ws-bottle]')];
          const spacer = host.querySelector('[data-ws-role="spacer"]');
          if (bottles.length !== i + 5 + Number(step === 1) || !!spacer !== (step !== 1)) throw Error('wrong count');
          if (spacer && (getComputedStyle(spacer).pointerEvents !== 'none' || spacer.tabIndex >= 0 || spacer.closest('button,[data-act]'))) throw Error('active spacer');
          const positions = bottles.slice(0, i + 5).map((b) => {
            const { x, y, width, height } = b.getBoundingClientRect();
            if (x < 0 || x + width > innerWidth || width <= 0 || height <= 0) throw Error('bottle outside board');
            return [x, y, width, height];
          });
          if (!step) original = JSON.stringify(positions);
          else if (JSON.stringify(positions) !== original) throw Error('shift at ' + innerWidth + 'px, ' + (i + 5) + ' bottles, step ' + step);
        }
      }
      host.replaceChildren();
    }, levels);
  }
  await page.setViewportSize({ width: 340, height: 740 });
  for (const theme of ['dark', 'light', 'tavern-dark', 'tavern-light', 'auto']) {
    for (const kind of ['normal', 'bonus']) {
      const html = renderHud({ score: 3100, bestScore: 3100, tickMs: 80, snake: Array(289) }, { scoreFlash: { value: kind === 'bonus' ? 50 : 10, kind } });
      assert.ok(await page.evaluate(({ theme, html }) => {
        document.body.dataset.themePref = theme.split('-')[0];
        document.body.dataset.theme = theme.split('-').at(-1);
        document.querySelector('.spa-sn').innerHTML = html;
        const gain = document.querySelector('.spa-sn-gain');
        const box = gain.getBoundingClientRect();
        const style = getComputedStyle(gain);
        return style.animationName !== 'none' && style.visibility === 'visible' && style.pointerEvents === 'none'
          && box.width > 0 && box.right < document.querySelector('[data-role="best"]').getBoundingClientRect().left;
      }, { theme, html }), theme + '/' + kind);
    }
  }
  console.log('Water Sort position checks and Snake score layouts passed');
} finally {
  await browser.close();
}
