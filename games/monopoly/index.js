const query = new URL(import.meta.url).search;
const { createSession } = await import(new URL(`./store.js${query}`, import.meta.url).href);
const { validate } = await import(new URL(`./engine/validate.js${query}`, import.meta.url).href);
const { readExchange, updateExchangeField } = await import(new URL(`./ui/exchange.js${query}`, import.meta.url).href);
const { evaluateExchange } = await import(new URL(`./engine/exchange.js${query}`, import.meta.url).href);
const { decide, incomingOffer } = await import(new URL(`./ai.js${query}`, import.meta.url).href);
const { board, choices } = await import(new URL(`./data/maps.js${query}`, import.meta.url).href);
const { maxDice } = await import(new URL(`./engine/core.js${query}`, import.meta.url).href);
const { badGod, cards } = await import(new URL(`./data/catalog.js${query}`, import.meta.url).href);
const { shell, hud, dock, tools } = await import(new URL(`./ui/hud.js${query}`, import.meta.url).href);
const { cue, mountDice, preloadDice, destroyDice } = await import(
  new URL(`./ui/motion.js${query}`, import.meta.url).href
);
const { mountArcade } = await import(new URL(`./ui/arcade.js${query}`, import.meta.url).href);
const { createMap } = await import(new URL(`./ui/map.js${query}`, import.meta.url).href);
const { panel, prompt } = await import(new URL(`./ui/panels.js${query}`, import.meta.url).href);
const { patchHtml } = await import(new URL(`../../shell/dom-patch.js${query}`, import.meta.url).href);

export const monopolyGame = {
  id: 'monopoly',
  name: '大富翁',
  icon: 'monopoly',
  subtitle: '喵星都市 · 买地盖楼 · 卡片与股市',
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
    const feedback = stage.querySelector('.mp-cue');
    preloadDice();
    let map,
      arcade,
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
      const { game, ui } = getState();
      const motion = ui.motion;
      if (motion?.kind === 'hop') {
        if (motion.pop) map?.popFloat(motion.pop.tile, motion.pop.text, motion.pop.tone);
        const hopReports = motion.reports?.length ? motion.reports : motion.report ? [motion.report] : [];
        if (hopReports.length) {
          if (!game.pending && !game.discards && !game.auction && game.phase !== 'over') {
            const [firstRep, ...restRep] = hopReports;
            const initialRevealed =
              firstRep?.draws?.length && !firstRep.affectedMe ? firstRep.draws.length : 1;
            edit({
              motion: null,
              panel: 'magicResult',
              magicReport: firstRep,
              reportQueue: [...restRep, ...(ui.reportQueue || [])],
              fateRevealed: initialRevealed,
            });
            return;
          }
          edit({ motion: null, reportQueue: [...(ui.reportQueue || []), ...hopReports] });
          return;
        }
        if (motion.alert) {
          edit({
            motion: {
              kind: 'alert',
              tag: motion.alert.tag, wheel: motion.alert.wheel,
              text: motion.alert.text,
              hostile: !!motion.alert.hostile,
              focusTile: motion.alert.focusTile ?? motion.to,
              fxTile: motion.alert.focusTile ?? motion.to,
              fxTiles: motion.alert.fxTiles || [motion.to],
              fxKind: motion.alert.fxKind || null,
              duration: motion.alert.hostile ? [4200, 2250, 1450][ui.speed] : [3800, 1950, 1150][ui.speed],
            },
          });
          return;
        }
        if (motion.stop || prompt(game)) {
          const arriveDur = game.turn ? [1050, 520, 300][ui.speed] : [1300, 640, 400][ui.speed];
          edit({ motion: { kind: 'arrival', to: motion.to, duration: arriveDur } });
          return;
        }
      }
      if (
        motion?.kind === 'arrival' &&
        !game.turn &&
        game.phase === 'end' &&
        ['news', 'chance', 'chest', 'gift', 'points', 'card', 'fate'].includes(board(game)[motion.to].kind)
      ) {
        edit({ motion: { kind: 'event', duration: [3900, 2000, 1250][ui.speed] } });
        return;
      }
      if (
        motion?.kind === 'arrival' ||
        motion?.kind === 'event' ||
        motion?.kind === 'alert' ||
        (motion && prompt(game))
      ) {
        edit({ motion: null });
        return;
      }
      const command = decide(game);
      if (!send(command) && game.turn) send({ type: game.phase === 'ready' ? 'roll' : 'done' });
    }
    function schedule() {
      cancel();
      const { game, ui } = getState();
      if (
        disposed ||
        paused ||
        ui.panel ||
        (!ui.motion && (prompt(game) || (!game.turn && !game.players[0].sleepwalk && game.phase === 'ready')))
      )
        return;
      const delay =
        ui.motion?.duration ?? (game.phase === 'move' && !game.turn ? 16 : [1050, 420, 100][ui.speed]);
      timer = scheduler ? scheduler.schedule(advance, delay, 'monopoly') : setTimeout(advance, delay);
    }
    function patchCached(el, html, opts) {
      if (el._mpHtml === html) return;
      el._mpHtml = html;
      patchHtml(el, html, opts);
    }
    function render({ game, ui }, prev) {
      // A detached shell can be torn down before it ever gets a layout.
      if (
        root.isConnected &&
        (!map ||
          game.map !== prev?.game.map ||
          (prev?.ui.fresh && !ui.fresh) ||
          (prev?.ui.panel === 'confirm' && game !== prev.game))
      ) {
        map?.destroy();
        map = createMap(stage, game, {
          onTile: handleTile,
          onOverviewChange: (isOv) => {
            if (getState().ui.overview !== isOv) edit({ overview: isOv });
          },
        });
      }
      // A trap or event can relocate the traveller in the very same engine step.
      // Show the actual square crossed before following the relocation.
      const to = ui.motion?.to;
      const display =
        to != null && game.players[game.turn].pos !== to
          ? { ...game, players: game.players.map((p) => (p.id === game.turn ? { ...p, pos: to } : p)) }
          : game;
      map?.update(display, ui.motion, ui.speed, ui.overview);
      if (ui.pop && prev?.ui.pop !== ui.pop) map?.popFloat(ui.pop.tile, ui.pop.text, ui.pop.tone);
      if (ui.motion?.kind === 'dice' && prev?.ui.motion !== ui.motion) ctx.sound?.play?.('mp_dice');
      if (ui.motion?.kind === 'alert' && prev?.ui.motion !== ui.motion) {
        const boom = ['飞弹', '核子飞弹', '地雷', '定时炸弹', '怪兽卡', '拆屋卡'].includes(ui.motion.tag);
        ctx.sound?.play?.(boom ? 'ms_boom' : ui.motion.hostile ? 'mj_alert' : 'mj_chi');
        if (ui.motion.fxTile != null || ui.motion.fxPath?.length)
          map?.playEffect(ui.motion.fxTile, ui.motion.tag, ui.motion);
        if (/^(善神|恶神)/.test(ui.motion.tag || ''))
          ctx.toast?.(ui.motion.text, ui.motion.hostile ? 'warning' : 'success');
      }
      patchCached(feedback, cue(display, ui.motion));
      if (ui.motion?.kind === 'dice' && prev?.ui.motion !== ui.motion) mountDice(feedback, ui.motion);
      const hasBid = !!incomingOffer(game);
      patchCached(head, hud(game, ui, hasBid));
      patchCached(controls, tools(game, ui));
      patchCached(bottom, dock(game, ui, hasBid));
      const html = ui.motion ? '' : panel(game, ui);
      const playing = game.phase === 'arcade' && !ui.motion && !ui.panel && !game.pending && !game.discards;
      if (!playing && arcade) {
        arcade.destroy();
        arcade = null;
      }
      patchCached(modal, html, { scrollSelectors: '.mp-scroll' });
      if (playing && !arcade) {
        arcade = mountArcade(modal, () => getState().game.arcade, send);
      }
      host?.classList.toggle('spa-shell-modal-open', !!html);
      schedule();
    }
    function handleTile(n) {
      if (disposed || paused) return;
      const { game, ui } = getState();
      const dismissibleAlert = ui.motion?.kind === 'alert' && !game.turn && game.phase === 'ready';
      if (ui.motion && !dismissibleAlert) return;
      if (dismissibleAlert) edit({ motion: null });
      ctx.sound?.play?.('click');
      if (!ui.target) edit({ panel: 'detail', tile: n, destination: null });
      else if (ui.target === 'source') {
        const ok = ui.mode === 'building' ? (game.plots[n] || game.vacant[n])?.level
          : ui.mode === 'roamer' ? game.roamers.some((r) => r.pos === n && r.kind !== '恶犬')
          : game.spirits[n] || game.traps[n];
        if (ok) edit({ source: n, target: 'tile' });
        else ctx.toast?.('这里没有可移动的目标', 'warning');
      } else if (ui.card === '拆屋卡' && game.traps[n] && (game.plots[n] || game.vacant[n])?.level) {
        edit({ tile: n, panel: 'demolish' });
      } else {
        if (!send({ type: 'card', card: ui.card, target: n, source: ui.source, actor: ui.actor, mode: ui.mode }, clear)) {
          ctx.toast?.(cards[ui.card][2] + '，当前条件不符', 'warning');
        } else {
          const st = getState();
          if (!st.ui.motion) {
            ctx.sound?.play?.('mj_chi');
            map?.playEffect(n, ui.card);
          }
          ctx.toast?.(st.game.log[0], 'info');
        }
      }
    }
    const clear = { panel: '', target: '', card: '', source: undefined, actor: undefined, mode: undefined, magicReport: null, fateRevealed: 1 };
    function click(e) {
      const node = e.target.closest('[data-mp]');
      if (!node || node.disabled || disposed || paused) return;
      const { game, ui } = getState(),
        action = node.dataset.mp === 'plaza' ? 'tile' : node.dataset.mp,
        v = node.dataset.value || '',
        n = Number(v);
      const [a, b] = v.split(',');
      const fire = (target, building, card = ui.card, cardIndex) => {
        if (!send({ type: 'card', card, target, source: ui.source, building, cardIndex }, clear)) {
          ctx.toast?.(cards[card][2] + '，当前条件不符', 'warning');
        } else {
          const st = getState();
          if (!st.ui.motion) {
            ctx.sound?.play?.('mj_chi');
            const fxPos =
              cards[card][0] === 'tile' || cards[card][0] === 'warp'
                ? target
                : ['enemy', 'actor'].includes(cards[card][0])
                  ? st.game.players[target]?.pos
                  : st.game.players[0].pos;
            if (fxPos != null) map?.playEffect(fxPos, card);
          }
          ctx.toast?.(st.game.log[0], 'info');
        }
      };
      if (action === 'skipCue') {
        if (ui.motion && ['alert', 'event', 'arrival'].includes(ui.motion.kind)) {
          cancel();
          advance();
        }
        return;
      }
      const dismissibleAlert = ui.motion?.kind === 'alert' && !game.turn && game.phase === 'ready';
      if (ui.motion && !dismissibleAlert && !['speed', 'follow', 'overview'].includes(action)) return;
      if (dismissibleAlert && !['speed', 'follow', 'overview'].includes(action)) edit({ motion: null });
      if (action === 'tile' && map.dragged()) return;
      ctx.sound?.play?.('click');
      switch (action) {
        case 'open':
          edit({
            ...clear,
            panel: v,
            ...(v === 'hand' ? { bag: game.players[0].hand.length ? 0 : 1 } : {}),
            ...(v === 'exchange' ? { partner: 0 } : {}),
          });
          break;
        case 'cancel':
        case 'close':
          if (ui.panel === 'magicResult' && ui.reportQueue?.length && !game.pending && !game.discards && !game.auction && game.phase !== 'over') {
            const [nextRep, ...restQueue] = ui.reportQueue;
            const rev = nextRep?.draws?.length && !nextRep.affectedMe ? nextRep.draws.length : 1;
            edit({ ...clear, panel: 'magicResult', magicReport: nextRep, reportQueue: restQueue, fateRevealed: rev });
          } else {
            edit({ ...clear, panel: ui.fresh ? 'setup' : '' });
          }
          break;
        case 'config':
          edit({ config: { ...ui.config, [a]: ['map', 'mode', 'vehicle'].includes(a) ? b : Number(b) } });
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
        case 'locate':
          if (game.players[n].out) edit({ ...clear, panel: 'player', player: n });
          else {
            map.locate(n);
            edit({ ...clear, panel: '', overview: false });
          }
          break;
        case 'focusTile':
          map.focusTile(n);
          edit({ ...clear, panel: '', overview: false });
          break;
        case 'status':
          edit({ ...clear, panel: 'status', player: n });
          break;
        case 'shelf':
          edit({ shelf: n, shopNotice: null });
          break;
        case 'player':
          edit({ ...clear, panel: 'player', player: n });
          break;
        case 'destination':
        case 'guideTab':
        case 'guideShelf':
        case 'logTab':
        case 'qty':
          edit({ [action]: n });
          break;
        case 'revealFate':
          ctx.sound?.play?.('mj_chi');
          edit({ fateRevealed: Math.max(ui.fateRevealed || 1, n) });
          break;
        case 'quote':
          edit({ quote: n });
          modal.querySelector('.mp-market .mp-scroll').scrollTop = 0;
          break;
        case 'marketCard':
          if (!game.turn && cards[v]?.[0] === 'stock' && send({ type: 'card', card: v, target: ui.quote })) {
            ctx.sound?.play?.('mj_chi');
            ctx.toast?.(getState().game.log[0], 'info');
          }
          break;
        case 'partner':
          edit({ ...clear, panel: 'exchange', partner: n });
          break;
        case 'decline':
          send({ type: 'decline' });
          break;
        case 'acceptOffer':
        case 'exchange': {
          const form = modal.querySelector('.mp-deal');
          if (!form) break;
          const offer = action === 'acceptOffer' ? incomingOffer(game)?.offer : readExchange(form);
          if (!offer) break;
          const { error } = evaluateExchange(game, offer);
          if (error) form.querySelector('output').textContent = error;
          else send(offer, clear);
          break;
        }
        case 'insure':
          send({ type: action });
          break;
        case 'expand':
          send({ type: action, id: n });
          break;
        case 'subscribe': {
          const input = modal.querySelector('[data-field-key="subscribe-' + n + '"]');
          if (!/^\d+$/.test(input.value) || !send({ type: action, i: n, n: Number(input.value) }))
            ctx.toast?.('请输入可买范围内的整数股数', 'warning');
          else ctx.toast?.(getState().game.log[0], 'success');
          break;
        }
        case 'trade':
          send({ type: action, i: Number(a), n: ui.qty, buy: b === '0' }, { quote: Number(a) });
          break;
        case 'research':
          send({ type: action, card: v });
          break;
        case 'property':
          send({ type: action, id: Number(a), action: b }, { panel: 'player' });
          break;
        case 'buy':
          send({ type: action, building: v || undefined });
          break;
        case 'bag':
          edit({ bag: n, card: '' });
          break;
        case 'roll':
          if (maxDice(game.players[0]) > 1) edit({ panel: 'dice' });
          else send({ type: 'roll' });
          break;
        case 'dice':
          send({ type: 'roll', dice: n }, clear);
          break;
        case 'discard':
          send({ type: 'discard', index: n }, clear);
          break;
        case 'respond':
          send({ type: action, card: a, target: Number(b) }, clear);
          break;
        case 'roamer':
          send({ type: 'card', card: ui.card, roamer: n }, clear);
          break;
        case 'warpActor':
          edit({ panel: '', target: 'tile', actor: n });
          break;
        case 'clean':
          send({ type: 'card', card: ui.card, mode: v }, clear);
          break;
        case 'demolish':
          if (!send({ type: 'card', card: ui.card, target: ui.tile, structure: !!n }, clear))
            ctx.toast?.('这栋建筑不能拆除', 'warning');
          break;
        case 'surrender':
          send({ type: action }, clear);
          break;
        case 'done':
          send({ type: action });
          break;
        case 'transfer': {
          const input = modal.querySelector('[data-field-key="bank-amount"]');
          const raw = input.value.trim(), amount = Number(raw);
          if (!/^\d+$/.test(raw) || !Number.isSafeInteger(amount) || amount <= 0) {
            ctx.toast?.('请输入大于零的整数金额', 'warning');
            input.focus();
            break;
          }
          const command = ['borrow', 'repay'].includes(v) ? { type: v, n: amount }
            : { type: 'bank', n: v === 'withdraw' ? -amount : amount };
          if (send(command)) input.value = '';
          else ctx.toast?.(v === 'borrow' ? '超过可借额度' : v === 'repay' ? '请核对欠款和可用余额' : '可用余额不足', 'warning');
          break;
        }
        case 'repay':
          send({ type: action });
          break;
        case 'borrow':
        case 'ticket':
        case 'bid':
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
        case 'release':
          if (send({ type: 'facility', kind: 'release', target: n })) ctx.toast?.(getState().game.log[0], 'info');
          break;
        case 'facility':
          if (send({ type: action, kind: v }) && !getState().ui.motion) {
            ctx.sound?.play?.('mj_chi');
            ctx.toast?.(getState().game.log[0], 'info');
          }
          break;
        case 'shop':
        case 'sell':
          if (send({ type: action, card: v }, { shopNotice: v })) ctx.sound?.play?.('g2048_merge');
          break;
        case 'pick':
          edit({ card: v });
          break;
        case 'use': {
          const kind = cards[ui.card][0];
          const me = game.players[0];
          if (ui.card === '改建卡') {
            if (game.plots[me.pos]?.level && !game.plots[me.pos].loan) edit({ panel: 'targets', tile: me.pos });
            else ctx.toast?.('脚下没有可改建的建筑', 'warning');
          } else if (ui.card === '送神卡' && badGod(me.god) && me.bombs.length) edit({ panel: 'remove' });
          else if (ui.card === '机器娃娃' && choices(game, me).length > 1) edit({ panel: 'targets' });
          else if (kind === 'self') fire();
          else if (kind === 'tile') edit({ panel: '', target: 'tile' });
          else edit({ panel: 'targets' });
          break;
        }
        case 'aim':
          edit({ mode: v, target: 'source', panel: '' });
          break;
        case 'tile':
          handleTile(n);
          break;
        case 'fire':
          if (ui.card === '抢夺卡') edit({ panel: 'steal', player: n });
          else fire(n);
          break;
        case 'pickRival':
          edit({ panel: 'targets' });
          break;
        case 'steal':
          fire(ui.player, undefined, ui.card, n);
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
    function orderInput(e) {
      if (e.target.dataset.fieldKey !== 'order') return;
      const raw = e.target.value;
      edit({ qty: /^\d+$/.test(raw) && Number(raw) > 0 && Number.isSafeInteger(Number(raw)) ? Number(raw) : -1 });
    }
    root.addEventListener('click', click);
    modal.addEventListener('input', orderInput);
    modal.addEventListener('change', updateExchangeField);
    const unsubscribe = session.subscribe(render);
    render(getState());
    let attachment;
    if (!root.isConnected && typeof ResizeObserver === 'function') {
      attachment = new ResizeObserver(() => {
        if (disposed || !root.isConnected) return;
        attachment.disconnect();
        if (!map) render(getState());
      });
      attachment.observe(stage);
    }
    function unmount({ skipPersist = false } = {}) {
      if (disposed) return;
      disposed = true;
      cancel();
      arcade?.destroy();
      attachment?.disconnect();
      unsubscribe();
      bus.all.clear();
      root.removeEventListener('click', click);
      modal.removeEventListener('input', orderInput);
      modal.removeEventListener('change', updateExchangeField);
      destroyDice();
      map?.destroy();
      host?.classList.remove('spa-shell-modal-open');
      root.remove();
      if (!skipPersist) persist(true);
    }
    const pause = () => {
      paused = true;
      arcade?.pause();
      cancel();
    };
    const resume = () => {
      paused = false;
      arcade?.resume();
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
