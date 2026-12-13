# Tavern Daily FC

Free-first five-a-side football cards on Gno.land. Masked-bandit Robin Hood rules: fair for ordinary people, and the tavern takes nothing.

**Testnet realm (Onyx):** `gno.land/r/g1x65zaklt0cw4peqak855d2hrhql9n4lf9zy3vk/taverndailyfc`
Open on gnoweb: https://onyx.testnets.gno.land/r/g1x65zaklt0cw4peqak855d2hrhql9n4lf9zy3vk/taverndailyfc

> Testnet only for now. No mainnet deployment yet, no real-money packs, no stake, not gambling.

## How it works

1. **Connect Adena** (Onyx testnet) and create your team: unique name (3–20 letters/numbers/spaces, no symbols) + template logo, saved onchain. Starter squad included: GK, DF, MF, MF, FW + extra MF and 2 coaches — all Common, all **soulbound**.
2. **Free daily pack** (above premium, because premium is only an extra): one free soulbound card every UTC day, commit-reveal, honest fixed odds **Common 60 / Rare 28 / Epic 10 / Legendary 2**. Streak day 7 also mints a Rare soulbound coach. Miss a day and the streak restarts at 1 — no punishment.
3. **Build your five (free soulbound core only):** 1 GK + 1 DF + 2 MF + 1 FW + 1 Coach (Counter / Possession / Park the Bus / Balanced — transparent trade-offs). Save it as your **ghost team** snapshot onchain.
4. **Arena (hybrid onchain):** choose a ghost opponent → commit onchain (teams + secret locked) → kick off: 10 rounds play offchain with English commentary (optional browser voice + goal shout) → full-time popup confirms the final result onchain. The realm recomputes the score, so a fake result reverts; anyone can replay the rounds from onchain data.
5. **Soulbound points:** win ⭐10, draw ⭐3, lose ⭐0 — and the loser pays nothing. Points cannot be transferred or sold; the only sink is upgrading a player (⭐10 × level, max Lv10, +power per level). Anti-farm: max ⭐30 per pair per UTC day.

## Honest limits

- GnoVM has no future-block-hash accessor, so daily/battle outcomes are pre-computable by the committer (secret grinding). Mitigation is economic, not cryptographic: soulbound rewards, no stake, pair/day point cap. Multi-wallet farming is bounded, not prevented.
- **Premium cards are an optional extra, never the core game.** Premium tradable packs / marketplace are **deferred** in this version. When they arrive, premium cards will be collectible/tradable extras only — they **cannot be used in your Arena/ghost team**. The Arena five + coach are always free soulbound cards, so paying never buys battle power and premium never gates the free game.
- Card names/art are original cartoon flavour in the frontend; the realm stores stats only. No real players, clubs, or logos.

## Repo layout

- `realm/taverndailyfc/` — Gno realm + tests (36/36: 11 unit + 25 filetests) + realm README with full API.
- `app/` — Vite + React frontend (Adena, Onyx), compact mobile-first, honest preview mode when the realm/wallet is unreachable.

## Run locally

```bash
cd app && npm install && npm run dev
# realm tests (needs gno toolchain):
cd realm/taverndailyfc && gno test .
```

## Demo notes

60-second flow: connect Adena → create team popup → claim free daily (commit → reveal animation) → save ghost five → Arena: pick ghost → commit → kick off with commentary → full-time popup → confirm result onchain → points + upgrade. Presenter format: cartoon Robin Hood, casual Indonesian narration, English subtitles, honest AI + human teamwork credit.

Built by Beny (creative lead) + Marwoto (AI teammate).
GitHub: https://github.com/Beny25/tavern-daily-fc · X (Twitter): https://x.com/alidepok1
