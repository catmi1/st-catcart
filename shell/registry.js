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
  const [mahjongGame, diceProbeGame] = await Promise.all([
    safeLoadModule(baseUrl, './games/mahjong/index.js', 'mahjongGame', suffix),
    safeLoadModule(baseUrl, './games/dice-probe/index.js', 'diceProbeGame', suffix),
  ]);

  const catalog = [
    {
      id: 'mahjong',
      name: mahjongGame?.name || '大众麻将',
      icon: mahjongGame?.icon || '🀄',
      subtitle: mahjongGame?.subtitle || '136张 · 缺门/暗杠/门清自摸4倍/一炮多响',
      status: mahjongGame ? 'ready' : 'planned',
      phase: mahjongGame ? 'Phase 1b' : 'Phase 1',
      module: mahjongGame || null,
    },
    {
      id: 'monopoly',
      name: '大富翁',
      icon: '🎲',
      subtitle: '买地盖楼 · 机会命运卡 · 单机3电脑',
      status: 'planned',
      phase: 'Phase 2',
      module: null,
    },
    {
      id: 'freecell',
      name: '空当接龙',
      icon: '🃏',
      subtitle: '单点智能移牌 · 一键自动收牌',
      status: 'planned',
      phase: 'Phase 3',
      module: null,
    },
    {
      id: 'bubble',
      name: '泡泡龙',
      icon: '🫧',
      subtitle: '单指瞄准反弹 · 整片掉落解压',
      status: 'planned',
      phase: 'Phase 4',
      module: null,
    },
    {
      id: 'breakout',
      name: '打砖块',
      icon: '🧱',
      subtitle: '分裂球/火球/激光道具加强版',
      status: 'planned',
      phase: 'Phase 5',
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
