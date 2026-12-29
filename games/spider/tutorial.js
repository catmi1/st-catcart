/**
 * Zero-base 4-lesson tutorial for Spider Solitaire (蜘蛛纸牌),
 * specifically addressing 1-suit / 2-suit / 4-suit rules and winning tactics.
 */

function miniCard(rank, suit, red, extra = '') {
  return `<span class="spa-sp-tut-card ${red ? 'is-red' : 'is-black'}${extra ? ` ${extra}` : ''}"><b>${rank}</b><i>${suit}</i></span>`;
}

export const SPIDER_TUTORIAL_LESSONS = Object.freeze([
  {
    id: 'goal',
    tab: '1.收组目标',
    title: '同花色 K→A 连齐 13 张自动收走',
    desc: '桌面共有 10 列牌（共两副 104 张）。你的目标是拼出<strong>同一花色从 K 到 A 的完整降序长龙</strong>（K-Q-J-10-9-8-7-6-5-4-3-2-A），凑齐一整组会自动收进顶部卡槽，<strong>收满 8 组就获胜</strong>！',
    tip: '下方被盖住的是暗牌，把上面的明牌搬空就会自动翻开。',
    visual: `
      <div class="spa-sp-tut-diagram">
        <div class="spa-sp-tut-run">
          ${miniCard('K', '♠', false)}
          ${miniCard('Q', '♠', false)}
          ${miniCard('J', '♠', false)}
          <span class="spa-sp-tut-dots">···</span>
          ${miniCard('2', '♠', false)}
          ${miniCard('A', '♠', false)}
          <span class="spa-sp-tut-arrow">→ 自动收组</span>
        </div>
      </div>
    `,
  },
  {
    id: 'suits',
    tab: '2.二花四花',
    title: '落牌不限花色，连移必须同花！',
    desc: '很多玩家玩 2 花、4 花卡壳，记住这一条就秒懂：<br/>① <strong>放牌很宽松</strong>：只要点数正好小 1，<strong>不同花色也能叠</strong>（红 ♥7 能放黑 ♠8 上）；<br/>② <strong>整叠搬很严格</strong>：<strong>只有同一花色连着的牌才能一起搬走</strong>！混了花色就会把上面的牌卡住。',
    tip: '1 花全黑桃怎么叠都能一起搬；2 花有 ♠♥ 两色；4 花有 ♠♥♣♦ 四色，异花色只能当临时借放！',
    visual: `
      <div class="spa-sp-tut-diagram">
        <div class="spa-sp-tut-compare">
          <div class="spa-sp-tut-col">
            <span class="spa-sp-tut-badge is-ok">✓ 同花整叠搬</span>
            <div class="spa-sp-tut-stack">
              ${miniCard('9', '♠', false)}
              ${miniCard('8', '♠', false)}
              ${miniCard('7', '♠', false)}
            </div>
          </div>
          <div class="spa-sp-tut-col">
            <span class="spa-sp-tut-badge is-no">✗ 混花只能拆搬</span>
            <div class="spa-sp-tut-stack">
              ${miniCard('9', '♠', false, 'is-locked')}
              ${miniCard('8', '♥', true)}
              ${miniCard('7', '♥', true)}
            </div>
          </div>
        </div>
      </div>
    `,
  },
  {
    id: 'empty-deal',
    tab: '3.空列发牌',
    title: '空列是中转站，发牌前须填满',
    desc: '任意单张或同花顺子都能放进<strong>空列</strong>。在 2 花和 4 花里，<strong>尽快清出 1~2 个空列是通关的命脉</strong>——靠空列把混在一起的异花色拆开，再重新拼成纯同花长龙！右上「发牌」共 5 轮，每次给 10 列各发 1 张，但<strong>存在空列时不能发牌</strong>。',
    tip: '别急着把手里随便一张小牌塞进最后一个空列，留着空列整理牌面最划算！',
    visual: `
      <div class="spa-sp-tut-diagram">
        <div class="spa-sp-tut-steps">
          <span>① 混花 ♠9-♥8-♥7 被卡住</span>
          <span>② 把 ♥8-♥7 借放进「空列」暂存</span>
          <span>③ 释放出 ♠9 去接 ♠10，再把 ♥8-♥7 接回 ♥9！</span>
        </div>
      </div>
    `,
  },
  {
    id: 'tactics',
    tab: '4.通关口诀',
    title: '四句口诀 + 善用升级「提示」',
    desc: '① <strong>先翻暗牌，优先同花相连</strong>；② <strong>大牌往空列挪、小牌别占坑</strong>（把 K 放空列不会挡小牌）；③ <strong>牌面没理顺前别急着发牌</strong>，发完 10 张杂牌最容易堵死；④ 拿不准时点<strong>「提示」</strong>（支持连点切换备选好步），走错随时点「撤回」！',
    tip: '手机竖屏看不清长列时，点顶栏「横屏」可切大牌桌，上下滑动轻松看全列。',
    visual: `
      <div class="spa-sp-tut-diagram">
        <div class="spa-sp-tut-steps">
          <span>1. 同花优先 &gt; 翻暗牌 &gt; 腾空列</span>
          <span>2. 异花只做临时跳板，切忌乱堆</span>
          <span>3. 卡住连点「提示」看多步规划</span>
        </div>
      </div>
    `,
  },
]);
