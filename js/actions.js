/* Global action registry for event delegation (data-a / data-change / data-input). */
export const ACTIONS = {};
export const actions = obj => Object.assign(ACTIONS, obj);
export const nav = { go: h => { if (location.hash === h) window.dispatchEvent(new Event('hashchange')); else location.hash = h; } };
