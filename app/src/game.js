// Match simulation + preview data for Tavern Daily FC.
//
// Battle design (realm/taverndailyfc): StartGhostBattle locks both
// teams and a secret commitment; RevealGhostBattle recomputes the
// final 10-round result on-chain. simulateRealmBattle below is a
// byte-exact port of the realm's simulate() (same SHA-256 stream,
// snapshot fingerprints and rating formulas), so the rounds played
// back locally are exactly the rounds the realm will settle at
// reveal — the final confirm can never change the score, it only
// reveals the seed and awards points (pair/day cap may reduce them).
// After reveal the app re-reads GetBattle and shows the realm's own
// round events as the settled record.
import { COACH_STYLES, POINTS, POSITION_IDS } from './config.js';
import { cardName } from './gno.js';

// ---- Realm-faithful primitives (taverndailyfc.gno) ----

const enc = new TextEncoder();
function concatBytes(parts) {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let off = 0;
  for (const p of parts) { out.set(p, off); off += p.length; }
  return out;
}
// encField: uint32be(len) || utf8(s)
function encField(prefix, s) {
  const b = enc.encode(s);
  const len = new Uint8Array(4);
  new DataView(len.buffer).setUint32(0, b.length, false);
  return concatBytes([prefix, len, b]);
}
// encU64: 8-byte big-endian
function encU64(prefix, v) {
  const b = new Uint8Array(8);
  new DataView(b.buffer).setBigUint64(0, BigInt(v), false);
  return concatBytes([prefix, b]);
}

const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
// Go integer division truncates toward zero; JS Math.trunc matches.
const idiv = (a, b) => Math.trunc(a / b);

// Counter-extended SHA-256 stream with rejection sampling (realm
// `stream`): block = sha256(prefix || encU64(counter)), drawn as
// big-endian uint32 chunks, values >= largest multiple of n rejected.
function realmStream(prefix) {
  let counter = 0;
  let block = null;
  let idx = 8; // next 4-byte chunk; 8 = refill
  async function draw(n) {
    const limit = 2 ** 32 - (2 ** 32 % n);
    for (let i = 0; i < 4096; i += 1) {
      if (idx >= 8) {
        const input = encU64(prefix, counter);
        counter += 1;
        block = new Uint8Array(await crypto.subtle.digest('SHA-256', input));
        idx = 0;
      }
      const v = new DataView(block.buffer, block.byteOffset).getUint32(4 * idx, false);
      idx += 1;
      if (v < limit) return v % n;
    }
    throw new Error('entropy stream exhausted');
  }
  return { draw };
}

// Ratings exactly as the realm's teamRatings(snapshot).
export function teamRatings(snapshot) {
  const coach = COACH_STYLES[snapshot.coach.style] || COACH_STYLES[0];
  const mfAvg = idiv(snapshot.mf1.power + snapshot.mf2.power, 2);
  const atk = idiv(snapshot.fw.power * 60 + mfAvg * 40, 100) + coach.atk;
  const def = idiv(snapshot.df.power * 50 + snapshot.gk.power * 50, 100) + coach.def;
  const poss = mfAvg + coach.poss;
  return { atk, def, poss, rating: Math.round((atk + def + poss) / 3) };
}

const SLOT_KEYS = ['gk', 'df', 'mf1', 'mf2', 'fw', 'coach'];
const SLOT_POS = { gk: 'GK', df: 'DF', mf1: 'MF', mf2: 'MF', fw: 'FW', coach: 'COACH' };

// Build a realm-shaped snapshot from lineup cards ({gk: card, ...}).
// Missing slots get a placeholder power so ratings can still display;
// battles require a complete lineup before this is used for real.
export function snapshotFromLineup(cardsBySlot, name, logo, version = 0) {
  const snap = { name, logo, version };
  for (const key of SLOT_KEYS) {
    const c = cardsBySlot?.[key];
    snap[key] = c
      ? {
        cardId: c.id,
        position: c.position ?? POSITION_IDS[c.pos],
        rarity: c.rarity,
        style: c.style ?? 0,
        power: c.effectivePower ?? c.power, // frozen effective power
        level: c.level,
      }
      : {
        cardId: 0, position: POSITION_IDS[SLOT_POS[key]],
        rarity: 0, style: 0, power: 40, level: 1,
      };
  }
  const r = teamRatings(snap);
  snap.attack = r.atk;
  snap.defense = r.def;
  snap.possession = r.poss;
  return snap;
}

// snapshotFingerprint, byte-exact with the realm.
export function snapshotFingerprint(snap) {
  let out = snap.name;
  for (const key of SLOT_KEYS) {
    const s = snap[key];
    out += `|${s.cardId}:${s.position}:${s.rarity}:${s.style}:${s.power}:${s.level}`;
  }
  return out;
}

// Port of realm simulate(): 10 rounds, possession roll then goal roll.
// Returns rounds in GetBattle shape plus goals and commentary events.
export async function simulateRealmBattle({
  secret, attacker, ghostOwner, battleId, home, away,
}) {
  let prefix = enc.encode('taverndailyfc/battle/v1');
  prefix = encField(prefix, secret);
  prefix = encField(prefix, attacker);
  prefix = encField(prefix, ghostOwner);
  prefix = encU64(prefix, battleId);
  prefix = encField(prefix, snapshotFingerprint(home));
  prefix = encField(prefix, snapshotFingerprint(away));
  const stream = realmStream(prefix);

  const h = teamRatings(home);
  const a = teamRatings(away);
  const rounds = [];
  let homeGoals = 0;
  let awayGoals = 0;
  for (let r = 1; r <= 10; r += 1) {
    const possChance = clamp(50 + idiv(h.poss - a.poss, 2), 20, 80);
    const possRoll = await stream.draw(100);
    const side = possRoll < possChance ? 'home' : 'away';
    const atk = side === 'home' ? h.atk : a.atk;
    const def = side === 'home' ? a.def : h.def;
    const goalChance = clamp(35 + idiv(atk - def, 2), 5, 75);
    const goalRoll = await stream.draw(100);
    const outcome = goalRoll < goalChance ? 'goal' : 'miss';
    if (outcome === 'goal') {
      if (side === 'home') homeGoals += 1; else awayGoals += 1;
    }
    rounds.push({ round: r, side, outcome, possRoll, goalRoll, goalChance });
  }
  return {
    rounds,
    roundsStr: rounds.map((x) =>
      `r${x.round}:${x.side}:${x.outcome}:${x.possRoll}:${x.goalRoll}:${x.goalChance}`,
    ).join(';'),
    homeGoals,
    awayGoals,
    events: eventsFromRounds(rounds, home.name, away.name),
  };
}

// ---- Commentary (EN/ID) from realm round events ----

const LINES = {
  en: {
    kickoff: (h, a) => `Kickoff! ${h} vs ${a} — the tavern crowd is on its feet.`,
    goal: (t, s) => `GOOOAL! ${t} score! ${s}`,
    save: (t) => `What a save! ${t} are denied at the last moment.`,
    miss: (t) => `So close! ${t} put it just wide.`,
    halftime: (s) => `Half-time. ${s}`,
    fulltime: (s) => `Full-time! ${s}`,
  },
  id: {
    kickoff: (h, a) => `Kickoff! ${h} vs ${a} — penonton tavern berdiri semua.`,
    goal: (t, s) => `GOOOL! ${t} mencetak gol! ${s}`,
    save: (t) => `Penyelamatan luar biasa! Peluang ${t} digagalkan.`,
    miss: (t) => `Nyaris! Tembakan ${t} melebar tipis.`,
    halftime: (s) => `Turun minum. ${s}`,
    fulltime: (s) => `Peluit akhir! ${s}`,
  },
};

// rounds: parseRounds()/simulateRealmBattle() shape. One commentary
// event per round (minute = round x 9) + kickoff/half/full-time.
export function eventsFromRounds(rounds, homeName, awayName) {
  const events = [];
  let hg = 0;
  let ag = 0;
  const score = () => `${homeName} ${hg}–${ag} ${awayName}`;
  const push = (minute, side, kind, make) => events.push({
    minute, side, kind,
    text: { en: make(LINES.en), id: make(LINES.id) },
    score: [hg, ag],
  });

  push(0, null, 'kickoff', (L) => L.kickoff(homeName, awayName));
  for (const r of rounds) {
    const attName = r.side === 'home' ? homeName : awayName;
    if (r.outcome === 'goal') {
      if (r.side === 'home') hg += 1; else ag += 1;
      push(r.round * 9, r.side, 'goal', (L) => L.goal(attName, score()));
    } else if (r.goalRoll - r.goalChance < 20) {
      push(r.round * 9, r.side, 'save', (L) => L.save(attName));
    } else {
      push(r.round * 9, r.side, 'miss', (L) => L.miss(attName));
    }
    if (r.round === 5) push(45, null, 'halftime', (L) => L.halftime(score()));
  }
  push(90, null, 'fulltime', (L) => L.fulltime(score()));
  return events;
}

export function upgradeCostFor(card) {
  if (!card || card.pos === 'COACH') return null; // coaches cannot upgrade
  if (card.level >= POINTS.maxLevel) return -1;
  return POINTS.upgradeCostPerLevel * card.level;
}

// ---- Preview data (simulated, always labelled as such in the UI) ----
// Shown before the realm is live / before connecting, so the game can
// be tried end-to-end with the same shapes and rules as the realm.
// Never presented as on-chain state.

export const PREVIEW_TEAM = {
  address: 'preview', name: 'Preview Rovers', logo: 3, points: 13,
  streak: 3, cardCount: 10, wins: 2, draws: 1, losses: 1,
  dailyPending: false, dailyClaimedToday: false, lastDailyDay: -1,
  today: 0, hasGhost: true, ghostVersion: 1, pendingBattles: 0,
  preview: true,
};

const pc = (id, pos, rarity, power, { level = 1, style = 0, source = 'starter' } = {}) => ({
  id, owner: 'preview', pos, position: POSITION_IDS[pos], rarity, style,
  power, effectivePower: power + (level - 1) * 2, level,
  spd: clamp(power - 4 + (id % 7), 1, 99),
  pow: clamp(power - 2 + (id % 5), 1, 99),
  tec: clamp(power - 3 + (id % 6), 1, 99),
  lck: clamp(power - 5 + (id % 9), 1, 99),
  soulbound: true, tradable: false, source,
  name: cardName(id, pos), preview: true,
});

// Starter-shaped squad (GK DF MF MF FW + extra MF + 2 coaches) plus
// two daily pulls, so filters/upgrades/battles can all be tried.
export const PREVIEW_CARDS = [
  pc(1, 'GK', 0, 58),
  pc(2, 'DF', 0, 55),
  pc(3, 'MF', 0, 57),
  pc(4, 'MF', 1, 70, { source: 'daily' }),
  pc(5, 'FW', 1, 68, { source: 'daily' }),
  pc(6, 'MF', 0, 52),
  pc(7, 'COACH', 0, 54, { style: 1 }), // Counter-Attack
  pc(8, 'COACH', 0, 54, { style: 2 }), // Possession
  pc(9, 'FW', 0, 56, { source: 'daily' }),
  pc(10, 'DF', 1, 66, { source: 'daily' }),
];

function previewGhost(owner, name, logo, idBase, powers, coachStyle, record) {
  const positions = ['GK', 'DF', 'MF', 'MF', 'FW', 'COACH'];
  const keys = SLOT_KEYS;
  const bySlot = {};
  positions.forEach((pos, i) => {
    bySlot[keys[i]] = pc(idBase + i, pos, powers[i] >= 65 ? 1 : 0, powers[i],
      pos === 'COACH' ? { style: coachStyle } : {});
  });
  const snapshot = snapshotFromLineup(bySlot, name, logo, 1);
  const r = teamRatings(snapshot);
  return {
    owner, name, logo, ghostVersion: 1, ...record,
    atk: r.atk, def: r.def, poss: r.poss, rating: r.rating,
    snapshot, preview: true,
  };
}

export const PREVIEW_GHOSTS = [
  previewGhost('preview-ghost-1', 'Harbor Hammers', 1, 9101,
    [56, 57, 58, 54, 59, 53], 1, { wins: 3, draws: 1, losses: 2 }),
  previewGhost('preview-ghost-2', 'Cellar Kings', 2, 9201,
    [64, 65, 67, 62, 69, 60], 3, { wins: 6, draws: 2, losses: 1 }),
  previewGhost('preview-ghost-3', 'Merry Hoods', 3, 9301,
    [50, 51, 53, 49, 54, 50], 0, { wins: 1, draws: 0, losses: 4 }),
];

// Preview-only daily draw so the reveal can be tried offline, with
// realm odds/bands: rarity 60/28/10/2, position weights 20/20/40/20,
// power bands 50-64/65-76/77-87/88-97, stats power-6..+6. Every 7th
// streak day also grants a Rare coach (realm mints both).
function rngFrom(seedStr) {
  let h = 1779033703 ^ seedStr.length;
  for (let i = 0; i < seedStr.length; i += 1) {
    h = Math.imul(h ^ seedStr.charCodeAt(i), 3432918353);
    h = (h << 13) | (h >>> 19);
  }
  let a = h >>> 0;
  return () => {
    a |= 0; a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const POWER_BANDS = [[50, 64], [65, 76], [77, 87], [88, 97]];
export function previewDailyCards(secret, newStreak) {
  const rnd = rngFrom(`tdfc-preview-daily:${secret}`);
  const draw = (n) => Math.floor(rnd() * n);
  const mint = (pos, rarity, style, source) => {
    const [lo, hi] = POWER_BANDS[rarity];
    const power = lo + draw(hi - lo + 1);
    const stat = () => clamp(power - 6 + draw(13), 1, 99);
    const id = 1000 + draw(9000);
    return {
      id, owner: 'preview', pos, position: POSITION_IDS[pos], rarity,
      style, power, effectivePower: power, level: 1,
      spd: stat(), pow: stat(), tec: stat(), lck: stat(),
      soulbound: true, tradable: false, source,
      name: cardName(id, pos), preview: true,
    };
  };
  const roll = draw(100);
  const rarity = roll >= 98 ? 3 : roll >= 88 ? 2 : roll >= 60 ? 1 : 0;
  const pr = draw(100);
  const pos = pr < 20 ? 'GK' : pr < 40 ? 'DF' : pr < 80 ? 'MF' : 'FW';
  const cards = [mint(pos, rarity, 0, 'daily')];
  if (newStreak > 0 && newStreak % 7 === 0) {
    cards.push(mint('COACH', 1, draw(4), 'streak7'));
  }
  return cards;
}
