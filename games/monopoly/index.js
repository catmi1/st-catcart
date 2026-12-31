const query = new URL(import.meta.url).search;
const { createSession } = await import(new URL(`./store.js${query}`, import.meta.url).href);
const { validate } = await import(new URL(`./engine/validate.js${query}`, import.meta.url).href);
const { decide } = await import(new URL(`./ai.js${query}`, import.meta.url).href);
const { cards } = await import(new URL(`./data/catalog.js${query}`, import.meta.url).href);
const { shell, hud, dock, tools } = await import(new URL(`./ui/hud.js${query}`, import.meta.url).href);
const { createMap } = await import(new URL(`./ui/map.js${query}`, import.meta.url).href);
const { panel, prompt } = await import(new URL(`./ui/panels.js${query}`, import.meta.url).href);
const { patchHtml } = await import(new URL(`../../shell/dom-patch.js${query}`, import.meta.url).href);

export const monopolyGame = {
  id: 'monopoly',
  name: '大富翁',
  icon: 'monopoly',
  subtitle: '三地漫游 · 买地盖楼 · 卡片与股市',
  engineModuleUrl: new URL(`./engine/core.js${query}`, import.meta.url).href,
  validateState: validate,
  mount(ctx) {
    const session = createSession(ctx);
    const { getState, send, edit, bus, persist } = session;
    const root = document.createElement('div');
    root.className = 'spa-mp';
    root.innerHTML = shell;
    ctx.container.innerHTML = '';
    ctx.container.appendChild(root);
    ctx.setHeaderTitle?.('大富翁');
    const host = root.closest('.spa-shell');
    const [head, stage, bottom, modal] = root.children;
    const controls = stage.querySelector('.mp-tools');
    let map,
      disposed = false,
      paused = false,
      timer = null;
    const scheduler = ctx.scheduler;
    function cancel() {
      if (timer === null) return;
      if (scheduler) scheduler.cancel(timer);
      else clearTimeout(timer);
      timer = null;
    }
    function advance() {
      timer = null;
      if (paused || disposed) return;
      const { game } = getState();
      const command = decide(game);
      if (!send(command) && game.turn) send({ type: game.phase === 'ready' ? 'roll' : 'done' });
    }
    function schedule() {
      cancel();
      const { game, ui } = getState();
      if (disposed || paused || ui.panel || prompt(game) || (!game.turn && game.phase === 'ready')) return;
      const delay = [420, 205, 35][ui.speed];
      timer = scheduler ? scheduler.schedule(advance, delay, 'monopoly') : setTimeout(advance, delay);
    }
    function render({ game, ui }, prev) {
      // Panzoom needs an attached viewport with layout metrics.
      if (
        root.isConnected &&
        (!map ||
          game.map !== prev?.game.map ||
          (prev?.ui.fresh && !ui.fresh) ||
          (prev?.ui.panel === 'confirm' && game !== prev.game))
      ) {
        map?.destroy();
        map = createMap(stage, game);
      }
      map?.update(game);
      patchHtml(head, hud(game, ui));
      patchHtml(controls, tools(game, ui));
      patchHtml(bottom, dock(game, ui));
      const html = panel(game, ui);
      patchHtml(modal, html, { scrollSelectors: '.mp-scroll' });
      host?.classList.toggle('spa-shell-modal-open', !!html);
      schedule();
    }
    const clear = { panel: '', target: '', card: '', source: undefined };
    function click(e) {
      const node = e.target.closest('[data-mp]');
      if (!node || node.disabled || disposed || paused) return;
      const { game, ui } = getState(),
        action = node.dataset.mp,
        v = node.dataset.value || '',
        n = Number(v);
      const [a, b] = v.split(',');
      const fire = (target, building, card = ui.card) => {
        if (!send({ type: 'card', card, target, source: ui.source, building }, clear)) {
          ctx.toast?.(cards[card][2] + '，当前条件不符', 'warning');
        }
      };
      if (action === 'tile' && map.dragged()) return;
      ctx.sound?.play?.('click');
      switch (action) {
        case 'open':
          edit({ ...clear, panel: v });
          break;
        case 'cancel':
        case 'close':
          edit({ ...clear, panel: ui.fresh ? 'setup' : '' });
          break;
        case 'config':
          edit({ config: { ...ui.config, [a]: ['map', 'mode'].includes(a) ? b : Number(b) } });
          break;
        case 'start':
          if (ui.fresh || game.phase === 'over') session.start();
          else edit({ panel: 'confirm' });
          break;
        case 'new':
          session.start();
          break;
        case 'follow':
          map.follow();
          edit({ overview: false });
          break;
        case 'overview':
          edit({ overview: map.toggle() });
          break;
        case 'speed':
          edit({ speed: (ui.speed + 1) % 3 });
          break;
        case 'player':
          edit({ ...clear, panel: 'player', player: n });
          break;
        case 'qty':
          edit({ qty: n });
          break;
        case 'trade':
          send({ type: action, i: Number(a), n: ui.qty, buy: b === '0' });
          break;
        case 'sell':
          edit({ panel: 'sell', tile: n });
          break;
        case 'property':
          send({ type: action, id: Number(a), action: b }, { panel: 'player' });
          break;
        case 'roll':
        case 'buy':
        case 'done':
        case 'bail':
          send({ type: action });
          break;
        case 'bank':
          send({ type: action, n });
          break;
        case 'travel':
        case 'step':
          send({ type: action, id: n });
          break;
        case 'spell':
          send({ type: action, spell: v });
          break;
        case 'shop':
          send({ type: action, card: v });
          break;
        case 'pick':
          edit({ card: v });
          break;
        case 'use': {
          const kind = cards[ui.card][0];
          if (kind === 'self') fire();
          else if (kind === 'tile') edit({ panel: '', target: 'tile' });
          else edit({ panel: 'targets' });
          break;
        }
        case 'aim':
          edit({ target: v, panel: '' });
          break;
        case 'tile':
          if (!ui.target) edit({ panel: 'detail', tile: n });
          else if (ui.target === 'source') {
            if (game.spirits[n] || game.traps[n] === '路障') edit({ source: n, target: 'tile' });
            else ctx.toast?.('请点路障或神明', 'warning');
          } else if (ui.card === '改建卡') edit({ tile: n, panel: 'targets' });
          else fire(n);
          break;
        case 'fire':
          fire(n);
          break;
        case 'block':
          fire(n, undefined, '路障');
          break;
        case 'rebuild':
          fire(ui.tile, v);
          break;
      }
    }
    bus.on('result', (ev) => ctx.onGameEvent?.(ev));
    root.addEventListener('click', click);
    const unsubscribe = session.subscribe(render);
    render(getState());
    function unmount({ skipPersist = false } = {}) {
      if (disposed) return;
      disposed = true;
      cancel();
      unsubscribe();
      bus.all.clear();
      root.removeEventListener('click', click);
      map?.destroy();
      host?.classList.remove('spa-shell-modal-open');
      root.remove();
      if (!skipPersist) persist(true);
    }
    const pause = () => {
      paused = true;
      cancel();
    };
    const resume = () => {
      paused = false;
      schedule();
    };
    return {
      pause,
      resume,
      onPause: pause,
      onResume: resume,
      flush() {
        if (!disposed) persist(true);
      },
      unmount,
      destroy: unmount,
    };
  },
};
