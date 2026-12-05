import { supabase } from '@/lib/supabase';
import { loadSaved, saveLocal } from '@/lib/gameKit';

// The Games page's live links, over Supabase Realtime broadcast (nothing is
// stored in the database). The host's page (signed in) runs the game; two
// public pages follow it:
//
//   /game-display?s=<display token>  the projector or TV: view only
//   /play?s=<play token>             players' phones (Bingo, quizzes, polls)
//
// Screens and phones use separate channels with separate secrets, so a player
// (whose link is shown to the room) cannot send anything to the screen.
// The host sends event 'host' ({ type, to?, ... }); screens and phones send
// event 'client' ({ type, from, ... }). Everyone joins presence with their role.

const TOKENS_KEY = 'oracle-games-live:v1';
const ROULETTE_KEY = 'oracle-roulette:v1';

export const isToken = (value) => /^[0-9a-f-]{32,36}$/i.test(String(value ?? ''));

// One pair of links per device, kept until "New links". The display token
// starts from the Roulette's earlier link, so a screen already open on it keeps working.
export function loadTokens() {
  const saved = loadSaved(TOKENS_KEY, {});
  const rouletteToken = loadSaved(ROULETTE_KEY, {})?.settings?.displayToken;
  const tokens = {
    display: isToken(saved.display) ? saved.display : isToken(rouletteToken) ? rouletteToken : crypto.randomUUID(),
    play: isToken(saved.play) ? saved.play : crypto.randomUUID(),
  };
  saveLocal(TOKENS_KEY, tokens);
  return tokens;
}
export function renewTokens() {
  const tokens = { display: crypto.randomUUID(), play: crypto.randomUUID() };
  saveLocal(TOKENS_KEY, tokens);
  return tokens;
}

export const displayUrl = (token) => `${window.location.origin}/game-display?s=${encodeURIComponent(token)}`;
export const playUrl = (token) => `${window.location.origin}/play?s=${encodeURIComponent(token)}`;

// kind: 'screen' or 'play'. role: 'host', 'screen' or 'player'.
// Returns { send(payload), close() }; the host's sends use event 'host', others 'client'.
export function openGameChannel(kind, token, role, { onMessage, onStatus, onPresence } = {}) {
  const channel = supabase.channel(`oracle-game-${kind}:${token}`, {
    config: { broadcast: { self: false, ack: false }, presence: { key: `${role}-${crypto.randomUUID()}` } },
  });
  const listenTo = role === 'host' ? 'client' : 'host';
  channel.on('broadcast', { event: listenTo }, ({ payload }) => onMessage?.(payload ?? {}));
  channel.on('presence', { event: 'sync' }, () => {
    const entries = Object.values(channel.presenceState()).flat();
    onPresence?.({
      screens: entries.filter((entry) => entry.role === 'screen').length,
      players: entries.filter((entry) => entry.role === 'player').length,
    });
  });
  let isReady = false;
  channel.subscribe((status) => {
    isReady = status === 'SUBSCRIBED';
    if (isReady && role !== 'host') channel.track({ role }).catch(() => null);
    onStatus?.(status === 'SUBSCRIBED' ? 'live' : status === 'CHANNEL_ERROR' || status === 'TIMED_OUT' ? 'error' : status === 'CLOSED' ? 'closed' : 'connecting');
  });
  return {
    send(payload) {
      if (!isReady) return;
      channel.send({ type: 'broadcast', event: role === 'host' ? 'host' : 'client', payload }).catch(() => null);
    },
    close() {
      supabase.removeChannel(channel).catch(() => null);
    },
  };
}

// A screen's or phone's connection to the host: keeps the latest state, asks
// for it until the host answers, and passes every message to listeners.
export function joinGame(kind, token, role, { onState, onMessage, onStatus } = {}) {
  let heard = false;
  let live = null;
  live = openGameChannel(kind, token, role, {
    onMessage: (message) => {
      heard = true;
      if (message.type === 'state') onState?.(message.state ?? {});
      else onMessage?.(message);
    },
    onStatus: (status) => {
      onStatus?.(status);
      if (status === 'live') live.send({ type: 'hello' });
    },
  });
  // Asks again now and then until the host's page answers (it may open later).
  const timer = setInterval(() => { if (!heard) live.send({ type: 'hello' }); }, 4000);
  return {
    send: (payload) => live.send(payload),
    close() {
      clearInterval(timer);
      live.close();
    },
  };
}
