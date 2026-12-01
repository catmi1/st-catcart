/**
 * Modular game registry with cache-bustable dynamic loading and per-game
 * error isolation so one broken game module cannot break the lobby.
 */

async function safeLoadModule(baseUrl, relPath, exportName, suffix) {
  try {
    const mod = await import(new URL(`${relPath}${suffix}`, baseUrl).href);
    return mod?.[exportName] || null;
  } catch (err) {
    console.warn(`[PocketArcade] 加载游戏模块失败 (${relPath}):`, err);
    return null;
  }
}

export async function loadGameCatalog(baseUrl, suffix = '') {
  const [mahjongGame, game2048, minesweeperGame, freecellGame, diceProbeGame] = await Promise.all([
    safeLoadModule(baseUrl, './games/mahjong/index.js', 'mahjongGame', suffix),
    safeLoadModule(baseUrl, './games/2048/index.js', 'game2048', suffix),
    safeLoadModule(baseUrl, './games/minesweeper/index.js', 'minesweeperGame', suffix),
    safeLoadModule(baseUrl, './games/freecell/index.js', 'freecellGame', suffix),
    safeLoadModule(baseUrl, './games/dice-probe/index.js', 'diceProbeGame', suffix),
  ]);

  const catalog = [
    {
      id: 'mahjong',
      name: mahjongGame?.name || '麻将全集',
      icon: mahjongGame?.icon || '🀄',
      subtitle:
        mahjongGame?.subtitle || '大众 · 国标81番 · 四川血战血流 · 日本立直 · 多局制',
      status: mahjongGame ? 'ready' : 'planned',
      phase: 'Phase 1',
      module: mahjongGame || null,
    },
    {
      id: '2048',
      name: game2048?.name || '2048',
      icon: game2048?.icon || '🔢',
      subtitle: game2048?.subtitle || '滑块合成 · 支持多步撤回 · 无尽冲击高分',
      status: game2048 ? 'ready' : 'planned',
      phase: 'Phase 2',
      module: game2048 || null,
    },
    {
      id: 'minesweeper',
      name: minesweeperGame?.name || '扫雷',
      icon: minesweeperGame?.icon || '💣',
      subtitle:
        minesweeperGame?.subtitle || '无猜版 · 四难度 · 挖雷/插旗切换 · 长按插旗 · 点数字快开',
      status: minesweeperGame ? 'ready' : 'planned',
      phase: 'Phase 3',
      module: minesweeperGame || null,
    },
    {
      id: 'freecell',
      name: freecellGame?.name || '空当接龙',
      icon: freecellGame?.icon || '🃏',
      subtitle:
        freecellGame?.subtitle || '单点智能移牌 · 一键自动收牌 · 支持撤回与重玩',
      status: freecellGame ? 'ready' : 'planned',
      phase: 'Phase 4',
      module: freecellGame || null,
    },
    {
      id: 'monopoly',
      name: '大富翁',
      icon: '🎲',
      subtitle: '买地盖楼 · 机会命运卡 · 单机3电脑',
      status: 'planned',
      phase: '规划中',
      module: null,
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
      module: diceProbeGame,
    });
  }

  return {
    GAME_CATALOG: catalog,
    getGameEntry(gameId) {
      return catalog.find((item) => item.id === gameId) || null;
    },
  };
}
