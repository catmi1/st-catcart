import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';

import { createLiteDom } from './dom-lite.mjs';
import { createScheduler } from '../shell/scheduler.js';
import { isValidAllTileId, tilesFromCodes, countsFromTiles } from '../games/mahjong/tiles.js';
import { calculateGuobiaoShanten } from '../games/mahjong/core/shanten.js';
import { FAN_TABLE as GUOBIAO_FANS, preset as guobiaoPreset } from '../games/mahjong/presets/guobiao.js';
import { PATTERN_TABLE as HOMETOWN_FANS, preset as hometownPreset } from '../games/mahjong/presets/hometown.js';
import {
  SICHUAN_PATTERN_TABLE,
  SICHUAN_EXTRA_TABLE,
  preset as sichuanPreset,
} from '../games/mahjong/presets/sichuan.js';
import { preset as riichiPreset } from '../games/mahjong/presets/riichi.js';
import { resolveFanCatalogEntry, FAN_CATALOG } from '../games/mahjong/ui/fan-catalog.js';
import { createModalsRenderer } from '../games/mahjong/ui/modals.js';
import { getMahjongAdvice } from '../games/mahjong/core/advisor.js';
import {
  createInitialMahjongState,
  dispatchMahjongCommand,
  isValidMahjongState,
  getTurnLegalActions,
} from '../games/mahjong/engine.js';
import { mahjongGame } from '../games/mahjong/index.js';
import { blackjackGame } from '../games/blackjack/index.js';
import { texasholdemGame } from '../games/texasholdem/index.js';
import {
  createInitialTexasholdemState,
  getBeginnerAdvice as getHoldemAdvice,
  makeCard,
} from '../games/texasholdem/engine.js';

function createFakeClock(start = 1000) {
  let now = start;
  let seq = 0;
  const timers = new Map();
  return {
    now: () => now,
    setTimeoutFn: (fn, ms) => {
      const id = ++seq;
      timers.set(id, { at: now + Math.max(0, ms), fn });
      return id;
    },
    clearTimeoutFn: (id) => { timers.delete(id); },
  };
}

function makeMjMountDom() {
  const dom = createLiteDom();
  return {
    dom,
    container: dom.container,
    clickBtn(root, dataset) {
      const btn = {
        disabled: false,
        dataset,
        closest(sel) { return sel === 'button[data-act]' ? btn : null; },
      };
      root.dispatch('click', { target: btn });
    },
  };
}

test('Fan catalog provides 100% plain-language explanations & valid SVG tile examples across all 4 presets', () => {
  const checks = [
    ...GUOBIAO_FANS.map((p) => ({ preset: guobiaoPreset, id: p.id, name: p.name, pts: `${p.fan}番` })),
    ...HOMETOWN_FANS.map((p) => ({ preset: hometownPreset, id: p.id, name: p.name, pts: `${p.base}分` })),
    ...SICHUAN_PATTERN_TABLE.map((p) => ({ preset: sichuanPreset, id: p.id, name: p.name, pts: `${p.base}番` })),
    ...SICHUAN_EXTRA_TABLE.map((p) => ({ preset: sichuanPreset, id: p.id, name: p.name, pts: `+${p.fan}番` })),
    ...riichiPreset.guide.patterns.map((p) => ({ preset: riichiPreset, id: p.id, name: p.name, pts: `${p.base}番` })),
    { preset: guobiaoPreset, id: 'flower', name: '花牌×1', pts: '+1番' },
    { preset: riichiPreset, id: 'dora', name: '宝牌×2', pts: '+2番' },
    { preset: riichiPreset, id: 'aka_dora', name: '赤宝牌×1', pts: '+1番' },
    { preset: riichiPreset, id: 'ura_dora', name: '里宝牌×1', pts: '+1番' },
    { preset: hometownPreset, id: 'missing_suit', name: '缺一门', pts: '+1分' },
    { preset: hometownPreset, id: 'missing_suit', name: '缺两门', pts: '+2分' },
    { preset: hometownPreset, id: 'an_gang', name: '暗杠×1', pts: '+2分' },
    { preset: hometownPreset, id: 'ming_gang', name: '明杠×1', pts: '+1分' },
    { preset: hometownPreset, id: 'gang_flower', name: '杠上开花', pts: '+2分' },
    { preset: hometownPreset, id: 'rob_gang', name: '抢杠胡', pts: '+2分' },
    { preset: hometownPreset, id: 'sea_bottom', name: '海底捞月', pts: '+2分' },
    { preset: hometownPreset, id: 'mult_menqing_zimo', name: '门清自摸', pts: '×4' },
    { preset: hometownPreset, id: 'mult_menqing', name: '门清', pts: '×2' },
    { preset: hometownPreset, id: 'mult_zimo', name: '自摸', pts: '×2' },
  ];

  for (const c of checks) {
    const entry = resolveFanCatalogEntry(c.preset, { id: c.id, name: c.name, pts: c.pts });
    assert.ok(entry, `missing entry for ${c.preset.id}:${c.id}`);
    assert.ok(entry.plain.length >= 16, `plain explanation too short for ${c.preset.id}:${c.id}: ${entry.plain}`);
    assert.ok(entry.groups.length >= 1, `missing visual tile groups for ${c.preset.id}:${c.id}`);
    const tiles = entry.groups.flatMap((g) => g.tiles || []);
    assert.ok(tiles.length >= 2, `too few example tiles for ${c.preset.id}:${c.id}`);
    for (const item of tiles) {
      assert.equal(isValidAllTileId(item.tile), true, `invalid tile id ${item.tile} in ${c.preset.id}:${c.id}`);
    }
    assert.ok(entry.caption.length >= 6, `missing caption for ${c.preset.id}:${c.id}`);
  }

  // Spot-check Yaojiuke 1x3 (from user screenshot) renders rich tile groups + ×3 multiplier note
  const yaoEntry = resolveFanCatalogEntry(guobiaoPreset, { id: 'yaojiuke', name: '幺九刻', pts: '1×3番' });
  assert.ok(yaoEntry.countNote.includes('3'));
  assert.ok(yaoEntry.groups.length >= 3);
  assert.ok(Object.keys(FAN_CATALOG).length >= 130);
});

test('Settlement fan modal renders SVG tile examples, caption, and count note for 幺九刻 1×3番', () => {
  const base = createInitialMahjongState({ seed: 12, presetId: 'guobiao' });
  const fakeSettled = {
    ...base,
    phase: 'round_over',
    lastSettlement: {
      kind: 'self_draw',
      roundNo: 1,
      dealer: 0,
      nextDealer: 0,
      loserSeat: null,
      winTile: 32,
      robbedTile: null,
      winners: [
        {
          seat: 0,
          hand: [0, 0, 0, 27, 27, 27, 32, 32, 32, 33, 33],
          melds: [{ type: 'pong', tiles: [29, 29, 29], from: 1 }],
          totalWon: 102,
          breakdown: {
            presetId: 'guobiao',
            patterns: [{ id: 'yaojiuke', name: '幺九刻', base: 1, count: 3, points: 3 }],
            extras: [],
            totalFan: 26,
            mainFan: 25,
            flowerFan: 1,
          },
        },
      ],
      transfers: [],
      scoreDeltas: [102, -34, -34, -34],
      scoresAfter: [302, 166, 166, 166],
      finalHands: [],
      playerWaits: [],
    },
  };

  const modals = createModalsRenderer({
    getState: () => fakeSettled,
    getUi: () => ({ resetArmed: false, fanExplain: { id: 'yaojiuke', name: '幺九刻', pts: '1×3番' } }),
    getPrefs: () => ({}),
    getPreset: () => guobiaoPreset,
  });

  const html = modals.renderSettlementCard();
  assert.ok(html.includes('data-role="fan-explain-card"'));
  assert.ok(html.includes('data-role="fan-explain-example"'));
  assert.ok(html.includes('牌例图解'));
  assert.ok(html.includes('spa-mj-tile-svg-mini'));
  assert.ok(html.includes('×3'));
  assert.ok(html.includes('1万、9条、东风'));
});

test('All 4 Mahjong presets ship complete zero-base tutorials with core, steps, SVG formulas & pitfalls', () => {
  const presets = [
    { preset: hometownPreset, minFormulas: 4 },
    { preset: guobiaoPreset, minFormulas: 4 },
    { preset: sichuanPreset, minFormulas: 3 },
    { preset: riichiPreset, minFormulas: 3 },
  ];

  for (const { preset, minFormulas } of presets) {
    const tut = preset.guide?.tutorial;
    assert.ok(tut, `${preset.id} missing tutorial`);
    assert.ok(tut.core?.title && tut.core?.text, `${preset.id} missing core`);
    assert.ok(Array.isArray(tut.steps) && tut.steps.length >= 3, `${preset.id} missing 3+ steps`);
    assert.ok(Array.isArray(tut.formulas) && tut.formulas.length >= minFormulas, `${preset.id} formulas < ${minFormulas}`);
    assert.ok(Array.isArray(tut.pitfalls) && tut.pitfalls.length >= 3, `${preset.id} missing 3+ pitfalls`);
    for (const f of tut.formulas) {
      assert.ok(Array.isArray(f.tiles) && f.tiles.length >= 13, `${preset.id} formula ${f.title} missing SVG tiles`);
      for (const t of f.tiles) assert.equal(isValidAllTileId(t), true);
    }

    const modals = createModalsRenderer({
      getState: () => createInitialMahjongState({ seed: 1, presetId: preset.id }),
      getUi: () => ({ guideOpen: true, guideTab: 'tutorial' }),
      getPrefs: () => ({}),
      getPreset: () => preset,
    });
    const html = modals.renderPatternGuideModal();
    assert.ok(html.includes('data-role="tutorial-basics"'), `${preset.id} tutorial missing basics block`);
    assert.ok(html.includes('4 副成组 + 1 对将'), `${preset.id} tutorial missing win formula`);
    assert.ok(html.includes('data-role="tutorial-steps"'), `${preset.id} tutorial missing steps`);
    assert.ok(html.includes('data-role="tutorial-formulas"'), `${preset.id} tutorial missing formulas`);
    assert.ok(html.includes('data-role="tutorial-pitfalls"'), `${preset.id} tutorial missing pitfalls`);
    if (preset.id === 'hometown') {
      assert.ok(html.includes('data-role="tutorial-basics" open'), 'hometown defaults basics open');
    }
  }
});

test('Mahjong advisor gives actionable redacted advice across turn, dingque, reaction, and hides on round_over', () => {
  // 1. Hometown player turn
  const htState = createInitialMahjongState({ seed: 7, dealer: 0, presetId: 'hometown' });
  const legal = getTurnLegalActions(htState);
  const advice = getMahjongAdvice(htState, hometownPreset, { legalTurnActions: legal });
  assert.ok(advice);
  assert.ok(advice.actionLabel.length > 0);
  assert.ok(advice.reason.length > 8);
  assert.ok(Number.isInteger(advice.recommendTile) || Boolean(advice.recommendAct));

  // 2. Sichuan opening dingque
  const scState = createInitialMahjongState({ seed: 9, dealer: 0, presetId: 'sichuan' });
  assert.equal(scState.phase, 'awaiting_dingque');
  const dqAdvice = getMahjongAdvice(scState, sichuanPreset, {});
  assert.ok(dqAdvice);
  assert.equal(dqAdvice.recommendAct, 'pick-dingque');
  assert.ok([0, 1, 2].includes(dqAdvice.recommendSuit));
  assert.ok(dqAdvice.reason.includes('万') && dqAdvice.reason.includes('条') && dqAdvice.reason.includes('筒'));

  // 3. Round over returns null (no filler advice)
  const ended = { ...htState, phase: 'round_over' };
  assert.equal(getMahjongAdvice(ended, hometownPreset, {}), null);
});

test('Mahjong, Blackjack & Texas Holdem all expose explicit 参谋:开/关 toggle switches that work', () => {
  // 1. Mahjong DOM toggle & tutorial button
  const mjEnv = makeMjMountDom();
  const clock = createFakeClock();
  const scheduler = createScheduler({
    now: clock.now,
    setTimeoutFn: clock.setTimeoutFn,
    clearTimeoutFn: clock.clearTimeoutFn,
  });
  let mjSaved = null;
  const mjInst = mahjongGame.mount({
    container: mjEnv.container,
    scheduler,
    sound: { play() {} },
    storage: {
      getGameData: () => (mjSaved ? JSON.parse(JSON.stringify(mjSaved)) : null),
      setGameData: (_id, d) => { mjSaved = JSON.parse(JSON.stringify(d)); },
      updatePrefs: () => {},
    },
    toast() {},
    getPrefs: () => ({ mahjongGuideDismissed: false }),
  });
  const mjRoot = mjEnv.container.children[0];
  assert.ok(mjRoot.innerHTML.includes('data-act="toggle-advisor"'));
  assert.ok(mjRoot.innerHTML.includes('>参谋:开</button>'));
  assert.ok(mjRoot.innerHTML.includes('data-role="advisor-strip"'));
  assert.ok(mjRoot.innerHTML.includes('data-act="open-tutorial"'));
  assert.ok(mjRoot.innerHTML.includes('看图文教程'), 'hometown onboarding also shows tutorial CTA');

  // Toggle Mahjong advisor off
  mjEnv.clickBtn(mjRoot, { act: 'toggle-advisor' });
  assert.ok(mjRoot.innerHTML.includes('>参谋:关</button>'));
  assert.equal(mjRoot.innerHTML.includes('data-role="advisor-strip"'), false);
  assert.equal(mjRoot.innerHTML.includes('spa-mj-badge-rec'), false);
  assert.equal(isValidMahjongState(mjSaved), true, 'saved state with showAdvisor=false stays valid');

  // Toggle back on
  mjEnv.clickBtn(mjRoot, { act: 'toggle-advisor' });
  assert.ok(mjRoot.innerHTML.includes('>参谋:开</button>'));
  assert.ok(mjRoot.innerHTML.includes('data-role="advisor-strip"'));

  // Direct top-bar tutorial button opens tutorial tab immediately
  mjEnv.clickBtn(mjRoot, { act: 'open-tutorial', guideTab: 'tutorial', tab: 'tutorial' });
  assert.ok(mjRoot.innerHTML.includes('data-guide-tab-body="tutorial"'));
  mjInst.unmount();
  mjEnv.dom.restore();

  // 2. Blackjack DOM toggle text & behavior
  const bjDom = createLiteDom();
  const bjInst = blackjackGame.mount({
    container: bjDom.container,
    scheduler,
    sound: { play() {} },
    storage: { getGameData: () => null, setGameData: () => {} },
    toast() {},
  });
  bjInst.__test.click('close-guide');
  assert.ok(bjInst.__test.getHtml().includes('>参谋:开</button>'));
  assert.ok(bjInst.__test.getHtml().includes('data-role="advisor-strip"'));
  bjInst.__test.click('toggle-advisor');
  assert.ok(bjInst.__test.getHtml().includes('>参谋:关</button>'));
  assert.equal(bjInst.__test.getHtml().includes('data-role="advisor-strip"'), false);
  bjInst.unmount();
  bjDom.restore();

  // 3. Texas Hold'em DOM toggle text & behavior
  const thDom = createLiteDom();
  const thInst = texasholdemGame.mount({
    container: thDom.container,
    scheduler,
    sound: { play() {} },
    storage: { getGameData: () => null, setGameData: () => {}, updatePrefs: () => {} },
    getPrefs: () => ({ texasholdemGuideDismissed: true }),
    toast() {},
  });
  assert.match(thInst.__test.getHtml(), /参谋:开/);
  assert.ok(thInst.__test.getHtml().includes('data-role="beginner-advisor"'));
  thInst.__test.click('toggle-advice');
  assert.match(thInst.__test.getHtml(), /参谋:关/);
  assert.equal(thInst.__test.getHtml().includes('data-role="beginner-advisor"'), false);
  thInst.unmount();
  thDom.restore();
});

test('Fan example CSS uses one unified tile tray without per-group boxes or uneven tile top margins', () => {
  const css = fs.readFileSync(new URL('../games/mahjong/styles/mahjong.css', import.meta.url), 'utf8');
  const groupBlock = css.match(/\.spa-mj-fan-ex-group\s*\{([^}]*)\}/)?.[1] || '';
  assert.match(groupBlock, /border:\s*0/);
  assert.match(groupBlock, /background:\s*transparent/);
  const rowBlock = css.match(/\.spa-mj-fan-ex-row\s*\{([^}]*)\}/)?.[1] || '';
  assert.match(rowBlock, /background:\s*var\(--spa-surface\)/);
  assert.match(rowBlock, /align-items:\s*flex-end/);
  assert.doesNotMatch(css, /\.spa-mj-fan-ex-tile\.has-mark\s*\{[^}]*margin-top/, 'marked winning tile must never drop lower than sibling tiles');
});

test('Guobiao shanten & advisor fix: 1 open chi + pair never falsely reports 可胡牌 or 保门清', () => {
  // Exact hand from user screenshot: open chi 4W-5W-6W + 2W 3W 8W 2B 5B 5B 东 南 中 发
  const hand10 = tilesFromCodes('2W 3W 8W 2B 5B 5B 东 南 中 发');
  const sh = calculateGuobiaoShanten(countsFromTiles(hand10), 1);
  assert.ok(sh >= 2, `10-tile scattered hand + 1 open chi must not be shanten ${sh}`);

  const base = createInitialMahjongState({ seed: 3, dealer: 0, presetId: 'guobiao' });
  const waitingState = {
    ...base,
    currentTurn: 2,
    hands: [hand10, base.hands[1], base.hands[2], base.hands[3]],
    melds: [[{ type: 'chi', tiles: tilesFromCodes('4W 5W 6W'), from: 3 }], [], [], []],
    drawnTile: null,
  };
  const waitAdv = getMahjongAdvice(waitingState, guobiaoPreset, {});
  assert.ok(waitAdv);
  assert.notEqual(waitAdv.badge, '可胡牌', 'must never report 可胡牌 on non-winning hand');
  assert.doesNotMatch(waitAdv.actionLabel, /保门清/, 'must never suggest 保门清 after open chi');
  assert.doesNotMatch(waitAdv.reason, /保门清/, 'must never suggest 保门清 after open chi');

  // 11-tile turn (drew 白): still not winning
  const hand11 = tilesFromCodes('2W 3W 8W 2B 5B 5B 东 南 中 发 白');
  const turnState = {
    ...waitingState,
    currentTurn: 0,
    hands: [hand11, base.hands[1], base.hands[2], base.hands[3]],
    drawnTile: tilesFromCodes('白')[0],
  };
  const legal = getTurnLegalActions(turnState);
  const turnAdv = getMahjongAdvice(turnState, guobiaoPreset, { legalTurnActions: legal });
  assert.ok(turnAdv);
  assert.notEqual(turnAdv.badge, '可胡牌');
  assert.doesNotMatch(turnAdv.reason, /可胡牌/);
});

test('Texas Holdem advisor uses Chen preflop + Monte Carlo equity vs pot odds instead of blind folding', () => {
  // 1) Preflop: suited connectors 8♠ 7♠ facing a normal 2.5BB open should call, not blindly fold
  const pre = createInitialTexasholdemState({ seed: 11, mode: 'standard' });
  pre.phase = 'preflop';
  pre.currentTurn = 0;
  pre.bigBlind = 20;
  pre.currentBet = 50;
  pre.pot = 80;
  pre.players[0].streetBet = 0;
  pre.players[0].holeCards = [makeCard(0, 8), makeCard(0, 7)];
  const preAdv = getHoldemAdvice(pre);
  assert.equal(preAdv.recommendedAction, 'call', `suited connectors facing 2.5BB should call, got ${preAdv.recommendedAction}: ${preAdv.reason}`);

  // 2) Postflop: top pair (A♣ 8♣ on 8♠ 6♦ 2♥) must be recognized as 顶对 with strong equity (raise/call, never fold!)
  const flopTop = createInitialTexasholdemState({ seed: 11, mode: 'standard' });
  flopTop.phase = 'flop';
  flopTop.currentTurn = 0;
  flopTop.pot = 100;
  flopTop.currentBet = 40;
  flopTop.players[0].streetBet = 0;
  flopTop.players[0].holeCards = [makeCard(2, 14), makeCard(2, 8)];
  flopTop.communityCards = [makeCard(0, 8), makeCard(3, 6), makeCard(1, 2)];
  const topAdv = getHoldemAdvice(flopTop);
  assert.match(topAdv.handLabel, /顶对/);
  assert.match(topAdv.drawText, /胜率\d+%/);
  assert.notEqual(topAdv.recommendedAction, 'fold', `top pair A8 on 8-6-2 must not fold: ${topAdv.reason}`);

  // 3) Postflop trash (7♣ 2♦ on A♠ K♥ Q♦) facing heavy pot bet should fold with equity/odds explanation
  const flopTrash = createInitialTexasholdemState({ seed: 11, mode: 'standard' });
  flopTrash.phase = 'flop';
  flopTrash.currentTurn = 0;
  flopTrash.pot = 100;
  flopTrash.currentBet = 120;
  flopTrash.players[0].streetBet = 0;
  flopTrash.players[0].holeCards = [makeCard(2, 7), makeCard(3, 2)];
  flopTrash.communityCards = [makeCard(0, 14), makeCard(1, 13), makeCard(3, 12)];
  const trashAdv = getHoldemAdvice(flopTrash);
  assert.equal(trashAdv.recommendedAction, 'fold');
  assert.match(trashAdv.reason, /胜率.*赔率/);
  assert.doesNotMatch(topAdv.reason + trashAdv.reason, /约|\d+\.\d+/);
  const river = structuredClone(flopTop);
  river.phase = 'river';
  river.currentBet = 0;
  for (const opponent of river.players.slice(1)) opponent.allIn = true;
  river.communityCards.push(makeCard(1, 8), makeCard(1, 6));
  const finalAdvice = getHoldemAdvice(river);
  assert.equal(finalAdvice.recommendedAction, 'check');
  assert.match(finalAdvice.reason, /过牌/);
  assert.doesNotMatch(finalAdvice.reason, /下一张|跟注/);
  river.players[0].folded = true;
  assert.doesNotMatch(getHoldemAdvice(river).reason, /自动开始/);
  river.phase = 'hand_over';
  assert.equal(getHoldemAdvice(river).reason, '');
});

test('All three advisor cards (BJ / Holdem / Mahjong) share unified Holdem frame without side stripe & lock fixed height', () => {
  const files = [
    ['blackjack', '../games/blackjack/styles/blackjack.css', '.spa-bj-advisor', '.spa-bj-advisor-reason'],
    ['texasholdem', '../games/texasholdem/styles/texasholdem.css', '.spa-th-advisor', '.spa-th-advisor-reason'],
    ['mahjong', '../games/mahjong/styles/mahjong.css', '.spa-mj-advisor', '.spa-mj-advisor-reason'],
  ];
  for (const [name, rel, cardSel, reasonSel] of files) {
    const css = fs.readFileSync(new URL(rel, import.meta.url), 'utf8');
    const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const cardBody = css.match(new RegExp(`${esc(cardSel)}\\s*\\{([^}]*)\\}`))?.[1] || '';
    const reasonBody = css.match(new RegExp(`${esc(reasonSel)}\\s*\\{([^}]*)\\}`))?.[1] || '';
    assert.match(cardBody, /border:\s*1\.5px solid var\(--spa-warn-border\)/, `${name} advisor must use unified border`);
    assert.doesNotMatch(cardBody, /border-left:/, `${name} advisor must not have an abrupt colored left stripe`);
    assert.match(reasonBody, /height:\s*30px/, `${name} advisor reason must lock fixed height to prevent layout jump`);
    assert.match(reasonBody, /line-height:\s*15px/, `${name} advisor reason must lock exact 2-line height`);
  }

  // Portrait Mahjong top bar stays strictly single-row with floating More settings menu (zero 2-row block, zero scroll)
  const mjCss = fs.readFileSync(new URL('../games/mahjong/styles/mahjong.css', import.meta.url), 'utf8');
  assert.match(mjCss, /\.spa-mj-more-menu\s*\{[^}]*position:\s*absolute;/);
  assert.doesNotMatch(mjCss, /\.spa-mj-status-tools\s*\{/);
});

test('Guobiao advisor breaks out of 6-fan diffan trap via 混一色/箭刻 & blocks off-suit reactions', () => {
  // Exact screenshot hand: open chi 1B-2B-3B + hand 2W 3W 3B 4B 5B 6B 6B 发 发 发 1B
  // Discarding 1B yields an unwinnable 6-fan diffan tenpai; advisor must discard 2W or 3W for 筒混一色 (8+ fan)!
  const base = createInitialMahjongState({ seed: 5, dealer: 1, presetId: 'guobiao' });
  const hand11 = tilesFromCodes('2W 3W 3B 4B 5B 6B 6B 发 发 发 1B');
  const oneDot = tilesFromCodes('1B')[0];
  const twoWan = tilesFromCodes('2W')[0];
  const threeWan = tilesFromCodes('3W')[0];
  const turnState = {
    ...base,
    phase: 'playing',
    currentTurn: 0,
    hands: [hand11, base.hands[1], base.hands[2], base.hands[3]],
    melds: [[{ type: 'chi', tiles: tilesFromCodes('1B 2B 3B'), from: 3 }], [], [], []],
    drawnTile: oneDot,
  };
  const legal = getTurnLegalActions(turnState);
  const adv = getMahjongAdvice(turnState, guobiaoPreset, {
    legalTurnActions: legal,
    discardHintsMap: new Map(),
    diffanHint: { kind: 'discard', maxFan: 6, byDiscard: new Map([[oneDot, 6]]) },
  });
  assert.ok(adv);
  assert.notEqual(adv.recommendTile, oneDot, `must NOT recommend discarding 1B into 6-fan diffan: ${adv.reason}`);
  assert.ok(
    adv.recommendTile === twoWan || adv.recommendTile === threeWan,
    `expected discarding off-suit 2W or 3W, got ${adv.actionLabel} (${adv.reason})`,
  );
  assert.match(adv.badge, /混一色/);
  assert.match(adv.reason, /混一色|差番/);

  // Reaction guard: with 门清 七对 (6 pairs, already 0-shanten 24-fan tenpai!), rival discarding a tile
  // that can be ponged would destroy 七对 and drop EV to 0 -> kobalab/majiang-ai must advise rx-pass!
  const rxState = {
    ...turnState,
    phase: 'awaiting_reaction',
    currentTurn: 3,
    hands: [tilesFromCodes('2W 2W 5W 5W 3B 3B 6B 6B 8B 8B 发 发 9T'), base.hands[1], base.hands[2], base.hands[3]],
    melds: [[], [], [], []],
    drawnTile: null,
    pendingReaction: {
      kind: 'discard',
      tile: tilesFromCodes('2W')[0],
      sourceSeat: 3,
      optionsBySeat: {
        0: {
          canHu: false,
          canMingGang: false,
          canPong: true,
          canChi: false,
          chiCombos: [],
        },
      },
      choicesBySeat: {},
    },
  };
  const rxAdv = getMahjongAdvice(rxState, guobiaoPreset, {});
  assert.ok(rxAdv);
  assert.equal(rxAdv.recommendAct, 'rx-pass', `must pass ponging 2W to protect 24-fan 七对, got ${rxAdv.recommendAct}: ${rxAdv.reason}`);
});

test('Riichi advisor (kobalab/majiang-ai) protects Red-5 (赤宝5条) early and cuts isolated 发财', () => {
  // Exact screenshot hand: 2W 2W 3W | 2T 2T 赤5T 8T 9T | 4B 7B 7B 8B 9B | 发, indicator 9W (-> 1W dora)
  const base = createInitialMahjongState({ seed: 12, dealer: 0, presetId: 'riichi' });
  const hand14 = tilesFromCodes('2W 2W 3W 2T 5T 8T 9T 4B 7B 7B 8B 9B 发 2T');
  const redFiveTiao = tilesFromCodes('5T')[0];
  const faTile = tilesFromCodes('发')[0];
  const twoTiao = tilesFromCodes('2T')[0];
  const nineWan = tilesFromCodes('9W')[0];
  const turnState = {
    ...base,
    phase: 'playing',
    currentTurn: 0,
    hands: [hand14, base.hands[1], base.hands[2], base.hands[3]],
    melds: [[], [], [], []],
    drawnTile: twoTiao,
    doraRevealed: 1,
    deadWall: { ...base.deadWall, dora: [nineWan, ...(base.deadWall?.dora?.slice(1) || [])] },
    redFives: {
      ...base.redFives,
      enabled: true,
      hands: [{ [redFiveTiao]: 1 }, {}, {}, {}],
    },
  };
  const legal = getTurnLegalActions(turnState);
  const adv = getMahjongAdvice(turnState, riichiPreset, { legalTurnActions: legal });
  assert.ok(adv);
  assert.notEqual(adv.recommendTile, redFiveTiao, `must NOT recommend discarding 赤5条 early: ${adv.reason}`);
  assert.equal(adv.recommendTile, faTile, `kobalab/majiang-ai should cut isolated 发财, got ${adv.actionLabel} (${adv.reason})`);
});
