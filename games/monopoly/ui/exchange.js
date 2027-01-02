const query = new URL(import.meta.url).search;
const { name } = await import(new URL(`../engine/base.js${query}`, import.meta.url).href);
const { inventory, partners } = await import(new URL(`../engine/exchange.js${query}`, import.meta.url).href);
const { incomingOffer } = await import(new URL(`../ai.js${query}`, import.meta.url).href);
const { key, fmt } = await import(new URL(`./hud.js${query}`, import.meta.url).href);

function picker(s, player, field) {
  const options = inventory(s, player).map(({ key, label, price, max, kind }) => {
    const detail = kind === 'stock' ? '每股 ' + fmt(price) + ' · 持有 ' + max + ' 股' : '参考价 ' + fmt(price);
    return `<option value="${key}" data-detail="${detail}">${label}</option>`;
  });
  return `<div class="mp-deal-item"><label><span><b>${name(player)}给出</b><em>现金 ${fmt(player.cash)}</em></span>
    <span class="mp-select-box"><select name="${field}"><option value="">不选资产（点击挑选）</option>${options.join('')}</select><svg class="mp-select-arrow" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m4 6 4 4 4-4"/></svg></span></label>
    <label><span>股数</span><input inputmode="numeric" name="${field}Qty" value="1"></label><small></small></div>`;
}

export function exchangePanel(s, ui, section, close) {
  const peers = partners(s);
  if (!peers.length) return section('交易公告栏', '<div class="mp-note">掷骰前可与能正常行动的对手交易。</div>', close);
  const bid = incomingOffer(s);
  const peer = peers.find((p) => p.id === ui.partner) || peers[0];
  const bulletin = bid
    ? `<div class="mp-bid">
        <div class="mp-bid-hd"><b>${name(s.players[bid.offer.partner])}出价 ${fmt(-bid.offer.cash)} 现金</b><span>求购你的「${bid.label}」</span></div>
        <div class="mp-actions">${key('acceptOffer', '接受报价', '', 'mp-gold')}${key('decline', '婉拒')}</div>
      </div>`
    : '';
  const tabs = `<div class="mp-seg">${peers
    .map((p) => key('partner', name(p), p.id, peer === p ? 'mp-gold' : ''))
    .join('')}</div>`;
  return section(
    '交易公告栏',
    bulletin +
      `<form class="mp-deal" data-node-key="deal-${peer.id}" data-peer="${peer.id}" autocomplete="off">
        ${picker(s, s.players[0], 'give')}
        ${picker(s, peer, 'take')}
        <div class="mp-deal-price"><span class="mp-select-box"><select name="payer" aria-label="付款方">
          <option value="me">你付现金</option><option value="peer">${name(peer)}付现金</option>
        </select><svg class="mp-select-arrow" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m4 6 4 4 4-4"/></svg></span><input name="cash" inputmode="numeric" aria-label="现金金额" placeholder="互换可填 0"></div>
        <output aria-live="polite">买卖时只选一方资产；互换时双方各选一项，可补差价。</output>
      </form>`,
    key('exchange', '提交报价', '', 'mp-primary') + close,
    '',
    tabs,
    'exchange-' + peer.id
  );
}

export function readExchange(form) {
  const data = new FormData(form);
  const integer = (raw) => (/^\d+$/.test(raw) ? Number(raw) : NaN);
  function selected(field) {
    const key = data.get(field);
    return key ? { key, qty: key.startsWith('stock:') ? integer(data.get(field + 'Qty')) : 1 } : null;
  }
  const amount = integer(data.get('cash').trim() || '0');
  return {
    type: 'exchange',
    partner: Number(form.dataset.peer),
    give: selected('give'),
    take: selected('take'),
    cash: data.get('payer') === 'me' ? amount : -amount,
  };
}

export function updateExchangeField(event) {
  const field = event.target;
  if (!field.matches('.mp-deal-item select')) return;
  const item = field.closest('.mp-deal-item');
  item.querySelector('small').textContent = field.selectedOptions[0]?.dataset.detail || '';
  item.querySelector('input').value = '1';
}
