import { computed, inject, onBeforeUnmount, provide, ref } from 'vue';
import { displayUrl, loadSigner, loadTokens, openGameChannel, playUrl, renewTokens } from '@/lib/gameLive';
import { loadSaved, saveLocal } from '@/lib/gameKit';

const KEY = Symbol('gameHost');
// The host's signing key (see gameLive.js), kept on this device with the links.
const SIGNER_KEY = 'oracle-games-host-key:v1';
// Games played on phones. For the others, phones only hear which game is open:
// their names, teams and birthdays stay off the players' channel.
const PHONE_GAMES = new Set(['bingo', 'couple', 'quiz', 'poll']);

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
  const signer = ref(null);
  let provider = null;
  let screenChannel = null;
  let playChannel = null;
  let timer = 0;

  // The players' link carries the host's public key, so it is ready once the key is.
  const links = computed(() => ({ display: displayUrl(tokens.value.display), play: signer.value ? playUrl(tokens.value.play, signer.value.publicKey) : '' }));

  function stateNow() {
    const state = provider ? provider() : { game: null };
    return { ...state, playUrl: links.value.play };
  }
  function publishNow() {
    clearTimeout(timer);
    const state = stateNow();
    screenChannel?.send({ type: 'state', state });
    playChannel?.send({ type: 'state', state: PHONE_GAMES.has(state.game) ? state : { game: state.game ?? null } });
  }
  function publish() {
    clearTimeout(timer);
    timer = setTimeout(publishNow, 100);
  }

  function handle(message) {
    if (message.type === 'hello') publish();
    listeners.get(message.type)?.forEach((fn) => fn(message));
  }

  let closed = false;
  async function connect({ newKey = false } = {}) {
    screenChannel?.close();
    playChannel?.close();
    playChannel = null;
    status.value = 'connecting';
    screenChannel = openGameChannel('screen', tokens.value.display, 'host', {
      onMessage: handle,
      onStatus: (next) => { status.value = next; if (next === 'live') publish(); },
      onPresence: (found) => { screens.value = found.screens; },
    });
    signer.value = null;
    const token = tokens.value.play;
    let next = null;
    try {
      next = await loadSigner(newKey ? null : loadSaved(SIGNER_KEY, null));
    } catch {
      return; // No Web Crypto (not https): screens still work, phones cannot join.
    }
    if (closed || token !== tokens.value.play) return;
    saveLocal(SIGNER_KEY, next.jwk);
    signer.value = next;
    playChannel = openGameChannel('play', token, 'host', {
      signer: next,
      trust: 'players',
      onMessage: handle,
      onStatus: (channelStatus) => { if (channelStatus === 'live') publish(); },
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
      connect({ newKey: true });
    },
  };

  connect();
  onBeforeUnmount(() => {
    closed = true;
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
