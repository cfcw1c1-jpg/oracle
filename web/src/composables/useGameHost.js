import { computed, inject, onBeforeUnmount, provide, ref } from 'vue';
import { displayUrl, loadTokens, openGameChannel, playUrl, renewTokens } from '@/lib/gameLive';

const KEY = Symbol('gameHost');

// The Games page's live connection, opened once by the page (Games.vue) and
// shared with whichever game is open, so screens and phones stay connected
// while the host switches games.
//
// A game calls host.use(() => state) while it is open: that state (with
// { game: '<key>' }) goes to screens and phones whenever host.publish() is
// called and whenever one of them asks. host.on(type, fn) hears messages from
// phones (and screens); host.reply(to, payload) answers one phone.
export function provideGameHost() {
  const tokens = ref(loadTokens());
  const status = ref('connecting');
  const screens = ref(0);
  const players = ref(0);
  const listeners = new Map();
  let provider = null;
  let screenChannel = null;
  let playChannel = null;
  let timer = 0;

  const links = computed(() => ({ display: displayUrl(tokens.value.display), play: playUrl(tokens.value.play) }));

  function stateNow() {
    const state = provider ? provider() : { game: null };
    return { ...state, playUrl: links.value.play };
  }
  function publishNow() {
    clearTimeout(timer);
    const message = { type: 'state', state: stateNow() };
    screenChannel?.send(message);
    playChannel?.send(message);
  }
  function publish() {
    clearTimeout(timer);
    timer = setTimeout(publishNow, 100);
  }

  function handle(message) {
    if (message.type === 'hello') publish();
    listeners.get(message.type)?.forEach((fn) => fn(message));
  }

  function connect() {
    screenChannel?.close();
    playChannel?.close();
    status.value = 'connecting';
    screenChannel = openGameChannel('screen', tokens.value.display, 'host', {
      onMessage: handle,
      onStatus: (next) => { status.value = next; if (next === 'live') publish(); },
      onPresence: (found) => { screens.value = found.screens; },
    });
    playChannel = openGameChannel('play', tokens.value.play, 'host', {
      onMessage: handle,
      onStatus: (next) => { if (next === 'live') publish(); },
      onPresence: (found) => { players.value = found.players; },
    });
  }

  const host = {
    status,
    screens,
    players,
    links,
    use(stateProvider) {
      provider = stateProvider;
      publish();
      return () => {
        if (provider === stateProvider) provider = null;
        publish();
      };
    },
    publish,
    publishNow,
    // Only to screens (spins, drags: things phones need not see).
    toScreens: (payload) => screenChannel?.send(payload),
    toPlayers: (payload) => playChannel?.send(payload),
    reply: (to, payload) => playChannel?.send({ ...payload, to }),
    on(type, fn) {
      if (!listeners.has(type)) listeners.set(type, new Set());
      listeners.get(type).add(fn);
      return () => listeners.get(type)?.delete(fn);
    },
    renew() {
      tokens.value = renewTokens();
      connect();
    },
  };

  connect();
  onBeforeUnmount(() => {
    clearTimeout(timer);
    screenChannel?.close();
    playChannel?.close();
  });
  provide(KEY, host);
  return host;
}

// In a game: the shared connection, with this game's state and listeners
// released when the game closes.
export function useGameHost(stateProvider) {
  const host = inject(KEY, null);
  if (!host) return null;
  const releases = [];
  if (stateProvider) releases.push(host.use(stateProvider));
  const scoped = {
    ...host,
    on(type, fn) {
      const off = host.on(type, fn);
      releases.push(off);
      return off;
    },
  };
  onBeforeUnmount(() => releases.forEach((release) => release()));
  return scoped;
}
