const query = new URL(import.meta.url).search;
const {
  CROPS, ANIMALS, POND_POOLS, AQUATICS, PROCESSED_GOODS, FURNITURE, getMasteryTier, SHARDS,
  RECIPES, EXPEDITION_MAPS, PET_COATS, CHORES, ITEMS,
} = await import(new URL(`../data.js${query}`, import.meta.url).href);
const { formatClockTime, getAvailableInventory, isEmergencySeedEligible } = await import(new URL(`../engine.js${query}`, import.meta.url).href);
const { escapeHtml, fmtNum, fmtDuration } = await import(new URL(`./shared.js${query}`, import.meta.url).href);

/* ==========================================================================
 * 4 Modals: 简报 | 三类委托 | 图鉴 | 更多
 * ========================================================================== */
export function renderBriefModal(state, uiState, alerts) {
  const b = state.pendingBrief && typeof state.pendingBrief === 'object' ? state.pendingBrief : null;
  const bHazards = Array.isArray(b?.hazards) ? b.hazards : [];
  const hazards = [...bHazards, ...alerts.map((a) => a.message)];
  const completed = Array.isArray(b?.completedItems) ? b.completedItems : [];
  const showAll = Boolean(uiState.briefExpanded);
  const goldDelta = Number(b?.goldDelta) || 0;

  return `
    <div data-node-key="brief" class="cn-modal-backdrop" data-act="close-modal-backdrop">
      <div class="cn-modal" role="dialog" aria-label="庄园结算简报">
        <div class="cn-modal-head">
          <span class="cn-modal-title">《庄园结算简报》</span>
          <button type="button" class="cn-modal-close" data-act="close-modal">关闭</button>
        </div>
        <div class="cn-modal-body">
          ${b ? `
            <div class="cn-stats cn-stats-4">
              <div class="cn-stat"><span class="cn-stat-label">离开时长</span><span class="cn-stat-val cn-num">${escapeHtml(fmtDuration(Number(b.durationMs) || 0))}</span></div>
              <div class="cn-stat"><span class="cn-stat-label">金币净收支</span><span class="cn-stat-val ${goldDelta >= 0 ? 'is-ok' : 'is-danger'} cn-num">${goldDelta >= 0 ? '+' : ''}${fmtNum(goldDelta)}</span></div>
              <div class="cn-stat"><span class="cn-stat-label">餐厅售出/营收</span><span class="cn-stat-val cn-num">${fmtNum(b.restaurantSold)}份 / ${fmtNum(b.restaurantRevenue)}金</span></div>
              <div class="cn-stat"><span class="cn-stat-label">打工 / 自动补买</span><span class="cn-stat-val cn-num">+${fmtNum(b.jobWages)} / -${fmtNum(b.autoBuySpent)}</span></div>
            </div>
          ` : '<div class="cn-muted">当前无长时段离线结算记录，可点击下方按钮一键安全收产与照料。</div>'}

          ${hazards.length > 0 ? `
            <div class="cn-card cn-card-muted">
              <div class="cn-card-head"><span class="cn-card-title">优先处理危险项 (${hazards.length})</span></div>
              <div class="cn-list">
                ${hazards.slice(0, showAll ? 20 : 4).map((h) => `<div class="cn-tag cn-tag-danger">${escapeHtml(h)}</div>`).join('')}
              </div>
            </div>
          ` : ''}

          ${completed.length > 0 ? `
            <div class="cn-card cn-card-muted">
              <div class="cn-card-head"><span class="cn-card-title">已完成事项 (${completed.length})</span></div>
              <div class="cn-list">
                ${completed.slice(0, showAll ? 30 : 5).map((c) => `<div class="cn-muted">· ${escapeHtml(c)}</div>`).join('')}
              </div>
            </div>
          ` : ''}
        </div>
        <div class="cn-modal-foot">
          <button type="button" class="cn-btn cn-btn-sm cn-btn-primary" data-act="apply-safe-brief">一键处理安全事项</button>
          <button type="button" class="cn-btn cn-btn-sm cn-btn-warn" data-act="view-brief-hazards"${alerts.length === 0 ? ' disabled' : ''}>查看危险事项</button>
          <button type="button" class="cn-btn cn-btn-sm" data-act="toggle-brief-full">${showAll ? '收起记录' : '展开完整记录'}</button>
          <button type="button" class="cn-btn cn-btn-sm cn-btn-ghost" data-act="dismiss-brief">关闭</button>
        </div>
      </div>
    </div>
  `;
}

export function renderCommissionsModal(state, nowMs) {
  const com = state.commissions || { rerollsLeft: 0, basic: [], pro: [], weave: [] };
  const groups = [
    { title: '基础委托', items: com.basic || [], rerollable: true },
    { title: '专业委托', items: com.pro || [], rerollable: false },
    { title: '每日织造委托', items: com.weave || [], rerollable: false },
  ];

  const renderItem = (c, rerollable) => {
    if (!c || typeof c !== 'object') return '';
    const needQty = Number(c.qty) || 0;
    let reqText = '';
    let canDeliver = true;
    if (c.kind === 'weave') {
      const reqs = Array.isArray(c.reqs) ? c.reqs.filter((r) => r && typeof r === 'object') : [];
      canDeliver = reqs.length > 0 && reqs.every((r) => getAvailableInventory(state, r.id) >= (Number(r.qty) || 0));
      reqText = reqs.map((r) => `${ITEMS[r.id]?.name || r.id} (当前 ${getAvailableInventory(state, r.id)} / 需 ${Number(r.qty) || 0})`).join(' + ');
    } else if (c.itemType === 'dish') {
      const prepStock = (state.restaurant?.prepCabinet?.items || []).filter((i) => i && i.recipeId === c.itemId).reduce((s, i) => s + (Number(i.count) || 0), 0);
      const showStock = (state.restaurant?.showcase?.slots || []).filter((i) => i && i.recipeId === c.itemId).reduce((s, i) => s + (Number(i.count) || 0), 0);
      const dishStock = prepStock + showStock;
      canDeliver = dishStock >= needQty;
      reqText = `${RECIPES[c.itemId]?.name || c.itemId} (当前 ${dishStock} / 需 ${needQty})`;
    } else {
      const avail = getAvailableInventory(state, c.itemId);
      canDeliver = avail >= needQty;
      reqText = `${ITEMS[c.itemId]?.name || c.itemId} (当前 ${avail} / 需 ${needQty})`;
    }

    return `
      <div data-node-key="commission:${escapeHtml(c.id)}" class="cn-row${c.completed ? ' is-ready' : ''}">
        <div class="cn-row-head">
          <span class="cn-row-title">${escapeHtml(reqText)}</span>
          <span class="cn-row-right cn-num">${c.completed ? '已交付' : `+${fmtNum(c.rewardGold)}金 +${fmtNum(c.rewardXp)}经验`}</span>
        </div>
        <div class="cn-row-meta cn-num">截止 ${escapeHtml(formatClockTime(Number(c.deadlineMs) || 0, nowMs))}</div>
        ${!c.completed ? `
          <div class="cn-actions-wrap">
            <button type="button" class="cn-btn cn-btn-sm cn-btn-primary" data-act="deliver-commission" data-id="${escapeHtml(c.id)}"${canDeliver ? '' : ' disabled'}>交付</button>
            ${rerollable ? `<button type="button" class="cn-btn cn-btn-sm cn-btn-ghost" data-act="reroll-commission" data-id="${escapeHtml(c.id)}"${(Number(com.rerollsLeft) || 0) <= 0 ? ' disabled' : ''}>免费换单</button>` : ''}
          </div>
        ` : ''}
      </div>
    `;
  };

  return `
    <div data-node-key="commissions" class="cn-modal-backdrop" data-act="close-modal-backdrop">
      <div class="cn-modal" role="dialog" aria-label="庄园委托">
        <div class="cn-modal-head">
          <span class="cn-modal-title">今日委托 · 免费换单余 <span class="cn-num">${Number(com.rerollsLeft) || 0}</span></span>
          <button type="button" class="cn-modal-close" data-act="close-modal">关闭</button>
        </div>
        <div class="cn-modal-body">
          ${groups.map((g) => `
            <div class="cn-card cn-card-muted">
              <div class="cn-card-head"><span class="cn-card-title">${g.title}</span></div>
              ${g.items.length === 0 ? '<div class="cn-muted">当前等级暂未开放</div>' : `<div class="cn-list">${g.items.map((c) => renderItem(c, g.rerollable)).join('')}</div>`}
            </div>
          `).join('')}
        </div>
        <div class="cn-modal-foot is-single">
          <button type="button" class="cn-btn cn-btn-sm" data-act="close-modal">关闭</button>
        </div>
      </div>
    </div>
  `;
}

export function renderCodexModal(state, uiState) {
  const cTab = uiState.codexTab || 'crops';
  const tabs = [
    ['crops', '作物32'],
    ['animals', '动物12'],
    ['aquatics', '水产15'],
    ['processed', '加工24'],
    ['recipes', '菜谱44'],
    ['expeditions', '探险7'],
    ['pets', '花色'],
    ['furniture', '家具24'],
  ];

  let body = '';
  if (cTab === 'crops') {
    body = Object.values(CROPS).map((c) => {
      const unlocked = !c.rare || state.expeditions.permanentDiscoveries.crops.includes(c.id);
      return `<div data-node-key="codex-crop:${escapeHtml(c.id)}" class="cn-kv"><span class="cn-kv-k">${escapeHtml(c.name)} (Lv.${c.unlockLevel} · ${c.baseHours}h)</span><span class="cn-kv-v">${unlocked ? (c.rare ? '已发现' : '基础') : '待探险'}</span></div>`;
    }).join('');
  } else if (cTab === 'animals') {
    body = Object.values(ANIMALS).map((a) => {
      const owned = state.unlockedSpecies.includes(a.id);
      return `<div data-node-key="codex-animal:${escapeHtml(a.id)}" class="cn-kv"><span class="cn-kv-k">${escapeHtml(a.name)} (Lv.${a.unlockLevel})</span><span class="cn-kv-v">${owned ? '已养过' : '未购入'}</span></div>`;
    }).join('');
  } else if (cTab === 'aquatics') {
    const kings = state.expeditions.permanentDiscoveries.fishKings || [];
    body = Object.values(AQUATICS).map((a) => {
      const unlocked = !a.rare || state.expeditions.permanentDiscoveries.fish.includes(a.id);
      return `<div data-node-key="codex-fish:${escapeHtml(a.id)}" class="cn-kv"><span class="cn-kv-k">${escapeHtml(a.name)} (${escapeHtml(POND_POOLS[a.pool].name)} · ${a.hours}h)</span><span class="cn-kv-v">${unlocked ? '已解锁' : '待探险'}</span></div>`;
    }).join('') + `<div class="cn-card-title">鱼王记录 (${kings.length})</div>` + kings.map((k) => `<div class="cn-muted">${escapeHtml(k.title)} · ${Number(k.weightKg) || 0}kg</div>`).join('');
  } else if (cTab === 'processed') {
    body = Object.values(PROCESSED_GOODS).map((g) => `<div data-node-key="codex-good:${escapeHtml(g.id)}" class="cn-kv"><span class="cn-kv-k">${escapeHtml(g.name)} (${g.hours}h)</span><span class="cn-kv-v cn-num">售价 ${g.sellPrice}金</span></div>`).join('');
  } else if (cTab === 'recipes') {
    body = Object.values(RECIPES).map((r) => {
      const m = state.restaurant.recipeMastery?.[r.id] || { xp: 0, nameplateBought: false };
      const tier = getMasteryTier(m.xp);
      return `<div data-node-key="codex-recipe:${escapeHtml(r.id)}" class="cn-kv"><span class="cn-kv-k">${escapeHtml(r.name)} (${r.hours}h)</span><span class="cn-kv-v cn-num">${tier.stars}星${m.nameplateBought ? ' · 铭牌√' : ''}</span></div>`;
    }).join('');
  } else if (cTab === 'expeditions') {
    const shards = state.expeditions.permanentDiscoveries.shards || [];
    body = Object.values(EXPEDITION_MAPS).map((m) => {
      const ms = state.expeditions.maps[m.id];
      return `<div data-node-key="codex-map:${escapeHtml(m.id)}" class="cn-kv"><span class="cn-kv-k">${escapeHtml(m.name)}</span><span class="cn-kv-v cn-num">探索 ${ms?.exploration || 0}%${ms?.memorialBought ? ' · 纪念√' : ''}</span></div>`;
    }).join('') + `<div class="cn-card-title">宴席残页 (${shards.length}/9)</div>` + Object.values(SHARDS).map((s) => `<div class="cn-kv"><span class="cn-kv-k">${escapeHtml(s.name)}</span><span class="cn-kv-v">${shards.includes(s.id) ? '已集得' : '未获得'}</span></div>`).join('');
  } else if (cTab === 'pets') {
    const coats = state.expeditions.permanentDiscoveries.coats || [];
    const memorials = (state.pets || []).filter((p) => p.memorialBought);
    body = Object.values(PET_COATS).map((c) => `<div data-node-key="codex-coat:${escapeHtml(c.id)}" class="cn-kv"><span class="cn-kv-k">${escapeHtml(c.name)} ${c.rare ? '[限定]' : ''}</span><span class="cn-kv-v">${coats.includes(c.id) ? '已收录' : '未获得'}</span></div>`).join('')
      + `<div class="cn-card-title">咪芽纪念物 (${memorials.length})</div>` + memorials.map((p) => `<div class="cn-muted">${escapeHtml(p.name)} 专属纪念物</div>`).join('');
  } else {
    body = Object.values(FURNITURE).map((f) => {
      const fs = state.furniture?.[f.id];
      return `<div data-node-key="codex-furniture:${escapeHtml(f.id)}" class="cn-kv"><span class="cn-kv-k">${escapeHtml(f.name)} (${f.tier}档)</span><span class="cn-kv-v">${fs?.refined ? '精装√' : (fs?.built ? '初建√' : '未建')}</span></div>`;
    }).join('');
  }

  return `
    <div data-node-key="codex" class="cn-modal-backdrop" data-act="close-modal-backdrop">
      <div class="cn-modal" role="dialog" aria-label="庄园图鉴">
        <div class="cn-modal-head">
          <span class="cn-modal-title">庄园图鉴</span>
          <button type="button" class="cn-modal-close" data-act="close-modal">关闭</button>
        </div>
        <div class="cn-modal-body">
          <div class="cn-chips">
            ${tabs.map(([k, lbl]) => `<button type="button" class="cn-chip${cTab === k ? ' is-active' : ''}" data-act="set-codex-tab" data-tab="${k}">${lbl}</button>`).join('')}
          </div>
          <div class="cn-kv-list">${body}</div>
        </div>
        <div class="cn-modal-foot is-single">
          <button type="button" class="cn-btn cn-btn-sm" data-act="close-modal">关闭</button>
        </div>
      </div>
    </div>
  `;
}

export function renderMoreModal(state, uiState, nowMs) {
  const choreReady = nowMs >= (state.chores?.nextRefreshAt || 0);
  const emergencyOk = isEmergencySeedEligible(state);

  return `
    <div data-node-key="more" class="cn-modal-backdrop" data-act="close-modal-backdrop">
      <div class="cn-modal" role="dialog" aria-label="更多功能与规则">
        <div class="cn-modal-head">
          <span class="cn-modal-title">更多 · 杂活与规则速查</span>
          <button type="button" class="cn-modal-close" data-act="close-modal">关闭</button>
        </div>
        <div class="cn-modal-body">
          <div class="cn-card cn-card-muted">
            <div class="cn-card-head"><span class="cn-card-title">界面显示</span></div>
            <button type="button" class="cn-btn cn-btn-sm" data-act="toggle-landscape">
              ${uiState.landscape ? '切换为竖屏单栏模式' : '切换为横屏双栏模式'}
            </button>
          </div>

          <div class="cn-card cn-card-muted">
            <div class="cn-card-head">
              <span class="cn-card-title">零成本杂活 (三选一 · 2h刷新)</span>
              <span class="cn-card-sub cn-num">${choreReady ? '当前可做' : `刷新 ${escapeHtml(formatClockTime(state.chores.nextRefreshAt, nowMs))}`}</span>
            </div>
            <div class="cn-list">
              ${Object.values(CHORES).map((ch) => `
                <div class="cn-kv">
                  <span class="cn-kv-k">${escapeHtml(ch.name)}：${escapeHtml(ch.desc)}</span>
                  <button type="button" class="cn-btn cn-btn-sm cn-btn-primary" data-act="do-chore" data-id="${ch.id}"${choreReady ? '' : ' disabled'}>执行</button>
                </div>
              `).join('')}
            </div>
            <button type="button" class="cn-btn cn-btn-sm cn-btn-warn" data-act="claim-emergency-seeds"${emergencyOk ? '' : ' disabled'}>
              ${emergencyOk ? '领取破产应急白菜种包 (×3)' : '应急白菜种包（仅山穷水尽时可用）'}
            </button>
          </div>

          <div class="cn-card cn-card-muted">
            <div class="cn-card-head"><span class="cn-card-title">核心机制速查</span></div>
            <div class="cn-muted">
              1. 菜园：缺水停长但不直接枯死；成熟后经同批时长未收才枯萎。<br>
              2. 牧场：未喂食停产，断粮超 24h 才会离开；可设自动补买与每日预算上限。<br>
              3. 鱼塘：水质恶化停长，超 48h 或成熟超同批时长报废。<br>
              4. 餐厅：完全静默自动售卖；出锅后经同烹制时长未端会糊锅。<br>
              5. 探险：第 3 次必保底当前地图珍稀种苗，100% 探索度必保底隐藏花色蛋。
            </div>
          </div>

          <div class="cn-card cn-card-muted">
            <div class="cn-card-head"><span class="cn-card-title">庄园存档管理</span></div>
            ${uiState.restartArmed ? `
              <div class="cn-actions">
                <button type="button" class="cn-btn cn-btn-sm cn-btn-warn" data-act="confirm-restart">确认重开（清空存档）</button>
                <button type="button" class="cn-btn cn-btn-sm cn-btn-ghost" data-act="cancel-restart">取消</button>
              </div>
            ` : `
              <button type="button" class="cn-btn cn-btn-sm cn-btn-ghost" data-act="arm-restart">重开庄园</button>
            `}
          </div>
        </div>
        <div class="cn-modal-foot is-single">
          <button type="button" class="cn-btn cn-btn-sm" data-act="close-modal">关闭</button>
        </div>
      </div>
    </div>
  `;
}

export function renderReadOnlyBanner(uiState) {
  const ro = uiState.readOnlyAlert;
  if (!ro) return '';
  const reasonLabel = ro.reason === 'storage_read_error'
    ? '读取存档时发生异常'
    : (ro.reason === 'unsupported_version' ? '存档版本不被当前程序支持' : '检测到存档结构损坏');
  return `
    <div data-node-key="readonly" class="cn-card cn-row is-danger" role="alert" data-readonly-protect="1">
      <div class="cn-row-head">
        <span class="cn-row-title">只读保护模式：${escapeHtml(reasonLabel)}</span>
        <span class="cn-tag cn-tag-danger">未覆盖原存档</span>
      </div>
      <div class="cn-muted">${escapeHtml(ro.detail || '为防止丢失原有进度，系统已冻结所有写入与覆盖。可先重试读取或导出原档，确认后再清空重开。')}</div>
      ${ro.exportHint ? `<div class="cn-row-meta">${escapeHtml(ro.exportHint)}</div>` : ''}
      <div class="cn-actions-wrap">
        <button type="button" class="cn-btn cn-btn-sm cn-btn-primary" data-act="retry-load-save">重试读取</button>
        <button type="button" class="cn-btn cn-btn-sm" data-act="export-corrupt-hint">导出原档提示</button>
        ${uiState.readOnlyResetArmed ? `
          <button type="button" class="cn-btn cn-btn-sm cn-btn-warn" data-act="confirm-readonly-reset">确认清空重开</button>
          <button type="button" class="cn-btn cn-btn-sm cn-btn-ghost" data-act="cancel-readonly-reset">取消</button>
        ` : `
          <button type="button" class="cn-btn cn-btn-sm cn-btn-ghost" data-act="arm-readonly-reset">确认清空重开</button>
        `}
      </div>
    </div>
  `;
}
