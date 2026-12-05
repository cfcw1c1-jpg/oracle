import { supabase } from '@/lib/supabase';

// The Roulette's display screen: the host's page (Games > Roulette) sends the
// wheel's state and each spin over a Supabase Realtime broadcast channel, and
// /roulette-display?s=<token> plays them back, view only. The token in the
// link is the channel's secret; nothing is stored in the database.
//
// Messages (host → screen): state, spin, rotate. (screen → host): hello.
// Screens also join the channel's presence, so the host sees how many are open.

const EVENTS = ['state', 'spin', 'rotate', 'hello'];

export const isDisplayToken = (value) => /^[0-9a-f-]{32,36}$/i.test(String(value ?? ''));

export function newDisplayToken() {
  return crypto.randomUUID();
}

export function displayLink(token) {
  return `${window.location.origin}/roulette-display?s=${encodeURIComponent(token)}`;
}

// role: 'host' or 'screen'. Returns { send, close }.
export function openRouletteChannel(token, role, { onMessage, onStatus, onScreens } = {}) {
  const channel = supabase.channel(`roulette-display:${token}`, {
    config: { broadcast: { self: false, ack: false }, presence: { key: `${role}-${crypto.randomUUID()}` } },
  });
  EVENTS.forEach((event) => channel.on('broadcast', { event }, ({ payload }) => onMessage?.(event, payload ?? {})));
  channel.on('presence', { event: 'sync' }, () => {
    const screens = Object.values(channel.presenceState()).flat().filter((entry) => entry.role === 'screen').length;
    onScreens?.(screens);
  });
  let isReady = false;
  channel.subscribe((status) => {
    isReady = status === 'SUBSCRIBED';
    if (isReady && role === 'screen') channel.track({ role: 'screen' }).catch(() => null);
    onStatus?.(status);
  });
  return {
    send(event, payload) {
      if (!isReady) return;
      channel.send({ type: 'broadcast', event, payload }).catch(() => null);
    },
    close() {
      supabase.removeChannel(channel).catch(() => null);
    },
  };
}
