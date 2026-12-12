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
//
// The players' channel is open to anyone with the link, so messages on it are
// signed (ECDSA P-256). The host's public key is in the players' link (&k=),
// so a phone only believes messages the host's page signed. A phone signs
// with its own key, and its player id is made from that key, so nobody can
// send as another phone.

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
export const playUrl = (token, hostKey) => `${window.location.origin}/play?s=${encodeURIComponent(token)}${hostKey ? `&k=${hostKey}` : ''}`;

// ---------- Signing ----------

const ALG = { name: 'ECDSA', namedCurve: 'P-256' };
const SIGN = { name: 'ECDSA', hash: 'SHA-256' };
const encoder = new TextEncoder();
const toB64u = (bytes) => btoa(String.fromCharCode(...new Uint8Array(bytes))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const fromB64u = (text) => Uint8Array.from(atob(String(text).replace(/-/g, '+').replace(/_/g, '/')), (char) => char.charCodeAt(0));
export const isPublicKey = (value) => /^[A-Za-z0-9_-]{86,88}$/.test(String(value ?? ''));

// A signing key: the saved one (private JWK) or a new one. Returns
// { jwk (to save), publicKey (text, for links), sign(text) }.
export async function loadSigner(savedJwk) {
  let jwk = savedJwk?.kty === 'EC' && savedJwk.d ? savedJwk : null;
  if (!jwk) {
    const pair = await crypto.subtle.generateKey(ALG, true, ['sign', 'verify']);
    jwk = await crypto.subtle.exportKey('jwk', pair.privateKey);
  }
  const privateKey = await crypto.subtle.importKey('jwk', jwk, ALG, false, ['sign']);
  const raw = new Uint8Array(65);
  raw[0] = 4;
  raw.set(fromB64u(jwk.x), 1);
  raw.set(fromB64u(jwk.y), 33);
  return {
    jwk,
    publicKey: toB64u(raw),
    sign: async (text) => toB64u(await crypto.subtle.sign(SIGN, privateKey, encoder.encode(text))),
  };
}

// A phone's player id: made from its public key, so it cannot be borrowed.
export async function playerIdOf(publicKey) {
  return toB64u(await crypto.subtle.digest('SHA-256', fromB64u(publicKey))).slice(0, 22);
}

const verifyKeys = new Map();
async function verify(publicKey, text, signature) {
  try {
    if (!isPublicKey(publicKey) || typeof text !== 'string' || typeof signature !== 'string') return false;
    if (!verifyKeys.has(publicKey)) {
      if (verifyKeys.size > 1000) verifyKeys.clear();
      verifyKeys.set(publicKey, crypto.subtle.importKey('raw', fromB64u(publicKey), ALG, false, ['verify']));
    }
    return await crypto.subtle.verify(SIGN, await verifyKeys.get(publicKey), fromB64u(signature), encoder.encode(text));
  } catch {
    verifyKeys.delete(publicKey);
    return false;
  }
}
const parse = (text) => {
  try {
    const value = JSON.parse(text);
    return value && typeof value === 'object' ? value : null;
  } catch {
    return null;
  }
};

// kind: 'screen' or 'play'. role: 'host', 'screen' or 'player'.
// Returns { send(payload), close() }; the host's sends use event 'host', others 'client'.
// signer: signs what this side sends. trust: what this side accepts:
//   'players'    signed by the phone whose id is in `from` (the host, on the players' channel)
//   <public key> signed by the host with that key (a phone)
//   nothing      unsigned messages (the screens' channel, whose link is not shown to the room)
export function openGameChannel(kind, token, role, { onMessage, onStatus, onPresence, signer = null, trust = null } = {}) {
  const channel = supabase.channel(`oracle-game-${kind}:${token}`, {
    config: { broadcast: { self: false, ack: false }, presence: { key: `${role}-${crypto.randomUUID()}` } },
  });
  const listenTo = role === 'host' ? 'client' : 'host';
  // The newest host message seen, so an old signed message sent again is ignored.
  let lastAt = 0;
  async function accept(payload) {
    if (!trust) return payload && typeof payload === 'object' ? payload : null;
    if (!(await verify(payload?.key, payload?.body, payload?.sig))) return null;
    const message = parse(payload.body);
    if (!message) return null;
    if (trust === 'players') return message.from === (await playerIdOf(payload.key)) ? message : null;
    if (payload.key !== trust || !(Number(message.at) >= lastAt)) return null;
    lastAt = Number(message.at);
    return message;
  }
  // One at a time, so messages keep their order while signatures are checked.
  let inbound = Promise.resolve();
  channel.on('broadcast', { event: listenTo }, ({ payload }) => {
    inbound = inbound.then(() => accept(payload)).then((message) => { if (message) onMessage?.(message); }).catch(() => null);
  });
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
  const event = role === 'host' ? 'host' : 'client';
  let outbound = Promise.resolve();
  return {
    send(payload) {
      if (!isReady) return;
      if (!signer) {
        channel.send({ type: 'broadcast', event, payload }).catch(() => null);
        return;
      }
      const body = JSON.stringify(role === 'host' ? { ...payload, at: Date.now() } : payload);
      outbound = outbound
        .then(async () => channel.send({ type: 'broadcast', event, payload: { body, key: signer.publicKey, sig: await signer.sign(body) } }))
        .catch(() => null);
    },
    close() {
      supabase.removeChannel(channel).catch(() => null);
    },
  };
}

// A screen's or phone's connection to the host: keeps the latest state, asks
// for it until the host answers, and passes every message to listeners.
export function joinGame(kind, token, role, { onState, onMessage, onStatus, signer, trust } = {}) {
  let heard = false;
  let live = null;
  live = openGameChannel(kind, token, role, {
    signer,
    trust,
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
