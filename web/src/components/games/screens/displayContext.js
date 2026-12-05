import { inject, provide } from 'vue';

// What every display screen shares: connection status, whether the host has
// answered yet, and the screen's sound setting.
const KEY = Symbol('gameDisplay');
export const provideDisplay = (context) => provide(KEY, context);
export const useDisplay = () => inject(KEY);
