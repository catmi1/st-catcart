const query = new URL(import.meta.url).search;
const { coreActions } = await import(new URL(`./core-modals.js${query}`, import.meta.url).href);
const { farmActions } = await import(new URL(`./farm-ranch.js${query}`, import.meta.url).href);
const { processActions } = await import(new URL(`./process-restaurant.js${query}`, import.meta.url).href);
const { petsActions } = await import(new URL(`./pets-expedition.js${query}`, import.meta.url).href);
const { warehouseActions } = await import(new URL(`./warehouse-shop.js${query}`, import.meta.url).href);

const actions = new Map(Object.entries({
  ...coreActions,
  ...farmActions,
  ...processActions,
  ...petsActions,
  ...warehouseActions,
}));

export function getAction(name) {
  return actions.get(name);
}
