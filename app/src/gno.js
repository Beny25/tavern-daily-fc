// Gno/Onyx integration for Tavern Daily FC.
// Pattern copied from Tavern Dice Duel (app/src/gno.js): reads through
// vm/qeval over JSON-RPC (via /api/rpc proxy, direct RPC fallback),
// writes through the Adena extension (/vm.m_call).
//
// Realm API: realm/taverndailyfc/README.md + taverndailyfc.gno.
// Reads return JSON strings; writes return csv ids / ints / battle JSON
// in the deliver-tx data. Parsers below normalize realm JSON into the
// shapes the UI uses (pos codes GK/DF/MF/FW/COACH, logo template ids).
import { REALM_PATH, CHAIN_ID, CHAIN_NAME, RPC_URL, POSITIONS } from './config.js';

export { REALM_PATH, CHAIN_ID, RPC_URL };

const RPC_ENDPOINTS = ['/api/rpc', RPC_URL];

async function rpc(method, params) {
  let lastErr;
  for (const endpoint of RPC_ENDPOINTS) {
    try {
      const res = await fetch(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ jsonrpc: '2.0', id: '1', method, params }),
      });
      if (!res.ok) throw new Error(`RPC HTTP ${res.status}`);
      const d = await res.json();
      if (d.error) throw new Error(d.error.message || 'RPC error');
      return d.result;
    } catch (e) {
      lastErr = e;
    }
  }
  throw lastErr;
}

function b64encode(str) {
  return btoa(String.fromCharCode(...new TextEncoder().encode(str)));
}
function b64decode(b64) {
  const bin = atob(b64);
  return new TextDecoder().decode(Uint8Array.from(bin, (c) => c.charCodeAt(0)));
}

// qeval returns raw Gno return text, e.g. ("..." string) or (42 int64).
export async function qeval(expr) {
  const result = await rpc('abci_query', {
    path: 'vm/qeval',
    data: b64encode(`${REALM_PATH}.${expr}`),
  });
  const rb = result.response.ResponseBase;
  if (rb.Error) throw new Error((rb.Log || 'qeval error').slice(0, 300));
  return b64decode(rb.Data);
}

export function parseString(raw) {
  const m = String(raw).match(/^\("((?:[^"\\]|\\.)*)" string\)/s);
  if (!m) return '';
  // Single-pass unescape so \\ and \" can never be misread in sequence.
  return m[1].replace(/\\(.)/gs, (_, c) =>
    c === 'n' ? '\n' : c === 't' ? '\t' : c === 'r' ? '\r' : c);
}
export function parseQInt(raw) {
  const m = String(raw).match(/^\((-?\d+)/);
  return m ? parseInt(m[1], 10) : 0;
}
const qstr = async (expr) => parseString(await qeval(expr));
const qint = async (expr) => parseQInt(await qeval(expr));
const quote = (s) => JSON.stringify(String(s));
const qjson = async (expr) => {
  const s = await qstr(expr);
  return s === '' || s === 'null' ? null : JSON.parse(s);
};

export async function getHeight() {
  const result = await rpc('status', {});
  return parseInt(result.sync_info.latest_block_height, 10);
}

export async function getAccount(addr) {
  const result = await rpc('abci_query', { path: `auth/accounts/${addr}`, data: '' });
  const rb = result.response.ResponseBase;
  if (!rb.Data) return null;
  const acc = JSON.parse(b64decode(rb.Data)).BaseAccount;
  const m = (acc.coins || '').match(/(\d+)ugnot/);
  return { address: acc.address, ugnot: m ? parseInt(m[1], 10) : 0 };
}

// ---- Parsers: realm JSON -> UI shapes ----
// Realm cards carry stats only (no names): display names are frontend
// flavour, derived deterministically from the card id so every client
// shows the same name for the same card. Stats/rarity/ownership are
// always the realm's.

const CARD_NAMES = {
  GK: ['Bram the Wall', 'Ivo Safehands', 'Mina Gloves', 'Petra Post'],
  DF: ['Old Tomas', 'Greta Stone', 'Fen Brick', 'Ada Anchor'],
  MF: ['Pip Quickfeet', 'Sella Strings', 'Odo Engine', 'Rin Runner'],
  FW: ['Rook Finisher', 'Nilo Runner', 'Ada Arrow', 'Tom Target'],
  COACH: ['Coach Marta', 'Gaffer Bram', 'Sister Vale', 'Old Fenwick'],
};

export function cardName(id, pos) {
  const pool = CARD_NAMES[pos] || CARD_NAMES.MF;
  const h = Math.imul(id ^ 0x9e3779b9, 2654435761) >>> 0;
  return pool[h % pool.length];
}

export function parseCard(c) {
  if (!c || typeof c !== 'object') return null;
  const pos = POSITIONS[c.position] || 'MF';
  return {
    id: c.id,
    owner: c.owner || '',
    pos,
    position: c.position,
    rarity: c.rarity ?? 0,
    style: c.style ?? 0,
    power: c.power ?? 0,
    effectivePower: c.effectivePower ?? c.power ?? 0,
    level: c.level ?? 1,
    spd: c.spd ?? 0,
    pow: c.pow ?? 0,
    tec: c.tec ?? 0,
    lck: c.lck ?? 0,
    soulbound: !!c.soulbound,
    tradable: !!c.tradable,
    source: c.source || '',
    name: cardName(c.id, pos),
  };
}

export function parsePlayer(p) {
  if (!p || typeof p !== 'object') return null;
  return {
    address: p.address,
    name: p.name,
    logo: p.logo ?? 0,
    points: p.points ?? 0,
    streak: p.streak ?? 0,
    cardCount: p.cards ?? 0,
    wins: p.wins ?? 0,
    draws: p.draws ?? 0,
    losses: p.losses ?? 0,
    dailyPending: !!p.dailyPending,
    dailyClaimedToday: !!p.dailyClaimedToday,
    lastDailyDay: p.lastDailyDay ?? -1,
    today: p.today ?? 0,
    hasGhost: !!p.hasGhost,
    ghostVersion: p.ghostVersion ?? 0,
    pendingBattles: p.pendingBattles ?? 0,
  };
}

// Daily UI state derived from GetPlayer flags (the realm has no
// separate DailyOf read): a pending commit may be from yesterday —
// the reveal window is commit day + the next day.
export function dailyFromPlayer(team) {
  if (!team) return { state: 'none', streak: 0 };
  return {
    state: team.dailyPending
      ? 'committed'
      : team.dailyClaimedToday
        ? 'claimed'
        : 'none',
    streak: team.streak,
  };
}

export function parseSnapshot(s) {
  if (!s || typeof s !== 'object') return null;
  const slot = (x) => ({
    cardId: x?.cardId ?? 0,
    position: x?.position ?? 0,
    rarity: x?.rarity ?? 0,
    style: x?.style ?? 0,
    power: x?.power ?? 0, // effective power, frozen at snapshot time
    level: x?.level ?? 1,
  });
  return {
    name: s.name || 'Ghost XI',
    logo: s.logo ?? 0,
    version: s.version ?? 0,
    gk: slot(s.gk), df: slot(s.df), mf1: slot(s.mf1),
    mf2: slot(s.mf2), fw: slot(s.fw), coach: slot(s.coach),
    attack: s.attack ?? 0,
    defense: s.defense ?? 0,
    possession: s.possession ?? 0,
  };
}

export function parseGhostEntry(g, snapshot) {
  if (!g || typeof g !== 'object') return null;
  const snap = snapshot ? parseSnapshot(snapshot) : null;
  const atk = snap?.attack ?? null;
  const def = snap?.defense ?? null;
  const poss = snap?.possession ?? null;
  return {
    owner: g.address,
    name: g.name || snap?.name || 'Ghost XI',
    logo: g.logo ?? snap?.logo ?? 0,
    ghostVersion: g.ghostVersion ?? snap?.version ?? 0,
    wins: g.wins ?? 0,
    draws: g.draws ?? 0,
    losses: g.losses ?? 0,
    atk, def, poss,
    rating: atk == null ? null : Math.round((atk + def + poss) / 3),
    snapshot: snap,
  };
}

// Round events: "r1:home:goal:possRoll:goalRoll:goalChance;..."
export function parseRounds(roundsStr) {
  if (!roundsStr) return [];
  return roundsStr.split(';').filter(Boolean).map((part) => {
    const [r, side, outcome, possRoll, goalRoll, goalChance] = part.split(':');
    return {
      round: parseInt(String(r).replace(/^r/, ''), 10) || 0,
      side, // 'home' | 'away' — the attacking side this round
      outcome, // 'goal' | 'miss'
      possRoll: parseInt(possRoll, 10),
      goalRoll: parseInt(goalRoll, 10),
      goalChance: parseInt(goalChance, 10),
    };
  });
}

export function parseBattle(b) {
  if (!b || typeof b !== 'object') return null;
  return {
    id: b.id,
    status: b.status, // 'committed' | 'settled' | 'expired'
    attacker: b.attacker,
    ghostOwner: b.ghostOwner,
    day: b.day ?? 0,
    deadline: b.deadline ?? 0,
    home: parseSnapshot(b.home),
    away: parseSnapshot(b.away),
    homeGoals: b.homeGoals ?? 0,
    awayGoals: b.awayGoals ?? 0,
    rawPoints: b.rawPoints ?? 0,
    pointsAwarded: b.pointsAwarded ?? 0,
    rounds: parseRounds(b.rounds),
    roundsStr: b.rounds || '',
  };
}

// ---- Realm reads ----

// Liveness probe that cannot panic on a fresh address: Config() and
// ListGhosts() exist whether or not the caller has a team, while
// GetPlayer/GetCards/GetGhost panic with "no team for this address".
export const realmConfig = () => qjson('Config()');
export const teamCount = () => qint('TeamCount()');
export const cardCount = () => qint('CardCount()');
export const battleCount = () => qint('BattleCount()');
export const pointsOf = (addr) => qint(`PointsOf(${quote(addr)})`);
export const teamNameOwner = (name) => qstr(`TeamNameOwner(${quote(name)})`);
export const upgradeCost = (cardId) => qint(`UpgradeCost(${Number(cardId)})`);

export async function getPlayer(addr) {
  return parsePlayer(await qjson(`GetPlayer(${quote(addr)})`));
}
export async function getCard(cardId) {
  return parseCard(await qjson(`GetCard(${Number(cardId)})`));
}
export async function getCards(addr) {
  const out = [];
  for (let offset = 0; offset < 1000; offset += 100) {
    const page = await qjson(`GetCards(${quote(addr)}, ${offset}, 100)`);
    const cards = (page || []).map(parseCard).filter(Boolean);
    out.push(...cards);
    if (cards.length < 100) break;
  }
  return out;
}
export async function getGhost(addr) {
  return parseSnapshot(await qjson(`GetGhost(${quote(addr)})`));
}
export async function getBattle(battleId) {
  return parseBattle(await qjson(`GetBattle(${Number(battleId)})`));
}

// ListGhosts carries no ratings — enrich each entry with its GetGhost
// snapshot (attack/defense/possession + frozen slots). A failed enrich
// still lists the ghost, just without ratings.
export async function listGhosts(offset = 0, limit = 20) {
  const entries = (await qjson(`ListGhosts(${offset}, ${limit})`)) || [];
  const ghosts = await Promise.all(entries.map(async (g) => {
    let snap = null;
    try { snap = await qjson(`GetGhost(${quote(g.address)})`); } catch { /* ratings optional */ }
    return parseGhostEntry(g, snap);
  }));
  return ghosts.filter(Boolean)
    .sort((a, b) => (b.rating ?? -1) - (a.rating ?? -1));
}

const NO_TEAM = /no team for this address/i;

// One batched load. Throws only when the realm itself is unreachable /
// not deployed (UI then runs labelled preview mode); a live realm with
// no team for this address returns team: null, which is real state.
export async function loadPlayer(addr) {
  await realmConfig(); // liveness: throws if realm not deployed
  let team = null;
  try {
    team = await getPlayer(addr);
  } catch (e) {
    if (!NO_TEAM.test(String(e?.message || e))) throw e;
  }
  if (!team) {
    return { team: null, cards: [], daily: dailyFromPlayer(null), ghost: null, points: 0 };
  }
  const [cards, ghost] = await Promise.all([
    getCards(addr),
    getGhost(addr).catch(() => null),
  ]);
  return { team, cards, daily: dailyFromPlayer(team), ghost, points: team.points };
}

// ---- Commitments & secrets ----
// Domain-separated sha256, byte-identical to the realm's commit():
// sha256("taverndailyfc/commit/v1" || uint32be(len(secret)) || secret).
//
// The secret is NEVER sent to an RPC node before reveal: qeval
// CommitOf(secret) would hand the plaintext secret to whoever runs or
// logs the RPC, defeating commit-reveal. Instead the app computes the
// hash locally and, once per session, self-tests the scheme against
// the realm's CommitOf with a dummy secret (verifyCommitScheme). If
// that ever mismatches, commits are blocked rather than stranded.

function concatBytes(parts) {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let off = 0;
  for (const p of parts) { out.set(p, off); off += p.length; }
  return out;
}

export async function commitOf(secret) {
  const enc = new TextEncoder();
  const domain = enc.encode('taverndailyfc/commit/v1');
  const s = enc.encode(secret);
  const len = new Uint8Array(4);
  new DataView(len.buffer).setUint32(0, s.length, false);
  const hash = await crypto.subtle.digest('SHA-256', concatBytes([domain, len, s]));
  return [...new Uint8Array(hash)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

// Realm CommitOf read — dummy-secret self-test only (see above).
export const commitOfOnChain = (secret) => qstr(`CommitOf(${quote(secret)})`);

let commitSchemeOk = null; // null = unchecked, true/false once probed
export async function verifyCommitScheme() {
  if (commitSchemeOk !== null) return commitSchemeOk;
  const dummy = 'taverndailyfc-selftest-do-not-use';
  const [local, onChain] = await Promise.all([
    commitOf(dummy),
    commitOfOnChain(dummy),
  ]);
  commitSchemeOk = local === onChain;
  return commitSchemeOk;
}

export function newSecret() {
  const bytes = new Uint8Array(32);
  crypto.getRandomValues(bytes);
  return [...bytes].map((b) => b.toString(16).padStart(2, '0')).join('');
}

// Secrets persist in localStorage BEFORE the commit tx broadcasts, so a
// refresh mid-transaction can never strand a daily/battle without its
// secret (same rule as Dice Duel pending secrets).
const secretKey = (kind, addr) => `tdfc-secret:${kind}:${addr}`;
export const saveSecret = (kind, addr, secret) =>
  localStorage.setItem(secretKey(kind, addr), secret);
export const loadSecret = (kind, addr) => localStorage.getItem(secretKey(kind, addr));
export const clearSecret = (kind, addr) => localStorage.removeItem(secretKey(kind, addr));

// Pending battle recovery: StartGhostBattle's id + ghost owner, saved
// as soon as the tx lands so a refresh can resume at reveal.
const battleKey = (addr) => `tdfc-pending-battle:${addr}`;
export const savePendingBattle = (addr, info) =>
  localStorage.setItem(battleKey(addr), JSON.stringify(info));
export function loadPendingBattle(addr) {
  try { return JSON.parse(localStorage.getItem(battleKey(addr))); } catch { return null; }
}
export const clearPendingBattle = (addr) => localStorage.removeItem(battleKey(addr));

// ---- Adena ----

export const adenaAvailable = () =>
  typeof window !== 'undefined' && !!window.adena;

export async function connectAdena() {
  if (!adenaAvailable()) {
    throw new Error('Adena extension not found. Install Adena, then refresh.');
  }
  const adena = window.adena;
  try {
    await adena.AddNetwork({ chainId: CHAIN_ID, chainName: CHAIN_NAME, rpcUrl: RPC_URL });
  } catch { /* already added */ }
  try {
    await adena.SwitchNetwork(CHAIN_ID);
  } catch { /* older Adena: manual switch */ }
  const establish = await adena.AddEstablish('Tavern Daily FC');
  if (establish && establish.status === 'failure') {
    // "already connected" after refresh is a connected state, not a rejection.
    const msg = String(establish.message || '');
    if (!/already connected/i.test(msg)) throw new Error(msg || 'Connection rejected');
  }
  const account = await adena.GetAccount();
  const addr = account?.data?.address || account?.address;
  if (!addr) throw new Error('Could not read Adena account');
  return addr;
}

// Generic realm call — every write in the app funnels through here.
export async function callRealm({ from, func, args = [], send = '', gasWanted = 5000000, gasFee = 500000 }) {
  if (!adenaAvailable()) throw new Error('Adena extension not found.');
  const res = await window.adena.DoContract({
    messages: [{
      type: '/vm.m_call',
      value: { caller: from, send, pkg_path: REALM_PATH, func, args: args.map(String) },
    }],
    gasFee,
    gasWanted,
    memo: '',
  });
  if (!res || res.status === 'failure') {
    throw new Error(res?.message || 'Transaction failed or rejected');
  }
  const data = res.data || {};
  const deliver = data.deliver_tx || data.deliverTx || {};
  const rawData = deliver.data || deliver.Data || data.data;
  let retText = '';
  if (typeof rawData === 'string' && rawData) {
    try { retText = b64decode(rawData); } catch { retText = rawData; }
  }
  return { hash: data.hash || data.txHash || '', retText };
}

// Write return values arrive as Gno text: ("1,2,3" string), (5 int),
// ("{...json...}" string). Some wallet versions omit deliver data —
// callers fall back to re-reading state (refresh / GetBattle / counts).
export const parseReturnedString = (retText) => parseString(retText);
export function parseReturnedInt(retText) {
  const m = String(retText).match(/\((-?\d+)/);
  return m ? parseInt(m[1], 10) : null;
}
export function parseReturnedIds(retText) {
  return parseString(retText).split(',')
    .map((n) => parseInt(n, 10)).filter((n) => Number.isFinite(n) && n > 0);
}
export function parseReturnedBattle(retText) {
  const s = parseString(retText);
  if (!s) return null;
  try { return parseBattle(JSON.parse(s)); } catch { return null; }
}

// If StartGhostBattle's return data is missing, recover the battle id
// by scanning battles created since `countBefore` for our committed
// battle against this ghost owner.
export async function resolveBattleId(addr, ghostOwner, countBefore) {
  const countAfter = await battleCount();
  for (let id = countAfter; id > countBefore; id -= 1) {
    try {
      const b = await getBattle(id);
      if (b && b.attacker === addr && b.ghostOwner === ghostOwner
        && b.status === 'committed') return id;
    } catch { /* keep scanning */ }
  }
  return null;
}

// ---- Named write wrappers (realm API) ----
// Lineup args are card ids in slot order: gk, df, mf1, mf2, fw, coach.

export const createTeam = (from, name, logo) =>
  callRealm({ from, func: 'CreateTeam', args: [name, logo] });
export const setLogo = (from, logo) =>
  callRealm({ from, func: 'SetLogo', args: [logo] });
export const commitDaily = (from, commitment) =>
  callRealm({ from, func: 'CommitDaily', args: [commitment] });
export const revealDaily = (from, secret) =>
  callRealm({ from, func: 'RevealDaily', args: [secret] });
export const expireDaily = (from, owner) =>
  callRealm({ from, func: 'ExpireDaily', args: [owner] });
export const saveGhostTeam = (from, lineup) =>
  callRealm({
    from, func: 'SaveGhostTeam',
    args: [lineup.gk, lineup.df, lineup.mf1, lineup.mf2, lineup.fw, lineup.coach],
  });
export const startGhostBattle = (from, ghostOwner, lineup, commitment) =>
  callRealm({
    from, func: 'StartGhostBattle',
    args: [ghostOwner, lineup.gk, lineup.df, lineup.mf1, lineup.mf2,
      lineup.fw, lineup.coach, commitment],
  });
export const revealGhostBattle = (from, battleId, secret) =>
  callRealm({ from, func: 'RevealGhostBattle', args: [battleId, secret] });
export const expireGhostBattle = (from, battleId) =>
  callRealm({ from, func: 'ExpireGhostBattle', args: [battleId] });
export const upgradePlayer = (from, cardId) =>
  callRealm({ from, func: 'UpgradePlayer', args: [cardId] });

export const ugnotToGnot = (u) =>
  (u / 1e6).toLocaleString('en-US', { maximumFractionDigits: 6 });
export const shortAddr = (a) => (a ? `${a.slice(0, 7)}…${a.slice(-5)}` : '');
