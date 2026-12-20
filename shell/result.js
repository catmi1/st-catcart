// Shared cartridge result. Game renderers own their action names and supply
// trusted markup (including escaped player names) for detailed score sheets.
const shellQuery = new URL(import.meta.url).search;
const { iconSvg } = await import(new URL(`./icons.js${shellQuery}`, import.meta.url).href);

export function renderResult({
  outcome, title, summary, actions, role = 'banner', icon = 'trophy', details = '', collapsed = false,
}) {
  if (collapsed) {
    return '<button type="button" class="spa-btn spa-btn-primary" data-act="show-result">查看结算</button>';
  }
  const buttons = actions.map(([act, label, glyph], index) => {
    const svg = glyph ? iconSvg(glyph, { size: 15, strokeWidth: 2 }) : '';
    return `<button type="button" class="spa-btn${index === 0 ? ' spa-btn-primary' : ''}" data-act="${act}">${svg}<span>${label}</span></button>`;
  }).join('');
  return `
    <div class="spa-result" data-overlay="${outcome}" data-role="${role}" role="dialog" aria-modal="true" aria-label="${title}">
      <section class="spa-result-card${details ? ' is-detailed' : ''}">
        <div class="spa-result-icon" aria-hidden="true">${iconSvg(icon, { size: 30, strokeWidth: 1.9 })}</div>
        <div class="spa-result-title">${title}</div>
        <div class="spa-result-summary" data-role="round-summary">${summary}</div>
        ${details}
        <div class="spa-result-actions">${buttons}</div>
      </section>
    </div>
  `;
}
