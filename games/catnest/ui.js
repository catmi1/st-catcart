/**
 * 《猫窝物语》纯文字高质感响应式渲染模块 (Pure ES Module, Zero Images)
 * - 零 <img>、零剧情、零人物对白、纯静默经营
 * - 数字与真实钟表时间统一使用 .cn-num（tabular-nums）与 formatClockTime
 * - 严格复用 styles/catnest.css 的 .cn-* 类名体系与 --spa-* 主题令牌
 * - 所有动态文本严格经过 escapeHtml 转义
 */

const query = new URL(import.meta.url).search;
const { getPendingAlerts } = await import(new URL(`./engine.js${query}`, import.meta.url).href);
const { escapeHtml, clampPct, fmtNum, fmtDuration, createDefaultUiState, renderOnboardingGuide, renderHud, renderNav } = await import(new URL(`./ui/shared.js${query}`, import.meta.url).href);
const { renderFarmPage, renderRanchPage } = await import(new URL(`./ui/farm-ranch.js${query}`, import.meta.url).href);
const { renderProcessPage, renderRestaurantPage } = await import(new URL(`./ui/process-restaurant.js${query}`, import.meta.url).href);
const { renderPetsPage } = await import(new URL(`./ui/pets.js${query}`, import.meta.url).href);
const { renderWarehousePage, renderShopPage, renderShopCartBar } = await import(new URL(`./ui/warehouse-shop.js${query}`, import.meta.url).href);
const {
  renderChoresModal, renderBriefModal, renderCommissionsModal, renderCodexModal, renderMoreModal,
  renderCartModal, renderGuideModal, renderItemSourceModal, renderReadOnlyBanner,
} = await import(new URL(`./ui/modals.js${query}`, import.meta.url).href);

export function renderMarkup(state, uiStateInput = null, nowMsInput = null) {
  const uiState = uiStateInput || createDefaultUiState();
  const rawNowMs = Number.isFinite(nowMsInput) ? nowMsInput : (state.lastSettledAt || Date.now());
  const nowMs = state.pausedAtMs || rawNowMs;
  const alerts = getPendingAlerts(state, nowMs);

  let mainHtml = '';
  switch (uiState.tab) {
    case 'ranch': mainHtml = renderRanchPage(state, uiState, nowMs); break;
    case 'process': mainHtml = renderProcessPage(state, uiState, nowMs); break;
    case 'restaurant': mainHtml = renderRestaurantPage(state, uiState, nowMs); break;
    case 'pets': mainHtml = renderPetsPage(state, uiState, nowMs); break;
    case 'warehouse': mainHtml = renderWarehousePage(state, uiState); break;
    case 'shop': mainHtml = renderShopPage(state, uiState); break;
    case 'farm':
    default:
      mainHtml = renderFarmPage(state, uiState, nowMs);
      break;
  }

  let modalHtml = '';
  if (uiState.modal === 'chores') modalHtml = renderChoresModal(state, nowMs, uiState);
  else if (uiState.modal === 'brief') modalHtml = renderBriefModal(state, uiState, alerts, nowMs);
  else if (uiState.modal === 'commissions') modalHtml = renderCommissionsModal(state, nowMs);
  else if (uiState.modal === 'codex') modalHtml = renderCodexModal(state, uiState);
  else if (uiState.modal === 'more') modalHtml = renderMoreModal(state, uiState, nowMs);
  else if (uiState.modal === 'cart') modalHtml = renderCartModal(state, uiState);
  else if (uiState.modal === 'guide') modalHtml = renderGuideModal(state, uiState);
  else if (uiState.modal === 'item_source') modalHtml = renderItemSourceModal(state, uiState);

  const petSub = uiState.petSubtab || 'list';
  const expUnlocked = (state.level || 1) >= 3 || Object.values(state.expeditions?.maps || {}).some((m) => m?.unlocked);
  const furUnlocked = (state.level || 1) >= 2 || Object.values(state.furniture || {}).some((f) => f?.built);
  const petSubSplit = (petSub === 'expedition' && expUnlocked)
    || (petSub === 'furniture' && furUnlocked)
    || (petSub === 'list' && state.pets.length > 0)
    || ['academy', 'jobs'].includes(petSub);
  const hasSplit = uiState.tab !== 'shop'
    && (uiState.tab !== 'ranch' || (uiState.ranchSubtab === 'pond' && ((state.level || 1) >= 2 || state.ponds?.shallow?.unlocked)))
    && (uiState.tab !== 'pets' || petSubSplit);

  return `
    ${renderHud(state, uiState, alerts, nowMs)}
    <main data-node-key="main" class="cn-main${hasSplit ? ' has-split' : ''}">
      ${renderReadOnlyBanner(uiState)}
      ${renderOnboardingGuide(state, uiState, alerts)}
      ${mainHtml}
    </main>
    ${uiState.tab === 'shop' ? renderShopCartBar(state, uiState) : ''}
    ${renderNav(state, uiState, alerts, nowMs)}
    ${modalHtml}
  `;
}

export { escapeHtml, clampPct, fmtNum, fmtDuration, createDefaultUiState };
