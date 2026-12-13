# Tavern Daily FC — frontend

Vite + React, compact mobile-first. Onyx testnet, Adena wallet.
Frontend only: no realm deploy, no site deploy from this folder yet.
Realm source + API: `../realm/taverndailyfc/` (README + `.gno`).

```bash
npm install
npm run dev     # /api/rpc proxied to Onyx RPC by vite.config.js
npm run build
```

## How it works

- **Reads** — `vm/qeval` over JSON-RPC (`/api/rpc` proxy, direct RPC
  fallback), same pattern as Tavern Dice Duel's `src/gno.js`. Realm
  reads return JSON strings; parsers in `src/gno.js` normalize them
  (`GetPlayer`, `GetCards` paged at 100, `GetGhost`, `ListGhosts`
  enriched per-owner via `GetGhost` for ratings, `GetBattle`).
  `GetPlayer` panics for a team-less address, so liveness is probed
  with `Config()`/`ListGhosts()` first — "realm live, no team" is
  real state (create-team popup), never confused with preview mode.
- **Writes** — Adena `DoContract` with `/vm.m_call` messages, funnelled
  through one generic `callRealm` in `src/gno.js`:
  `CreateTeam(name, logo 0..11)` (mints the starter squad, returns
  card ids), `SetLogo`, `CommitDaily`/`RevealDaily` (returns
  `cardId` or `cardId,coachId` on streak-7), `ExpireDaily`,
  `SaveGhostTeam(gk, df, mf1, mf2, fw, coach)` (returns ghost
  version), `StartGhostBattle(ghostOwner, gk, df, mf1, mf2, fw,
  coach, commitment)` (returns battle id),
  `RevealGhostBattle(id, secret)` (final confirm; returns settled
  battle JSON), `ExpireGhostBattle`, `UpgradePlayer(cardId)`
  (10 × level points, players only). Missing deliver-tx return data
  falls back to re-reading state (`GetBattle`, card diff, battle-id
  scan via `BattleCount`).
- **Realm path** — placeholder
  `gno.land/r/g1x65zaklt0cw4peqak855d2hrhql9n4lf9zy3vk/taverndailyfc`,
  configured in `src/config.js` only. Until the realm is deployed,
  qeval reads fail cleanly and the UI runs in clearly-labelled
  **preview mode** (simulated team/cards/ghosts, local-only daily,
  battle, upgrade and ghost-save flow with realm odds/formulas). It
  never fakes a wallet connection or an on-chain result; preview
  actions say "simulated" and live-only actions explain instead of
  pretending to send.
- **Daily first, premium deferred** — the daily free card panel sits
  above a disabled premium-packs panel. Premium/marketplace come later
  and never gate the free game (realm enforces soulbound-only:
  `TransferCard` always panics).
- **Arena** — pick a ghost → `StartGhostBattle` locks both teams and
  a secret seed hash on-chain → the app fetches the locked snapshots
  via `GetBattle` and plays the 10 rounds locally with
  `simulateRealmBattle` (`src/game.js`), a byte-exact port of the
  realm's `simulate()` (SHA-256 stream, snapshot fingerprints,
  ATK/DEF/POSS formulas), EN/ID commentary → full-time popup →
  **Confirm final result** = `RevealGhostBattle`: the realm
  recomputes the same rounds, settles the score and awards points
  (win 10 / draw 3 / lose 0, capped 30 per pair/day); the settled
  `GetBattle` JSON is shown as the record. A committed-but-unrevealed
  battle can be resumed from the Arena tab after a refresh.
- **Secrets** — daily/battle secrets are saved to localStorage
  *before* the commit transaction broadcasts (Dice Duel rule), with a
  copy-backup button; a lost daily secret expires from commit day +2,
  a lost battle secret expires after 1000 blocks. Commitments are
  computed locally, byte-identical to the realm's `commit()`; the
  scheme is self-tested against the realm's `CommitOf` read with a
  dummy secret only — a real secret is never sent to an RPC node
  before reveal.
- **Cards** — realm cards carry stats only (position/rarity/style/
  power/SPD/POW/TEC/LCK/level); display names are deterministic
  frontend flavour derived from the card id. Coach styles show their
  transparent ATK/DEF/POSS trade-offs.

Hero/OG art reused from `arc-studio-tavern-fc-review/public/`.
Footer: GitHub `Beny25/tavern-daily-fc`, X `@alidepok1`.
