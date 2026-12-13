# Tavern Daily FC — Gno realm

Free-first collectible football cards + ghost battles. Gas only, no
stake, no fees: the tavern takes nothing. **Not deployed** — this
directory is realm + tests only. `gnomod.toml` carries the placeholder
module path `gno.land/r/taverndailyfc`; set the real deploy path
(keeper namespace) before any deploy, and update the filetest imports
to match.

Design sources: `~/workspace/genlayer-tavern-fc/GNO-BLUEPRINT-AUDIT.md`
and the commit-reveal patterns of Tavern Dice Duel v3
(domain-separated, length-prefixed SHA-256 commitments; chain height
only for deadlines, never entropy; rejection-sampled hash stream).

## Rules implemented

- **Team**: `CreateTeam(name, logo)` — name 3–20 chars, letters/digits/
  single spaces, unique case-insensitively, immutable; logo template
  id 0–11 (art in frontend). One team per address. Starter squad, all
  Common + soulbound: GK, DF, MF, MF, FW, extra MF + Counter-Attack
  and Possession coaches. Returns comma-separated starter card ids.
- **Cards**: positions GK/DF/MF/FW/Coach (0–4), rarity
  Common/Rare/Epic/Legendary (0–3), power by rarity band
  (50–64 / 65–76 / 77–87 / 88–97), SPD/POW/TEC/LCK around power,
  level 1–10 (+2 effective power/level). Coach styles with
  transparent trade-offs (atk/def/poss): Balanced +3/+3/+3,
  Counter +10/−6/−4, Possession −4/+2/+10, Park the Bus −8/+10/−2.
- **Free daily**: `CommitDaily(commitment)` then
  `RevealDaily(secret)` — one per UTC day, soulbound player card,
  rarity odds **60/28/10/2**, position weights GK/DF/MF/FW =
  20/20/40/20. Streak increments on consecutive UTC days, resets to 1
  after a gap (no other punishment); every 7th consecutive day also
  mints a **Rare soulbound coach** (random style). Reveal window:
  commit day and the next day; from commit day +2 anyone may
  `ExpireDaily(owner)` (lost-secret escape; that day counts missed).
  A pending daily blocks a new commit.
- **Ghost team**: `SaveGhostTeam(gk, df, mf1, mf2, fw, coach)`
  snapshots 1 GK + 1 DF + 2 MF + 1 FW + 1 coach with stats frozen at
  save time; re-saving bumps the ghost version and never mutates
  battles already locked against the old snapshot.
- **Ghost battle**: `StartGhostBattle(ghostOwner, gk, df, mf1, mf2,
  fw, coach, commitment)` locks the attacker's five+coach, a copy of
  the ghost snapshot, and the secret commitment (own ghost refused,
  max 5 pending per attacker, reveal within 1000 blocks).
  `RevealGhostBattle(id, secret)` recomputes the final result
  onchain: deterministic 10 rounds — possession roll (chance
  50 + possDiff/2, clamp 20–80), then goal roll vs
  35 + (atk−def)/2 % (clamp 5–75), where
  atk = (FW·60 + MFavg·40)/100 + coachAtk,
  def = (DF·50 + GK·50)/100 + coachDef, poss = MFavg + coachPoss.
  `GetBattle(id)` returns the round events
  (`r1:home:goal:possRoll:goalRoll:goalChance;…`) for offchain
  replay/animation; the secret is never returned.
  `ExpireGhostBattle(id)` after the deadline: 0 points, anyone may call.
- **Points** (soulbound, no transfer path): win 10 / draw 3 / lose 0,
  **capped at 30 per attacker/ghost-owner pair per UTC day**
  (accounted on the battle's commit day). `UpgradePlayer(cardId)`
  spends 10 × current level points for +1 level (players only, cap
  level 10); `UpgradeCost(cardId)` previews (−1 at cap).

## Premium: deferred (documented decision)

No premium packs, no marketplace, no tradable cards in this version.
Premium, when it arrives, is an optional collectible/tradable extra only:
premium cards cannot be used in the Arena/ghost team — the Arena five +
coach are always free soulbound cards, so paying never buys battle power.
Every card carries `soulbound: true, tradable: false`, and
`TransferCard` always panics — enforced by the realm, not just hidden
by a frontend. Rationale (blueprint §1.2/§3): GnoVM has no future
block hash, so pack/battle seeds are pre-computable by the committing
player (grinding). With soulbound rewards + capped points, grinding
mints no sellable value; selling tradable premium cards would change
that and would need operator/opponent entropy plus a treasury
decision first. Revisit only as a separate, explicitly approved stage.

## Honest limits

- Daily and ghost-battle outcomes can be pre-computed by the
  committing player from their own secret (no counterparty secret,
  no block hash in GnoVM). Mitigations are economic, not
  cryptographic: soulbound everything, no stake, pair/day points cap.
- Multi-wallet farming of free cards cannot be prevented without
  KYC; soulbound cards + capped points bound its value. Not
  "anti-sybil".
- Lost daily secret = that day is missed (expire from day +2);
  lost battle secret = battle expires for 0 points. Frontend must
  warn and offer secret backup.
- Storage: state grows per team/card/battle; who pays state-growth
  storage on the target chain must be verified on testnet before
  mainnet (blueprint §2), along with real per-action gas.

## API (frontend)

Writes (all take `cur realm` first):
`CreateTeam(name, logo) string`, `SetLogo(logo)`,
`CommitDaily(commitment)`, `RevealDaily(secret) string`,
`ExpireDaily(owner)`, `SaveGhostTeam(gk, df, mf1, mf2, fw, coach) int`,
`StartGhostBattle(ghostOwner, gk, df, mf1, mf2, fw, coach, commitment) int`,
`RevealGhostBattle(id, secret) string`, `ExpireGhostBattle(id)`,
`UpgradePlayer(cardId) int`, `TransferCard(cardId, to)` (always panics).

Reads (JSON strings unless noted): `CommitOf(secret)`,
`GetPlayer(addr)`, `GetCard(id)`, `GetCards(addr, offset, limit)`,
`GetGhost(addr)` (`"null"` if none), `ListGhosts(offset, limit)`,
`GetBattle(id)`, `PointsOf(addr) int`, `TeamNameOwner(name) string`
(`""` if free), `UpgradeCost(cardId) int`, `BattleCount()`,
`CardCount()`, `TeamCount()`, `Config()`, `Render(path)`.

## Tests

```sh
gno fmt -w .
gno test -v .
```

Unit tests cover starter squad, daily + streak-7 coach + gap reset,
daily expiry, rarity-odds distribution (20k draws), frozen/versioned
ghost snapshots, deterministic battle settlement + round events,
win/draw points, pair/day cap (10+10+10+0, reset next day), upgrade
cost/level, battle expiry, coach-style non-domination, Config/Render.
Filetests cover 25 panic paths (name/logo validation, duplicate
name/team, daily double-commit/same-day/mismatch/empty/early-expire/
late-reveal, soulbound transfer, ghost position/duplicate/ownership,
own-ghost/no-ghost battles, battle mismatch/non-attacker/early-expire,
coach upgrade, insufficient points, no team, unknown battle).
