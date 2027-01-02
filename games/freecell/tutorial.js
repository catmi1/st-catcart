/**
 * Zero-base 4-lesson tutorial for FreeCell (空当接龙).
 * Pure HTML mini-card illustrations, dark/light theme consistent.
 */

function miniCard(rank, suit, red, extraClass = '') {
  return `<span class="spa-fc-tut-card ${red ? 'is-red' : 'is-black'}${extraClass ? ` ${extraClass}` : ''}"><b>${rank}</b><i>${suit}</i></span>`;
}

export const FREECELL_TUTORIAL_LESSONS = Object.freeze([
  {
    id: 'zones',
    tab: '1.认识分区',
    title: '左上暂存、右上收齐就赢',
    desc: '牌桌分三块：左上 <strong>4 个空当</strong>（每格临时停 1 张牌）、右上 <strong>4 个收牌区</strong>（同花色按 A→2→…→K 叠满就通关）、下方 <strong>8 列牌</strong>（全部明牌，没有运气成分）。',
    tip: '开局所有牌一目了然，99% 以上的牌局都有解！',
    visual: `
      <div class="spa-fc-tut-diagram">
        <div class="spa-fc-tut-row">
          <div class="spa-fc-tut-group">
            <span class="spa-fc-tut-glabel">4 个空当（中转站）</span>
            <div class="spa-fc-tut-slots">
              ${miniCard('K', '♣', false)}
              <span class="spa-fc-tut-slot">＋</span>
              <span class="spa-fc-tut-slot">＋</span>
              <span class="spa-fc-tut-slot">＋</span>
            </div>
          </div>
          <div class="spa-fc-tut-group">
            <span class="spa-fc-tut-glabel">4 个收牌区（A→K）</span>
            <div class="spa-fc-tut-slots">
              ${miniCard('A', '♠', false, 'is-goal')}
              ${miniCard('2', '♥', true, 'is-goal')}
              <span class="spa-fc-tut-slot">♣</span>
              <span class="spa-fc-tut-slot">♦</span>
            </div>
          </div>
        </div>
      </div>
    `,
  },
  {
    id: 'stack',
    tab: '2.红黑交替',
    title: '红黑相间、点数小 1 才能叠',
    desc: '牌列里必须 <strong>红黑交替</strong> 且点数正好 <strong>小 1</strong> 才能接上去（比如黑 ♠8 下面接红 ♥7，♥7 下面接黑 ♣6）。点「智能」模式时点一下牌会自动找最佳落位，点「点选」模式则自己选起点和落点。',
    tip: '同色牌（如 ♥7 和 ♦8）不能直接相叠；A 和 2 在安全时会自动飞进右上收牌区。',
    visual: `
      <div class="spa-fc-tut-diagram">
        <div class="spa-fc-tut-compare">
          <div class="spa-fc-tut-col">
            <span class="spa-fc-tut-badge is-ok">✓ 可以叠</span>
            <div class="spa-fc-tut-stack">
              ${miniCard('8', '♠', false)}
              ${miniCard('7', '♥', true)}
              ${miniCard('6', '♣', false)}
            </div>
          </div>
          <div class="spa-fc-tut-col">
            <span class="spa-fc-tut-badge is-no">✗ 同色不行</span>
            <div class="spa-fc-tut-stack">
              ${miniCard('8', '♦', true)}
              ${miniCard('7', '♥', true)}
            </div>
          </div>
        </div>
      </div>
    `,
  },
  {
    id: 'supermove',
    tab: '3.连移秘密',
    title: '空位越多，一次搬的顺子越长',
    desc: '按规则原本一次只能挪 1 张，但只要有空的「空当」和「空列」做中转，系统会自动帮你<strong>整叠搬走排好的红黑顺子</strong>。空当每多 1 个多搬 1 张，<strong>空列每多 1 个直接翻倍</strong>！',
    tip: '例如 2 个空当 + 1 个空列，一次就能搬 (1+2)×2 = 6 张；如果移进空列本身，那个空列不算中转。',
    visual: `
      <div class="spa-fc-tut-diagram">
        <div class="spa-fc-tut-formula">
          <span>2 空当 + 0 空列 → 最多搬 <strong>3 张</strong></span>
          <span>2 空当 + 1 空列 → 最多搬 <strong>6 张</strong></span>
          <span>4 空当 + 1 空列 → 最多搬 <strong>10 张</strong></span>
        </div>
      </div>
    `,
  },
  {
    id: 'tips',
    tab: '4.通关窍门',
    title: '保住空位 + 善用求解器「提示」',
    desc: '① 开局先找被压在底下的 <strong>A 和 2</strong> 把它们挖出来；② <strong>尽量保持空当和空列空闲</strong>，千万别一上来就填满 4 个空当；③ 遇到难关随时点<strong>「提示」</strong>，内置求解器会优先算出通关路线（复杂残局则给当前推荐走法），走死也会提醒你撤回！',
    tip: '等牌列全部排成顺畅降序时，顶部会出现「一键自动收牌」，点一下直接通关！',
    visual: `
      <div class="spa-fc-tut-diagram">
        <div class="spa-fc-tut-steps">
          <span>① 挖 A / 2 上收牌区</span>
          <span>② 留空当与空列做中转</span>
          <span>③ 卡关点「提示」看路线/推荐</span>
        </div>
      </div>
    `,
  },
]);
