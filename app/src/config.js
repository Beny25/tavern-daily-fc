// Tavern Daily FC — single place to point the frontend at the realm.
//
// The realm is NOT deployed yet. REALM_PATH below is the placeholder
// agreed for the second Gnome Tavern entry; change it here (only here)
// when the real realm lands. Until then qeval reads fail cleanly and the
// UI runs in clearly-labelled preview mode with simulated data — it
// never fakes a wallet connection or an on-chain result.
//
// Realm API (realm/taverndailyfc/README.md + taverndailyfc.gno — the
// realm is the source of truth; wrappers/parsers live in gno.js):
//
//   Writes (Adena /vm.m_call, all args strings; `cur realm` is implicit):
//     CreateTeam(name, logo)              logo = template id 0..11;
//                                         mints the starter squad too,
//                                         returns starter card ids (csv)
//     SetLogo(logo)                       name is immutable
//     CommitDaily(commitment)             hex sha256, see gno.js commitOf
//     RevealDaily(secret)                 returns "cardId" or
//                                         "cardId,coachId" (streak-7)
//     ExpireDaily(owner)                  from commit day + 2
//     SaveGhostTeam(gk, df, mf1, mf2, fw, coach)   returns ghost version
//     StartGhostBattle(ghostOwner, gk, df, mf1, mf2, fw, coach,
//                      commitment)        returns battle id
//     RevealGhostBattle(battleId, secret) realm recomputes the final
//                                         result; returns battle JSON
//     ExpireGhostBattle(battleId)         after the reveal deadline
//     UpgradePlayer(cardId)               10 x level soulbound points,
//                                         players only; returns new level
//     TransferCard(...)                   always panics (soulbound)
//
//   Reads (vm/qeval, JSON strings unless noted):
//     CommitOf(secret)      commitment hash (see gno.js: never send a
//                           real secret to RPC before reveal — the app
//                           computes locally and only self-tests the
//                           scheme against CommitOf with a dummy)
//     GetPlayer(addr)       team/points/streak/daily/ghost status;
//                           panics when the address has no team
//     GetCard(id)           one card
//     GetCards(addr, offset, limit)   page of cards (limit <= 100)
//     GetGhost(addr)        ghost snapshot or "null"
//     ListGhosts(offset, limit)       teams with a ghost (no ratings;
//                                     enrich via GetGhost per owner)
//     GetBattle(id)         battle incl. round events after settlement
//     PointsOf(addr) int · TeamNameOwner(name) string ("" = free)
//     UpgradeCost(cardId) int (-1 at cap) · BattleCount/CardCount/
//     TeamCount int · Config() JSON · Render(path)

export const REALM_PATH =
  'gno.land/r/g1x65zaklt0cw4peqak855d2hrhql9n4lf9zy3vk/taverndailyfc';
export const CHAIN_ID = 'onyx-1';
export const CHAIN_NAME = 'Onyx Testnet';
export const RPC_URL = 'https://rpc.onyx.testnets.gno.land:443';
export const EXPLORER_TX =
  'https://onyx.testnets.gno.land/transactions/details?txhash=';
export const FAUCET_URL = 'https://faucet.gno.land/';

export const GITHUB_URL = 'https://github.com/Beny25/tavern-daily-fc';
export const X_URL = 'https://x.com/alidepok1';

// Game constants mirrored from the realm (realm Config() is canonical).
export const RARITIES = ['Common', 'Rare', 'Epic', 'Legendary'];
export const RARITY_ODDS = '60 / 28 / 10 / 2';
// Realm position ids: GK 0, DF 1, MF 2, FW 3, Coach 4.
export const POSITIONS = ['GK', 'DF', 'MF', 'FW', 'COACH'];
export const POSITION_IDS = { GK: 0, DF: 1, MF: 2, FW: 3, COACH: 4 };
export const SLOTS = [
  { key: 'gk', pos: 'GK', label: 'Goalkeeper' },
  { key: 'df', pos: 'DF', label: 'Defender' },
  { key: 'mf1', pos: 'MF', label: 'Midfielder' },
  { key: 'mf2', pos: 'MF', label: 'Midfielder' },
  { key: 'fw', pos: 'FW', label: 'Forward' },
  { key: 'coach', pos: 'COACH', label: 'Coach' },
];
export const POINTS = {
  win: 10, draw: 3, lose: 0,
  pairDailyCap: 30, // max points per attacker/ghost pair per UTC day
  upgradeCostPerLevel: 10, // UpgradePlayer costs 10 x current level
  maxLevel: 10,
};
// Coach styles (realm StyleBalanced/Counter/Possession/ParkTheBus):
// transparent trade-offs, no strictly-best coach.
export const COACH_STYLES = [
  { name: 'Balanced', atk: 3, def: 3, poss: 3 },
  { name: 'Counter-Attack', atk: 10, def: -6, poss: -4 },
  { name: 'Possession', atk: -4, def: 2, poss: 10 },
  { name: 'Park the Bus', atk: -8, def: 10, poss: -2 },
];
// Logo template ids 0..11 on-chain; the art/glyph lives in the frontend.
export const LOGO_TEMPLATES = [
  { id: 0, label: 'Shield', glyph: '◆' },
  { id: 1, label: 'Ball', glyph: '●' },
  { id: 2, label: 'Tavern', glyph: '▲' },
  { id: 3, label: 'Hood', glyph: '◐' },
  { id: 4, label: 'Star', glyph: '★' },
  { id: 5, label: 'Boot', glyph: '■' },
  { id: 6, label: 'Crown', glyph: '♛' },
  { id: 7, label: 'Flag', glyph: '⚑' },
  { id: 8, label: 'Moon', glyph: '☾' },
  { id: 9, label: 'Knight', glyph: '♞' },
  { id: 10, label: 'Flower', glyph: '✿' },
  { id: 11, label: 'Spark', glyph: '✦' },
];
