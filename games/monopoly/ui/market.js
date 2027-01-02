const query = new URL(import.meta.url).search;
const { stocks, sectors } = await import(new URL(`../data/catalog.js${query}`, import.meta.url).href);
const { firm, held, leads, privileges, companiesAt, availableShares, cardAllowed } = await import(new URL(`../engine/market.js${query}`, import.meta.url).href);
const { name, owned } = await import(new URL(`../engine/base.js${query}`, import.meta.url).href);
const { equity, chairman, closedMarket, tradeLimit, expansionPrice, calendar } = await import(
  new URL(`../engine/economy.js${query}`, import.meta.url).href
);
const { key, fmt } = await import(new URL(`./hud.js${query}`, import.meta.url).href);

const tone = (n) => (n > 0 ? 'mp-red' : n < 0 ? 'mp-green' : '');
const signed = (n) => (n > 0 ? '+' : '') + fmt(n);
const average = (p, i) => (p.shares[i] ? Math.round(p.basis[i] / p.shares[i]) : null);

// Keep the actual extrema as tick labels, even when the cost line extends the scale.
function chart({ history, change }, basis = null, mini = false) {
  const high = Math.max(...history),
    low = Math.min(...history);
  const top = Math.max(high, basis ?? high),
    bottom = Math.min(low, basis ?? low);
  const left = mini ? 2 : 44,
    right = mini ? 50 : 280,
    pad = mini ? 3 : 11,
    height = mini ? 22 : 88;
  const y = (price) =>
    top === bottom ? height / 2 : pad + Math.round(((top - price) * (height - pad * 2)) / (top - bottom));
  const points = history.map((price, i) => [
    history.length === 1 ? right : left + Math.round((i * (right - left)) / (history.length - 1)),
    y(price),
  ]);
  const line = `M${points.join('L')}`;
  const stroke = `<path d="${line}" fill="none" stroke="currentColor" stroke-width="${mini ? 2 : 2.5}" stroke-linejoin="round" stroke-linecap="round"/><circle cx="${right}" cy="${points.at(-1)[1]}" r="${mini ? 2 : 3.5}" fill="currentColor"/>`;
  if (mini)
    return `<svg class="${tone(change)}" viewBox="0 0 52 22" width="52" height="22" aria-hidden="true">${stroke}</svg>`;
  const ticks = [...new Set([low, high])]
    .map((price, i) => {
      const offset = low !== high && y(low) - y(high) < 14 ? (i ? -6 : 6) : 0;
      return `<text x="36" y="${y(price) + 4 + offset}" text-anchor="end" fill="var(--spa-muted)">${price}</text>`;
    })
    .join('');
  return `<svg class="mp-chart ${tone(change)}" viewBox="0 0 288 88" role="img" aria-label="最近 ${history.length} 日，最高 ${high}，最低 ${low}">
  <defs><linearGradient id="mp-price-wash" x2="0" y2="1"><stop stop-color="currentColor" stop-opacity=".32"/><stop offset="1" stop-color="currentColor" stop-opacity=".02"/></linearGradient></defs>
  <path d="M44 11H280M44 44H280M44 77H280M44 11V77M103 11V77M162 11V77M221 11V77M280 11V77" fill="none" stroke="var(--spa-divider)" stroke-dasharray="3 3"/>
  ${ticks}
  ${history.length > 1 ? `<path d="${line}V86H${left}Z" fill="url(#mp-price-wash)"/>` : ''}
  ${basis === null ? '' : `<path class="mp-basis" d="M${left} ${y(basis)}H${right}" stroke="var(--spa-gold)" stroke-dasharray="5 4" stroke-width="1.5"/>`}
  ${stroke}</svg>`;
}
function outlook({ trend, byCard }) {
  return byCard ? (trend > 0 ? '红卡' : '黑卡') : trend > 0 ? '看涨' : '看跌';
}
function wind(market, selected) {
  const count = (sign) => market.filter((m) => Math.sign(m.change) === sign).length;
  const active = market.filter((m) => m.trend);
  const focus = market[selected].trend ? market[selected] : active[0];
  const tag = focus
    ? `<b class="${tone(focus.trend)}">${stocks[market.indexOf(focus)]} · ${outlook(focus)} ${Math.abs(focus.trend)} 天${active.length > 1 ? ' 等' + active.length + '只' : ''}</b>`
    : `<b class="mp-red">${count(1)} 涨</b><b>${count(0)} 平</b><b class="mp-green">${count(-1)} 跌</b>`;
  return `<div class="mp-wind"><strong>市场风向</strong>${tag}</div>`;
}
export function market(s, ui, section, enabled) {
  const me = s.players[0],
    value = equity(s, me),
    profit = value - me.basis.reduce((a, b) => a + b, 0);
  const { qty, quote } = ui,
    selected = s.market[quote],
    basis = average(me, quote);
  const stats = `<div class="mp-ledger"><div>可用存款<b>${fmt(me.bank)}</b></div><div>持股市值<b>${fmt(value)}</b></div><div>持仓盈亏<b class="${tone(profit)}">${signed(profit)}</b></div></div>`;
  const detail = `<div class="mp-ticker"><div><strong>${stocks[quote]}</strong><span>近 ${selected.history.length} 日走势</span>${basis === null ? '' : `<b>持仓均价 ${basis}</b>`}</div>${chart(selected, basis)}</div>`;
  const info = companyInfo(s, quote);
  const expansion = enabled && quote === firm.construction && leads(s, me, quote) ?
    owned(s, me).map((t) => {
      const price = expansionPrice(s,me,t.id);
      return price ? key('expand', t.landmark + ' · 半价加盖 ' + fmt(price), t.id, '', me.cash < price) : '';
    }).join('') : '';
  const list = s.market
    .map((m, i) => {
      const n = me.shares[i],
        leader = chairman(s, i);
      const buy = tradeLimit(m, true),
        sell = tradeLimit(m, false);
      const locked = !enabled || closedMarket(s) || qty < 0;
      const info = `<span><strong>${stocks[i]}</strong><em>${leader ? '董事长 · ' + name(leader) : sectors[i]}</em><small>${n ? n + '股 · 均价 ' + average(me, i) : '未持有'}${m.trend ? ` <b class="${tone(m.trend)}">${outlook(m)}${Math.abs(m.trend)}</b>` : ''}</small></span>
      ${chart(m, null, true)}<span class="mp-last ${tone(m.change)}">${m.price}<small>${signed(m.change)}%</small></span>`;
      return `<div class="mp-quote ${quote === i ? 'mp-selected' : ''}">
      ${key('quote', info, i)}
      ${key('trade', buy || '买', i + ',0', 'mp-primary', locked || !!buy || availableShares(s, me, i) < (qty || 1))}
      ${key('trade', sell || '卖', i + ',1', '', locked || !!sell || n < (qty || 1))}</div>`;
    })
    .join('');
  const shortcuts =
    !s.turn && !me.sleepwalk && s.phase === 'ready'
      ? ['红卡', '黑卡']
          .map((c) => key('marketCard', c, c, c === '红卡' ? 'mp-primary' : '', !me.hand.includes(c) || !cardAllowed(s, selected)))
          .join('')
      : '';
  const orders = [10, 50, 0]
    .map((n) => key('qty', n ? n + ' 股' : '最大', n, n === qty ? 'mp-gold' : ''))
    .join('');
  return section(
    closedMarket(s)
      ? s.day % 7 ? '证券行情 · 今日临时休市' : '证券行情 · 今日周日休市'
      : me.bank < selected.price * (qty || 1)
        ? '证券行情 · 存款不足，先去银行存钱'
        : '证券行情 · ' + calendar(s.day).month + '月' + calendar(s.day).date + '日',
    stats + wind(s.market, quote) + detail + info + (expansion ? `<div class="mp-actions">${expansion}</div>` : '') + `<div class="mp-quotes">${list}</div>`,
    (enabled
      ? `<div class="mp-orders">${orders}${shortcuts}</div><div class="mp-market-foot"><label class="mp-transfer mp-shares"><span>股数</span><input type="text" inputmode="numeric" autocomplete="off" data-field-key="order" value="${qty > 0 ? qty : ''}" placeholder="${qty === 0 ? '最大' : '正整数'}"></label>${key('close', '返回棋盘')}</div>`
      : '<span>轮到你时可交易</span>' + key('close', '返回棋盘')),
    'mp-market', '', 'market'
  );
}

function companyInfo(s, i, cash = false) {
  const m = s.market[i], me = s.players[0], leader = chairman(s, i);
  const limit = closedMarket(s) ? '休市' : tradeLimit(m, true);
  const news = [
    m.halted ? '停牌中' : m.newsDay ? '新闻定价' : '',
    s.closeNext && '将休市',
    m.haltNext && '将停牌',
    m.news && (m.news > 0 ? '将涨停' : '将跌停'),
  ]
    .filter(Boolean)
    .join(' · ');
  return `<div class="mp-company">
    <div class="mp-co-hd"><b>${stocks[i]} · ${sectors[i]}</b><span>董事长 · ${leader ? name(leader) : '空缺'}</span></div>
    <div class="mp-co-grid">
      <div><small>本期盈亏</small><b class="${tone(m.profit)}">${signed(m.profit)}</b></div>
      <div><small>已持股 / 流通上限</small><b>${fmt(held(s, i))} / ${fmt(m.float)}</b></div>
      <div><small>本回合限额</small><b>${m.bought} / ${m.quota}</b></div>
      <div><small>当前状态</small><b>${limit || '可买 ' + fmt(availableShares(s, me, i, cash))}</b></div>
    </div>
    ${news ? `<div class="mp-co-news">${news}</div>` : ''}
    <small>${privileges[i] ? '董事长特权 · ' + privileges[i] : '普通市场股 · 每月 15 日结算盈亏'}</small>
  </div>`;
}
export function subscription(s, section, standalone) {
  const me = s.players[0];
  const body = companiesAt(s)
    .map((i) => {
      const max = availableShares(s, me, i, true);
      const fee = leads(s, me, firm.insurance) ? 0 : 500;
      return (
        `<div class="mp-sub-card">` +
        companyInfo(s, i, true) +
        `<div class="mp-transfer mp-subscribe">
      <input type="text" inputmode="numeric" autocomplete="off" aria-label="${stocks[i]}认购股数" data-field-key="subscribe-${i}" placeholder="1 至 1000 股">
      ${key('subscribe', '每股 ' + s.market[i].price + ' · 认购', i, 'mp-primary', !max)}
      </div><div class="mp-form-tip">持有 ${me.shares[i]} 股 · 可用现金 ${fmt(me.cash)}</div>` +
        (i === firm.insurance
          ? key(
              'insure',
              me.insured ? '已投保 · 下次住院赔 2,000' : '住院险 · 花 ' + fee + ' 赔 2,000',
              '',
              me.insured ? '' : 'mp-gold mp-banner-btn',
              me.insured || me.cash < fee
            )
          : '') +
        `</div>`
      );
    })
    .join('');
  return section('企业服务 · 现金认购', body, key(standalone ? 'done' : 'close', standalone ? '离开' : '返回'), 'mp-enterprise');
}
