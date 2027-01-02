/**
 * Modular game registry with cache-bustable dynamic loading and per-game
 * error isolation so one broken game module cannot break the lobby.
 */

async function safeLoadModule(baseUrl, relPath, exportName, shellQuery) {
  try {
    const mod = await import(new URL(`${relPath}${shellQuery}`, baseUrl).href);
    return mod?.[exportName] || null;
  } catch (err) {
    console.warn(`[CatCart] 加载游戏模块失败 (${relPath}):`, err);
    return null;
  }
}

function waitForLinkReady(link) {
  return new Promise((resolve) => {
    let settled = false;
    let timer = null;
    const finish = () => {
      if (settled) return;
      settled = true;
      if (timer !== null) clearTimeout(timer);
      try {
        link.removeEventListener?.('load', finish);
        link.removeEventListener?.('error', finish);
      } catch (_) {}
      resolve();
    };
    timer = setTimeout(finish, 1500);
    try {
      link.addEventListener('load', finish, { once: true });
      link.addEventListener('error', finish, { once: true });
    } catch (_) {
      finish();
    }
  });
}

/**
 * Ensures the shell stylesheet plus every catalog game stylesheet exist and
 * carry the hot-reload cache-bust suffix. This lives in registry.js because
 * registry.js is re-imported on every hot reload (unlike index.js), so newly
 * added games get their CSS injected before app.mount() renders them.
 */
export async function ensureCatalogStylesheets(baseUrl, catalog, suffix = '') {
  if (
    typeof document === 'undefined' ||
    !document.head ||
    typeof document.querySelectorAll !== 'function' ||
    typeof document.createElement !== 'function'
  ) {
    return;
  }

  const pluginRootUrl = new URL('./', baseUrl).href;
  const docBase =
    (typeof document !== 'undefined' && document.baseURI) ||
    globalThis.location?.href ||
    baseUrl;
  const paths = ['./style.css', ...(Array.isArray(catalog) ? catalog : []).map((g) => g.stylesheet).filter(Boolean)];
  const waiters = [];

  for (const relPath of paths) {
    const targetUrl = new URL(relPath, baseUrl).href;
    const nextHref = `${targetUrl}${suffix}`;
    const cleanTarget = relPath.replace(/^\.\//, '');
    let matched = null;

    const links = document.querySelectorAll('link[rel="stylesheet"]');
    for (const link of links) {
      const href = link.getAttribute?.('href') || '';
      const cleanHref = href.split('?')[0];
      let resolved = '';
      try {
        if (typeof link.href === 'string' && link.href.includes('://')) {
          resolved = link.href.split('?')[0];
        } else {
          resolved = new URL(cleanHref, docBase).href;
        }
      } catch (_) {}
      // Only accept matches that resolve inside this plugin's folder against
      // document.baseURI; never touch host page <link href="style.css">!
      const inPluginFolder = resolved.startsWith(pluginRootUrl);
      if (
        resolved === targetUrl ||
        (inPluginFolder && (cleanHref === relPath || cleanHref.endsWith(`/${cleanTarget}`)))
      ) {
        matched = link;
        break;
      }
    }

    if (matched) {
      const prevHref = matched.getAttribute?.('href') || '';
      if (prevHref !== nextHref) {
        matched.setAttribute?.('href', nextHref);
        if (typeof matched.addEventListener === 'function') {
          waiters.push(waitForLinkReady(matched));
        }
      }
      continue;
    }

    const link = document.createElement('link');
    link.rel = 'stylesheet';
    link.setAttribute?.('href', nextHref);
    document.head.appendChild(link);
    if (typeof link.addEventListener === 'function') {
      waiters.push(waitForLinkReady(link));
    }
  }

  await Promise.all(waiters);
}

export async function loadGameCatalog(baseUrl, shellQuery = new URL(import.meta.url).search) {
  const [
    mahjongGame,
    game2048,
    minesweeperGame,
    freecellGame,
    sudokuGame,
    spiderGame,
    tetrisGame,
    watersortGame,
    snakeGame,
    texasholdemGame,
    blackjackGame,
    catnestGame,
    goGame,
    gomokuGame,
    monopolyGame,
    diceProbeGame,
  ] = await Promise.all([
    safeLoadModule(baseUrl, './games/mahjong/index.js', 'mahjongGame', shellQuery),
    safeLoadModule(baseUrl, './games/2048/index.js', 'game2048', shellQuery),
    safeLoadModule(baseUrl, './games/minesweeper/index.js', 'minesweeperGame', shellQuery),
    safeLoadModule(baseUrl, './games/freecell/index.js', 'freecellGame', shellQuery),
    safeLoadModule(baseUrl, './games/sudoku/index.js', 'sudokuGame', shellQuery),
    safeLoadModule(baseUrl, './games/spider/index.js', 'spiderGame', shellQuery),
    safeLoadModule(baseUrl, './games/tetris/index.js', 'tetrisGame', shellQuery),
    safeLoadModule(baseUrl, './games/watersort/index.js', 'watersortGame', shellQuery),
    safeLoadModule(baseUrl, './games/snake/index.js', 'snakeGame', shellQuery),
    safeLoadModule(baseUrl, './games/texasholdem/index.js', 'texasholdemGame', shellQuery),
    safeLoadModule(baseUrl, './games/blackjack/index.js', 'blackjackGame', shellQuery),
    safeLoadModule(baseUrl, './games/catnest/index.js', 'catnestGame', shellQuery),
    safeLoadModule(baseUrl, './games/go/index.js', 'goGame', shellQuery),
    safeLoadModule(baseUrl, './games/gomoku/index.js', 'gomokuGame', shellQuery),
    safeLoadModule(baseUrl, './games/monopoly/index.js', 'monopolyGame', shellQuery),
    safeLoadModule(baseUrl, './games/dice-probe/index.js', 'diceProbeGame', shellQuery),
  ]);

  const catalog = [
    {
      id: 'mahjong',
      name: mahjongGame?.name || '麻将全集',
      icon: mahjongGame?.icon || '🀄',
      subtitle:
        mahjongGame?.subtitle || '大众 · 国标81番 · 四川血战血流 · 日本立直 · 多局制',
      status: mahjongGame ? 'ready' : 'planned',
      degraded: !mahjongGame,
      phase: 'Phase 1',
      stylesheet: './games/mahjong/styles/mahjong.css',
      module: mahjongGame || null,
    },
    {
      id: '2048',
      name: game2048?.name || '2048',
      icon: game2048?.icon || '🔢',
      subtitle: game2048?.subtitle || '滑块合成 · 支持多步撤回 · 无尽冲击高分',
      status: game2048 ? 'ready' : 'planned',
      degraded: !game2048,
      phase: 'Phase 2',
      stylesheet: './games/2048/styles/2048.css',
      module: game2048 || null,
    },
    {
      id: 'minesweeper',
      name: minesweeperGame?.name || '扫雷',
      icon: minesweeperGame?.icon || '💣',
      subtitle:
        minesweeperGame?.subtitle || '无猜版 · 六难度 · 挖雷/插旗切换 · 长按插旗 · 点数字快开',
      status: minesweeperGame ? 'ready' : 'planned',
      degraded: !minesweeperGame,
      phase: 'Phase 3',
      stylesheet: './games/minesweeper/styles/minesweeper.css',
      module: minesweeperGame || null,
    },
    {
      id: 'freecell',
      name: freecellGame?.name || '空当接龙',
      icon: freecellGame?.icon || '🃏',
      subtitle:
        freecellGame?.subtitle || '单点智能移牌 · 一键自动收牌 · 支持撤回与重玩',
      status: freecellGame ? 'ready' : 'planned',
      degraded: !freecellGame,
      phase: 'Phase 4',
      stylesheet: './games/freecell/styles/freecell.css',
      module: freecellGame || null,
    },
    {
      id: 'sudoku',
      name: sudokuGame?.name || '数独',
      icon: sudokuGame?.icon || '🔢',
      subtitle:
        sudokuGame?.subtitle || '唯一解生成 · 四档难度 · 铅笔笔记 · 多步撤回 · 智能提示',
      status: sudokuGame ? 'ready' : 'planned',
      degraded: !sudokuGame,
      phase: 'Phase 5',
      stylesheet: './games/sudoku/styles/sudoku.css',
      badgeBg: '#243c54',
      badgeBorder: '#122130',
      module: sudokuGame || null,
    },
    {
      id: 'spider',
      name: spiderGame?.name || '蜘蛛纸牌',
      icon: spiderGame?.icon || '🕷️',
      subtitle: spiderGame?.subtitle || '10 列经典蜘蛛 · 智能落位 · 一键提示 · 多步撤回',
      status: spiderGame ? 'ready' : 'planned',
      degraded: !spiderGame,
      phase: 'Phase 6',
      stylesheet: './games/spider/styles/spider.css',
      badgeBg: '#3b1c36',
      badgeBorder: '#1d0a1a',
      module: spiderGame || null,
    },
    {
      id: 'tetris',
      name: tetrisGame?.name || '俄罗斯方块',
      icon: tetrisGame?.icon || '🧱',
      subtitle: tetrisGame?.subtitle || '完整 SRS 踢墙 · T-Spin 旋到底 · 7-Bag 公平随机',
      status: tetrisGame ? 'ready' : 'planned',
      degraded: !tetrisGame,
      phase: 'Phase 7',
      stylesheet: './games/tetris/styles/tetris.css',
      badgeBg: '#342f54',
      badgeBorder: '#1a172e',
      module: tetrisGame || null,
    },
    {
      id: 'watersort',
      name: watersortGame?.name || '倒水瓶',
      icon: watersortGame?.icon || '🧪',
      subtitle: watersortGame?.subtitle || '无尽闯关 · 色标辅助 · 满瓶归色 · 多步撤回',
      status: watersortGame ? 'ready' : 'planned',
      degraded: !watersortGame,
      phase: 'Phase 8',
      stylesheet: './games/watersort/styles/watersort.css',
      badgeBg: '#24474f',
      badgeBorder: '#12272c',
      module: watersortGame || null,
    },
    {
      id: 'snake',
      name: snakeGame?.name || '贪吃蛇',
      icon: snakeGame?.icon || '🐍',
      subtitle:
        snakeGame?.subtitle || '拐点缓冲防反杀 · 经典撞墙/穿墙双模式 · 限时金果',
      status: snakeGame ? 'ready' : 'planned',
      degraded: !snakeGame,
      phase: 'Phase 9',
      stylesheet: './games/snake/styles/snake.css',
      badgeBg: '#344733',
      badgeBorder: '#1a261a',
      module: snakeGame || null,
    },
    {
      id: 'texasholdem',
      name: texasholdemGame?.name || '德州扑克',
      icon: texasholdemGame?.icon || '♠️',
      subtitle:
        texasholdemGame?.subtitle || '4人无限注牌桌 · 边池结算 · 实时胜率参谋',
      status: texasholdemGame ? 'ready' : 'planned',
      degraded: !texasholdemGame,
      phase: 'Phase 10',
      stylesheet: './games/texasholdem/styles/texasholdem.css',
      badgeBg: '#1d4034',
      badgeBorder: '#0e221b',
      module: texasholdemGame || null,
    },
    {
      id: 'blackjack',
      name: blackjackGame?.name || '21点',
      icon: blackjackGame?.icon || '🂡',
      subtitle:
        blackjackGame?.subtitle || '经典3:2赔付 · 分牌加倍投降 · 实时策略参谋',
      status: blackjackGame ? 'ready' : 'planned',
      degraded: !blackjackGame,
      phase: 'Phase 11',
      stylesheet: './games/blackjack/styles/blackjack.css',
      badgeBg: '#4e1d27',
      badgeBorder: '#260b11',
      module: blackjackGame || null,
    },
    {
      id: 'catnest',
      name: catnestGame?.name || '猫窝物语',
      icon: catnestGame?.icon || '🌾',
      subtitle:
        catnestGame?.subtitle || '纯文字慢节奏庄园 · 种养烹探 · 咪芽养成',
      status: catnestGame ? 'ready' : 'planned',
      degraded: !catnestGame,
      phase: 'Phase 12',
      stylesheet: './games/catnest/styles/catnest.css',
      badgeBg: '#2c4d3a',
      badgeBorder: '#14261c',
      module: catnestGame || null,
    },
    {
      id: 'go',
      name: goGame?.name || '围棋',
      icon: goGame?.icon || '⚪',
      subtitle:
        goGame?.subtitle || '9/13/19路 · KataGo 三档AI · 零基础教程与参谋',
      status: goGame ? 'ready' : 'planned',
      degraded: !goGame,
      phase: 'Phase 13',
      stylesheet: './games/go/styles/go.css',
      badgeBg: '#4c3720',
      badgeBorder: '#281b0d',
      module: goGame || null,
    },
    {
      id: 'gomoku',
      name: gomokuGame?.name || '五子棋',
      icon: gomokuGame?.icon || '⚫',
      subtitle:
        gomokuGame?.subtitle || '标准/连珠禁手 · 三档算杀AI · 实时参谋',
      status: gomokuGame ? 'ready' : 'planned',
      degraded: !gomokuGame,
      phase: 'Phase 14',
      stylesheet: './games/gomoku/styles/gomoku.css',
      badgeBg: '#463222',
      badgeBorder: '#24180e',
      module: gomokuGame || null,
    },
    {
      id: 'monopoly',
      name: monopolyGame?.name || '大富翁',
      icon: 'monopoly',
      subtitle: monopolyGame?.subtitle || '喵星都市 · 买地盖楼 · 卡片与股市',
      status: monopolyGame ? 'ready' : 'planned',
      degraded: !monopolyGame,
      phase: 'Phase 15',
      stylesheet: './games/monopoly/styles/monopoly.css',
      badgeBg: '#4c2620',
      badgeBorder: '#28110e',
      module: monopolyGame || null,
    },
    {
      id: 'bubble',
      name: '泡泡龙',
      icon: '🫧',
      subtitle: '单指瞄准反弹 · 整片掉落解压',
      status: 'planned',
      phase: '规划中',
      module: null,
    },
    {
      id: 'breakout',
      name: '打砖块',
      icon: '🧱',
      subtitle: '分裂球/火球/激光道具加强版',
      status: 'planned',
      phase: '规划中',
      module: null,
    },
  ];

  if (diceProbeGame) {
    catalog.push({
      id: diceProbeGame.id,
      name: diceProbeGame.name,
      icon: diceProbeGame.icon,
      subtitle: diceProbeGame.subtitle,
      status: 'ready',
      phase: 'Phase 0 验机',
      hidden: true,
      module: diceProbeGame,
    });
  }

  await ensureCatalogStylesheets(baseUrl, catalog, shellQuery);

  const degradedGames = catalog.filter((item) => item.degraded).map((item) => ({ id: item.id, name: item.name }));

  return {
    GAME_CATALOG: catalog,
    degradedGames,
    getGameEntry(gameId) {
      return catalog.find((item) => item.id === gameId) || null;
    },
  };
}
