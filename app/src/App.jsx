import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  REALM_PATH, CHAIN_NAME, EXPLORER_TX, FAUCET_URL, GITHUB_URL, X_URL,
  RARITIES, RARITY_ODDS, POSITIONS, SLOTS, POINTS, LOGO_TEMPLATES,
  COACH_STYLES,
} from './config.js';
import * as gno from './gno.js';
import {
  teamRatings, snapshotFromLineup, simulateRealmBattle, eventsFromRounds,
  upgradeCostFor, PREVIEW_TEAM, PREVIEW_CARDS, PREVIEW_GHOSTS,
  previewDailyCards,
} from './game.js';

const logoGlyph = (id) =>
  LOGO_TEMPLATES.find((l) => l.id === id)?.glyph || '◆';
const todayKey = () => new Date().toISOString().slice(0, 10);
const yesterdayKey = () =>
  new Date(Date.now() - 86400000).toISOString().slice(0, 10);
const signed = (n) => (n >= 0 ? `+${n}` : `${n}`);

function CardView({ card, selected, onClick, footer }) {
  const style = COACH_STYLES[card.style] || COACH_STYLES[0];
  return (
    <div
      className={`card r${card.rarity}${selected ? ' sel' : ''}${onClick ? ' tap' : ''}`}
      onClick={onClick}
      role={onClick ? 'button' : undefined}
    >
      <div className="card-top">
        <span className="pos">{card.pos}</span>
        <span className="rarity">{RARITIES[card.rarity]}</span>
        <span className="lvl">Lv{card.level}</span>
      </div>
      <div className="avatar" aria-hidden="true">
        {card.name.split(' ').map((w) => w[0]).slice(0, 2).join('')}
      </div>
      <div className="card-name">{card.name}</div>
      <div className="stats">
        <span title={card.level > 1 ? `Base ${card.power} + level bonus` : 'Power'}>
          PWR <b>{card.effectivePower}</b>
        </span>
        <span>SPD <b>{card.spd}</b></span>
        <span>TEC <b>{card.tec}</b></span>
      </div>
      <div className="stats">
        <span>POW <b>{card.pow}</b></span>
        <span>LCK <b>{card.lck}</b></span>
        <span>{card.pos === 'COACH' ? style.name : card.source}</span>
      </div>
      {card.pos === 'COACH' && (
        <div className="card-foot">
          ATK {signed(style.atk)} · DEF {signed(style.def)} · POSS {signed(style.poss)}
        </div>
      )}
      <div className="card-foot">
        #{card.id} · {card.soulbound ? 'Soulbound · free' : 'Tradable'}
        {card.preview ? ' · preview' : ''}
      </div>
      {footer}
    </div>
  );
}

export default function App() {
  const [tab, setTab] = useState('daily');
  const [addr, setAddr] = useState('');
  const [ugnot, setUgnot] = useState(null);
  const [realmLive, setRealmLive] = useState(null); // null=unknown
  const [team, setTeam] = useState(null); // on-chain team (GetPlayer)
  const [previewTeam, setPreviewTeam] = useState(null); // simulated only
  const [cards, setCards] = useState([]);
  const [daily, setDaily] = useState({ state: 'none', streak: PREVIEW_TEAM.streak });
  const [points, setPoints] = useState(PREVIEW_TEAM.points);
  const [ghosts, setGhosts] = useState([]);
  const [ownGhost, setOwnGhost] = useState(null); // saved ghost snapshot
  const [formation, setFormation] = useState({}); // slotKey -> cardId
  const [busy, setBusy] = useState('');
  const [notice, setNotice] = useState(null); // {kind, text, hash}
  const [showTeamPopup, setShowTeamPopup] = useState(false);
  const [teamName, setTeamName] = useState('');
  const [teamLogo, setTeamLogo] = useState(3);
  const [nameTaken, setNameTaken] = useState(false);
  const [filter, setFilter] = useState('ALL');
  const [pickSlot, setPickSlot] = useState(null);
  const [revealed, setRevealed] = useState([]); // cards from last reveal
  const [lang, setLang] = useState('en'); // commentary language
  const [battle, setBattle] = useState(null);
  const [pendingBattle, setPendingBattle] = useState(null); // resumable
  const timers = useRef([]);

  const preview = !addr || realmLive === false;
  const shownTeam = team || previewTeam || PREVIEW_TEAM;
  const shownCards = cards.length ? cards : PREVIEW_CARDS;
  const shownGhosts = realmLive ? ghosts : PREVIEW_GHOSTS;
  const streak = daily.streak || 0;

  const say = (kind, text, hash) => setNotice({ kind, text, hash });
  const fail = (e) => say('err', String(e?.message || e).slice(0, 300));

  const autoFormation = useCallback((list) => {
    const used = new Set();
    const f = {};
    for (const slot of SLOTS) {
      const c = list
        .filter((x) => x.pos === slot.pos && !used.has(x.id))
        .sort((a, b) => b.effectivePower - a.effectivePower)[0];
      if (c) { f[slot.key] = c.id; used.add(c.id); }
    }
    return f;
  }, []);

  const refresh = useCallback(async (address) => {
    if (!address) return;
    try {
      const p = await gno.loadPlayer(address);
      setRealmLive(true);
      setTeam(p.team);
      setCards(p.cards);
      setDaily(p.daily);
      setPoints(p.points);
      setOwnGhost(p.ghost);
      if (p.ghost) {
        const f = {};
        SLOTS.forEach((s) => { if (p.ghost[s.key]?.cardId) f[s.key] = p.ghost[s.key].cardId; });
        setFormation(f);
      } else {
        setFormation(autoFormation(p.cards));
      }
      if (!p.team) setShowTeamPopup(true);
      const pending = gno.loadPendingBattle(address);
      setPendingBattle(
        pending && gno.loadSecret('battle', address) ? pending : null,
      );
      gno.listGhosts(0, 20).then(setGhosts).catch(() => {});
      gno.verifyCommitScheme().then((ok) => {
        if (!ok) {
          say('err', 'Commitment scheme mismatch with the realm — commits are blocked to protect your secrets. Please report this.');
        }
      }).catch(() => {});
    } catch {
      // Realm not deployed yet (placeholder path) or RPC down: preview
      // mode with simulated data, clearly labelled. Never fake state.
      setRealmLive(false);
      setFormation((f) => (Object.keys(f).length ? f : autoFormation(PREVIEW_CARDS)));
    }
    gno.getAccount(address).then((a) => setUgnot(a?.ugnot ?? null)).catch(() => {});
  }, [autoFormation]);

  useEffect(() => {
    setFormation(autoFormation(PREVIEW_CARDS));
    // Probe the realm once so the banner is honest even before connect.
    gno.listGhosts(0, 20)
      .then((g) => { setRealmLive(true); setGhosts(g); })
      .catch(() => setRealmLive(false));
    return () => timers.current.forEach(clearTimeout);
  }, [autoFormation]);

  async function connect() {
    setBusy('connect');
    try {
      const address = await gno.connectAdena();
      setAddr(address);
      say('ok', `Connected ${gno.shortAddr(address)} on ${CHAIN_NAME}.`);
      await refresh(address);
    } catch (e) { fail(e); } finally { setBusy(''); }
  }

  function disconnect() {
    setAddr(''); setTeam(null); setPreviewTeam(null); setCards([]);
    setUgnot(null); setOwnGhost(null); setPendingBattle(null);
    setDaily({ state: 'none', streak: PREVIEW_TEAM.streak });
    setPoints(PREVIEW_TEAM.points);
    setFormation(autoFormation(PREVIEW_CARDS));
    say('ok', 'Disconnected locally. Your team and cards stay on-chain.');
  }

  // Wrap a live write: preview mode explains instead of pretending.
  // `after(res)` may return the success message text.
  async function write(label, fn, after) {
    if (!addr) { say('err', 'Connect Adena first — preview mode cannot send transactions.'); return null; }
    if (realmLive === false) {
      say('err', 'Realm is not live yet on Onyx, so this transaction cannot be sent. Preview only for now.');
      return null;
    }
    setBusy(label);
    try {
      const res = await fn();
      const text = after ? await after(res) : null;
      say('ok', text || `${label} confirmed.`, res?.hash);
      await refresh(addr);
      return res;
    } catch (e) { fail(e); return null; } finally { setBusy(''); }
  }

  // Commitments are computed locally (byte-identical to the realm);
  // the scheme is self-tested against CommitOf with a dummy secret.
  // A real secret is never sent to RPC before reveal.
  async function checkedCommitment(secret) {
    try {
      const ok = await gno.verifyCommitScheme();
      if (!ok) throw new Error('Commitment scheme mismatch with realm — not committing.');
    } catch (e) {
      if (/mismatch/.test(String(e?.message))) throw e;
      // RPC flake on the self-test: local formula is realm-identical.
    }
    return gno.commitOf(secret);
  }

  async function copySecret(kind) {
    const secret = gno.loadSecret(kind, preview ? 'preview' : addr);
    if (!secret) { say('err', 'No secret stored on this device.'); return; }
    try {
      await navigator.clipboard.writeText(secret);
      say('ok', 'Secret copied. Keep it private — anyone with it can reveal for you, and losing it loses the card/battle.');
    } catch {
      say('err', 'Copy failed — your browser blocked clipboard access.');
    }
  }

  // ---- Team popup: CreateTeam (mints starter squad) / SetLogo ----
  const nameValid =
    teamName.length >= 3 && teamName.length <= 20 &&
    /^[A-Za-z0-9]+( [A-Za-z0-9]+)*$/.test(teamName);

  useEffect(() => {
    if (!showTeamPopup || !realmLive || team || !nameValid) {
      setNameTaken(false);
      return undefined;
    }
    const t = setTimeout(() => {
      gno.teamNameOwner(teamName)
        .then((owner) => setNameTaken(!!owner && owner !== addr))
        .catch(() => setNameTaken(false));
    }, 400);
    return () => clearTimeout(t);
  }, [showTeamPopup, realmLive, team, nameValid, teamName, addr]);

  function openTeamPopup() {
    setTeamLogo(shownTeam.logo ?? 3);
    setShowTeamPopup(true);
  }

  async function submitTeam() {
    if (team) { // SetLogo: name is immutable on-chain
      const res = await write('SetLogo', () => gno.setLogo(addr, teamLogo),
        () => 'Logo updated on-chain.');
      if (res) setShowTeamPopup(false);
      return;
    }
    if (!nameValid || nameTaken) return;
    if (preview) {
      const starter = PREVIEW_CARDS.slice(0, 8);
      setPreviewTeam({
        ...PREVIEW_TEAM, name: teamName, logo: teamLogo, points: 0,
        streak: 0, wins: 0, draws: 0, losses: 0, hasGhost: false,
        ghostVersion: 0, cardCount: starter.length,
      });
      setCards(starter);
      setPoints(0);
      setDaily({ state: 'none', streak: 0 });
      setOwnGhost(null);
      setFormation(autoFormation(starter));
      setShowTeamPopup(false);
      say('ok', `Preview team "${teamName}" created locally with a simulated starter squad — nothing is on-chain yet.`);
      return;
    }
    const res = await write('CreateTeam',
      () => gno.createTeam(addr, teamName, teamLogo),
      (r) => {
        const ids = gno.parseReturnedIds(r.retText);
        return ids.length
          ? `Team created — starter squad minted (${ids.length} soulbound cards incl. 2 coaches).`
          : 'Team created — starter squad minted.';
      });
    if (res) setShowTeamPopup(false);
  }

  // ---- Daily commit / reveal / expire ----
  const dailySecret = gno.loadSecret('daily', preview ? 'preview' : addr);

  async function commitDaily() {
    if (!preview && !team) { openTeamPopup(); return; }
    const secret = gno.newSecret();
    if (preview) {
      gno.saveSecret('daily', 'preview', secret);
      setDaily((d) => ({ ...d, state: 'committed' }));
      say('ok', 'Preview commitment saved locally. On-chain this locks your daily card before reveal.');
      return;
    }
    const commitment = await checkedCommitment(secret);
    gno.saveSecret('daily', addr, secret); // before broadcast, always
    await write('CommitDaily', () => gno.commitDaily(addr, commitment),
      () => 'Daily committed. Reveal today or tomorrow (UTC) — back up your secret below.');
  }

  async function revealDaily() {
    if (preview) {
      const secret = gno.loadSecret('daily', 'preview') || gno.newSecret();
      const last = localStorage.getItem('tdfc-preview-last-daily');
      const newStreak = !last || last === yesterdayKey() ? streak + 1 : 1;
      const minted = previewDailyCards(secret, newStreak);
      setCards((c) => [...(c.length ? c : PREVIEW_CARDS), ...minted]);
      setDaily({ state: 'claimed', streak: newStreak });
      setRevealed(minted);
      gno.clearSecret('daily', 'preview');
      localStorage.setItem('tdfc-preview-last-daily', todayKey());
      say('ok', minted.length > 1
        ? 'Preview reveal (simulated): daily card + streak-7 Rare coach!'
        : 'Preview card revealed (simulated). On-chain the realm mints your soulbound card here.');
      return;
    }
    const secret = gno.loadSecret('daily', addr);
    if (!secret) {
      say('err', 'No daily secret on this device — it was committed from another browser. Restore the secret or expire the daily from commit day +2.');
      return;
    }
    const beforeIds = new Set(cards.map((c) => c.id));
    await write('RevealDaily', () => gno.revealDaily(addr, secret), async (res) => {
      gno.clearSecret('daily', addr);
      let ids = gno.parseReturnedIds(res.retText);
      let minted = [];
      if (ids.length) {
        minted = (await Promise.all(
          ids.map((id) => gno.getCard(id).catch(() => null)),
        )).filter(Boolean);
      }
      if (!minted.length) { // wallet omitted return data: diff the collection
        const now = await gno.getCards(addr).catch(() => []);
        minted = now.filter((c) => !beforeIds.has(c.id));
        ids = minted.map((c) => c.id);
      }
      if (minted.length) setRevealed(minted);
      return minted.length > 1
        ? 'Daily revealed — plus a streak-7 Rare coach! Both soulbound.'
        : 'Daily card minted to your collection (soulbound).';
    });
  }

  async function expireDaily() {
    if (preview) {
      gno.clearSecret('daily', 'preview');
      setDaily((d) => ({ ...d, state: 'none' }));
      say('ok', 'Preview daily cleared locally.');
      return;
    }
    await write('ExpireDaily', () => gno.expireDaily(addr, addr), () => {
      gno.clearSecret('daily', addr);
      return 'Pending daily expired. That day counts as missed — commit again today.';
    });
  }

  // ---- Formation / ghost ----
  const lineupBySlot = {};
  for (const s of SLOTS) {
    lineupBySlot[s.key] = shownCards.find((c) => c.id === formation[s.key]) || null;
  }
  const lineupComplete = SLOTS.every((s) => formation[s.key]);
  const homeSnapshot = snapshotFromLineup(lineupBySlot, shownTeam.name, shownTeam.logo);
  const ratings = teamRatings(homeSnapshot);

  function pickForSlot(card) {
    if (!pickSlot) return;
    setFormation((f) => {
      const next = { ...f };
      for (const k of Object.keys(next)) if (next[k] === card.id) delete next[k];
      next[pickSlot] = card.id;
      return next;
    });
    setPickSlot(null);
  }

  async function saveGhost() {
    if (!lineupComplete) { say('err', 'Pick all 5 players + coach first.'); return; }
    if (preview) {
      const version = (ownGhost?.version || 0) + 1;
      setOwnGhost({ ...homeSnapshot, version });
      say('ok', `Preview ghost saved locally (v${version}, simulated). On-chain SaveGhostTeam freezes these stats for challengers.`);
      return;
    }
    if (!team) { openTeamPopup(); return; }
    await write('SaveGhostTeam', () => gno.saveGhostTeam(addr, formation),
      (res) => {
        const v = gno.parseReturnedInt(res.retText);
        return v
          ? `Ghost team saved on-chain (v${v}) — stats frozen for challengers.`
          : 'Ghost team saved on-chain — stats frozen for challengers.';
      });
  }

  // ---- Upgrade ----
  async function upgrade(card) {
    const cost = upgradeCostFor(card);
    if (cost == null || cost < 0) return;
    if (preview) {
      if (points < cost) { say('err', `Need ${cost} pts — win ghost battles first (preview).`); return; }
      setCards((list) => (list.length ? list : PREVIEW_CARDS).map((c) =>
        c.id === card.id
          ? { ...c, level: c.level + 1, effectivePower: c.effectivePower + 2 }
          : c));
      setPoints((p) => p - cost);
      say('ok', `Preview upgrade (simulated): ${card.name} is now Lv${card.level + 1}. On-chain UpgradePlayer spends ${cost} soulbound pts.`);
      return;
    }
    await write('UpgradePlayer', () => gno.upgradePlayer(addr, card.id),
      (res) => {
        const lvl = gno.parseReturnedInt(res.retText);
        return `${card.name} upgraded to Lv${lvl ?? card.level + 1} for ${cost} pts.`;
      });
  }

  // ---- Arena ghost battle ----
  function startBattle(ghost) {
    timers.current.forEach(clearTimeout);
    setBattle({
      ghost, phase: 'commit', secret: null, battleId: null,
      result: null, shown: 0, settled: null, deadline: 0, height: 0,
    });
    setTab('arena');
  }

  async function commitBattle() {
    if (!battle) return;
    if (!lineupComplete) {
      say('err', 'Your lineup is incomplete — pick 5 players + coach on the Team tab first.');
      return;
    }
    if (!preview && !team) { openTeamPopup(); return; }
    const secret = gno.newSecret();
    if (preview) {
      const result = await simulateRealmBattle({
        secret, attacker: 'preview', ghostOwner: battle.ghost.owner,
        battleId: 0, home: homeSnapshot, away: battle.ghost.snapshot,
      });
      setBattle((b) => ({ ...b, phase: 'ready', secret, result, battleId: 'preview' }));
      say('ok', 'Preview battle locked locally (simulated). Rounds use the exact realm formula — kickoff when ready.');
      return;
    }
    const commitment = await checkedCommitment(secret);
    gno.saveSecret('battle', addr, secret); // before broadcast, always
    const countBefore = await gno.battleCount().catch(() => 0);
    const ghostOwner = battle.ghost.owner;
    await write('StartGhostBattle',
      () => gno.startGhostBattle(addr, ghostOwner, formation, commitment),
      async (res) => {
        try {
          let battleId = gno.parseReturnedInt(res.retText);
          if (!battleId) {
            battleId = await gno.resolveBattleId(addr, ghostOwner, countBefore);
          }
          if (!battleId) {
            return 'Battle committed, but its id could not be read back — your secret is saved on this device; do not commit another battle against this ghost yet.';
          }
          gno.savePendingBattle(addr, {
            battleId, ghostOwner, ghostName: battle.ghost.name,
          });
          setPendingBattle({ battleId, ghostOwner, ghostName: battle.ghost.name });
          // Locked snapshots from the realm: playback is then exact.
          const locked = await gno.getBattle(battleId);
          const result = await simulateRealmBattle({
            secret, attacker: addr, ghostOwner, battleId,
            home: locked.home, away: locked.away,
          });
          const height = await gno.getHeight().catch(() => 0);
          setBattle((b) => ({
            ...b, phase: 'ready', secret, result, battleId,
            deadline: locked.deadline, height,
          }));
          return `Battle #${battleId} committed — both teams and the seed are locked on-chain. Reveal within 1000 blocks.`;
        } catch (e) {
          return `Battle committed, but reading it back failed (${String(e?.message || e).slice(0, 120)}). Your secret is saved — resume from the Arena tab.`;
        }
      });
  }

  async function resumeBattle() {
    if (!pendingBattle) return;
    const secret = gno.loadSecret('battle', addr);
    if (!secret) { say('err', 'Battle secret not found on this device.'); return; }
    setBusy('GetBattle');
    try {
      const locked = await gno.getBattle(pendingBattle.battleId);
      const ghost = {
        owner: locked.ghostOwner, name: locked.away.name,
        logo: locked.away.logo, snapshot: locked.away,
      };
      if (locked.status === 'settled') {
        setBattle({
          ghost, phase: 'done', secret, battleId: locked.id,
          result: {
            homeGoals: locked.homeGoals, awayGoals: locked.awayGoals,
            events: eventsFromRounds(locked.rounds, locked.home.name, locked.away.name),
          },
          shown: 99, settled: locked, deadline: locked.deadline, height: 0,
        });
        gno.clearSecret('battle', addr);
        gno.clearPendingBattle(addr);
        setPendingBattle(null);
        say('ok', `Battle #${locked.id} was already settled on-chain.`);
      } else if (locked.status === 'expired') {
        gno.clearSecret('battle', addr);
        gno.clearPendingBattle(addr);
        setPendingBattle(null);
        say('err', `Battle #${locked.id} expired unrevealed — 0 points, nothing else lost.`);
      } else {
        const result = await simulateRealmBattle({
          secret, attacker: addr, ghostOwner: locked.ghostOwner,
          battleId: locked.id, home: locked.home, away: locked.away,
        });
        const height = await gno.getHeight().catch(() => 0);
        setBattle({
          ghost, phase: 'ready', secret, battleId: locked.id, result,
          shown: 0, settled: null, deadline: locked.deadline, height,
        });
        say('ok', `Battle #${locked.id} resumed — kickoff when ready.`);
      }
      setTab('arena');
    } catch (e) { fail(e); } finally { setBusy(''); }
  }

  function kickoff() {
    if (!battle?.result) return;
    setBattle((b) => ({ ...b, phase: 'playing', shown: 0 }));
    battle.result.events.forEach((_, i) => {
      timers.current.push(setTimeout(() => {
        setBattle((b) => (b ? { ...b, shown: i + 1 } : b));
        if (i === battle.result.events.length - 1) {
          timers.current.push(setTimeout(() =>
            setBattle((b) => (b ? { ...b, phase: 'final' } : b)), 900));
        }
      }, 600 * (i + 1)));
    });
  }

  // Final confirm = RevealGhostBattle: the realm recomputes the same
  // rounds on-chain, awards points, and returns the settled battle.
  async function confirmBattle() {
    if (!battle?.result) return;
    const { homeGoals, awayGoals } = battle.result;
    if (preview) {
      const pts = homeGoals > awayGoals ? POINTS.win
        : homeGoals === awayGoals ? POINTS.draw : POINTS.lose;
      setPoints((p) => p + pts);
      setBattle((b) => ({
        ...b, phase: 'done',
        settled: { homeGoals, awayGoals, rawPoints: pts, pointsAwarded: pts },
      }));
      say('ok', `Preview result kept locally (+${pts} pts simulated). On-chain RevealGhostBattle settles this exact score and awards points (max ${POINTS.pairDailyCap}/pair/day).`);
      return;
    }
    const battleId = battle.battleId;
    const secret = battle.secret || gno.loadSecret('battle', addr);
    if (!battleId || !secret) {
      say('err', 'Battle id or secret missing on this device — cannot reveal.');
      return;
    }
    await write('RevealGhostBattle',
      () => gno.revealGhostBattle(addr, battleId, secret),
      async (res) => {
        let settled = gno.parseReturnedBattle(res.retText);
        if (!settled) settled = await gno.getBattle(battleId).catch(() => null);
        gno.clearSecret('battle', addr);
        gno.clearPendingBattle(addr);
        setPendingBattle(null);
        if (settled) {
          setBattle((b) => ({
            ...b, phase: 'done', settled, shown: 99,
            result: {
              homeGoals: settled.homeGoals, awayGoals: settled.awayGoals,
              events: eventsFromRounds(
                settled.rounds, settled.home.name, settled.away.name),
            },
          }));
          const capNote = settled.pointsAwarded < settled.rawPoints
            ? ` (pair/day cap ${POINTS.pairDailyCap} applied)`
            : '';
          return `Settled on-chain: ${settled.homeGoals}–${settled.awayGoals} · +${settled.pointsAwarded} pts${capNote}.`;
        }
        setBattle((b) => ({ ...b, phase: 'done' }));
        return 'Battle revealed and settled on-chain.';
      });
  }

  async function expireBattle() {
    if (!battle?.battleId || preview) return;
    const battleId = battle.battleId;
    await write('ExpireGhostBattle',
      () => gno.expireGhostBattle(addr, battleId),
      () => {
        gno.clearSecret('battle', addr);
        gno.clearPendingBattle(addr);
        setPendingBattle(null);
        setBattle(null);
        return `Battle #${battleId} expired — 0 points, nothing else lost.`;
      });
  }

  const filtered = useMemo(
    () => shownCards.filter((c) => filter === 'ALL' || c.pos === filter),
    [shownCards, filter],
  );
  const liveScore = battle?.result && battle.shown > 0
    ? battle.result.events[
      Math.min(battle.shown, battle.result.events.length) - 1].score
    : [0, 0];
  const expectedPts = battle?.result
    ? (battle.result.homeGoals > battle.result.awayGoals ? POINTS.win
      : battle.result.homeGoals === battle.result.awayGoals ? POINTS.draw : POINTS.lose)
    : 0;
  const streakDots = streak > 0 ? ((streak - 1) % 7) + 1 : 0;

  return (
    <div className="app">
      <header className="topbar">
        <div className="brand">
          <span className="brand-badge">{logoGlyph(shownTeam.logo)}</span>
          <div>
            <strong>Tavern Daily FC</strong>
            <small>{shownTeam.name} · {CHAIN_NAME}</small>
          </div>
        </div>
        <div className="wallet">
          <span className="points" title="Soulbound points">{points} pts</span>
          {addr ? (
            <button className="btn ghost" onClick={disconnect} title={addr}>
              {gno.shortAddr(addr)}{ugnot != null ? ` · ${gno.ugnotToGnot(ugnot)} GNOT` : ''}
            </button>
          ) : (
            <button className="btn primary" onClick={connect} disabled={busy === 'connect'}>
              {busy === 'connect' ? 'Connecting…' : 'Connect Adena'}
            </button>
          )}
        </div>
      </header>

      <section className="hero">
        <picture>
          <source media="(max-width: 640px)" srcSet="/hero-banner-mobile.webp" />
          <img src="/hero-banner.webp" alt="Tavern Daily FC — masked bandit football team in a candlelit tavern" />
        </picture>
        <div className="hero-copy">
          <h1>Free cards. Daily football.</h1>
          <p>Claim a free soulbound card every day, build your 5-a-side team, battle ghost teams. No capital needed — just testnet gas. The tavern takes nothing.</p>
        </div>
      </section>

      {preview && (
        <div className="banner">
          {addr
            ? 'Realm not live yet on Onyx — preview mode with simulated data. Your Adena wallet is connected; nothing below is on-chain yet.'
            : 'Preview mode — simulated data so you can try the game. Connect Adena for your real team once the realm is live.'}
        </div>
      )}
      {notice && (
        <div className={`notice ${notice.kind}`} role="status">
          <span>{notice.text}</span>
          {notice.hash && (
            <a href={`${EXPLORER_TX}${notice.hash}`} target="_blank" rel="noreferrer">View tx ↗</a>
          )}
          <button aria-label="Dismiss" onClick={() => setNotice(null)}>×</button>
        </div>
      )}

      <main>
        {tab === 'daily' && (
          <>
            <section className="panel daily">
              <div className="panel-head">
                <h2>Daily free card</h2>
                <span className="streak">Streak {streak} · day 7 = +Coach</span>
              </div>
              <p className="muted">
                Commit today, reveal your card — rarity odds {RARITY_ODDS} (Common/Rare/Epic/Legendary),
                locked by commit-reveal so nobody can reroll. Every 7th consecutive day also mints a
                Rare coach. A missed day resets the streak to 1 — nothing else is punished.
                Free soulbound cards can never be farmed or sold.
              </p>
              <div className="streak-dots" aria-label={`Streak ${streak} of 7`}>
                {[1, 2, 3, 4, 5, 6, 7].map((d) => (
                  <span key={d} className={d <= streakDots ? 'on' : ''}>
                    {d === 7 ? 'C' : d}
                  </span>
                ))}
              </div>
              {revealed.length ? (
                <>
                  <div className="reveal-wrap">
                    {revealed.map((c) => <CardView key={c.id} card={c} />)}
                  </div>
                  <button className="btn" onClick={() => { setRevealed([]); setTab('collection'); }}>
                    See in collection
                  </button>
                </>
              ) : !preview && !team ? (
                <>
                  <p className="muted">Create your team first — it mints your free starter squad (GK·DF·MF·MF·FW + extra MF + 2 coaches).</p>
                  <button className="btn primary big" onClick={openTeamPopup}>
                    Create team + starter squad
                  </button>
                </>
              ) : daily.state === 'claimed' ? (
                <p className="muted">
                  Claimed today — streak {streak}. Come back tomorrow (UTC day) for the next free card.
                </p>
              ) : daily.state === 'committed' ? (
                <>
                  <button className="btn primary big" onClick={revealDaily} disabled={!!busy}>
                    {busy === 'RevealDaily' ? 'Revealing…' : 'Reveal today’s card'}
                  </button>
                  <p className="muted small">
                    Reveal window: commit day and the next day (UTC). Your secret lives only on
                    this device — back it up, losing it loses the card.
                  </p>
                  <div className="small-actions">
                    {dailySecret && (
                      <button className="btn small" onClick={() => copySecret('daily')}>
                        Copy secret backup
                      </button>
                    )}
                    <button className="btn small" onClick={expireDaily} disabled={!!busy}>
                      Expire pending daily
                    </button>
                  </div>
                </>
              ) : (
                <button className="btn primary big" onClick={commitDaily} disabled={!!busy}>
                  {busy === 'CommitDaily' ? 'Committing…' : 'Commit today’s free card'}
                </button>
              )}
            </section>

            <section className="panel premium deferred">
              <div className="panel-head">
                <h2>Premium packs</h2>
                <span className="tag">Coming later</span>
              </div>
              <p className="muted">
                Premium is only an optional extra: collectible/tradable cards with distinct
                cartoon art and a no-fee marketplace, arriving after the free game is proven.
                Premium cards cannot be used in your Arena team — the Arena five + coach are
                always free soulbound cards, so paying never buys battle power.
              </p>
              <button className="btn" disabled>Premium packs — deferred</button>
            </section>
          </>
        )}

        {tab === 'collection' && (
          <section className="panel">
            <div className="panel-head">
              <h2>Collection</h2>
              <span className="muted">{shownCards.length} cards · {points} pts</span>
            </div>
            <div className="chips">
              {['ALL', ...POSITIONS].map((p) => (
                <button key={p} className={filter === p ? 'chip on' : 'chip'} onClick={() => setFilter(p)}>
                  {p}
                </button>
              ))}
            </div>
            <p className="muted">
              Upgrade costs {POINTS.upgradeCostPerLevel} × level pts (win {POINTS.win} · draw {POINTS.draw} · lose {POINTS.lose},
              max {POINTS.pairDailyCap} per ghost pair/day). Points and cards are soulbound.
              Card names are frontend flavour — stats, rarity and ownership are on-chain.
            </p>
            <div className="grid">
              {filtered.map((card) => {
                const cost = upgradeCostFor(card);
                return (
                  <CardView
                    key={card.id}
                    card={card}
                    footer={cost == null ? (
                      <button className="btn small" disabled>Coach — no upgrade</button>
                    ) : cost < 0 ? (
                      <button className="btn small" disabled>Max level</button>
                    ) : (
                      <button
                        className="btn small"
                        disabled={!!busy || points < cost}
                        onClick={() => upgrade(card)}
                      >
                        {busy === 'UpgradePlayer' ? 'Upgrading…' : `Upgrade · ${cost} pts`}
                      </button>
                    )}
                  />
                );
              })}
              {!filtered.length && <p className="muted">No {filter} cards yet — claim your daily.</p>}
            </div>
          </section>
        )}

        {tab === 'team' && (
          <section className="panel">
            <div className="panel-head">
              <h2>{logoGlyph(shownTeam.logo)} {shownTeam.name}</h2>
              <button className="btn small" onClick={openTeamPopup}>
                {team || previewTeam ? 'Logo' : 'Create team'}
              </button>
            </div>
            <div className="ratings">
              <span>Rating <b>{ratings.rating}</b></span>
              <span>ATK <b>{ratings.atk}</b></span>
              <span>DEF <b>{ratings.def}</b></span>
              <span>POSS <b>{ratings.poss}</b></span>
              <span>W{shownTeam.wins} D{shownTeam.draws} L{shownTeam.losses}</span>
            </div>
            <div className="pitch">
              {SLOTS.map((slot) => {
                const card = lineupBySlot[slot.key];
                return (
                  <button
                    key={slot.key}
                    className={`slot ${slot.key}${pickSlot === slot.key ? ' picking' : ''}`}
                    onClick={() => setPickSlot(pickSlot === slot.key ? null : slot.key)}
                  >
                    <small>{slot.pos}</small>
                    <strong>{card ? card.name : 'Empty'}</strong>
                    {card && (
                      <span>
                        PWR {card.effectivePower}
                        {card.pos === 'COACH'
                          ? ` · ${(COACH_STYLES[card.style] || COACH_STYLES[0]).name}`
                          : ` · ${RARITIES[card.rarity]}`}
                      </span>
                    )}
                  </button>
                );
              })}
            </div>
            {pickSlot ? (
              <>
                <p className="muted">Pick a {SLOTS.find((s) => s.key === pickSlot).pos} for this slot:</p>
                <div className="grid">
                  {shownCards
                    .filter((c) => c.pos === SLOTS.find((s) => s.key === pickSlot).pos)
                    .map((card) => (
                      <CardView key={card.id} card={card} onClick={() => pickForSlot(card)}
                        selected={formation[pickSlot] === card.id} />
                    ))}
                </div>
              </>
            ) : (
              <p className="muted">
                Tap a slot to swap players. Coach styles trade off ATK/DEF/POSS —
                Counter hits hard, Possession controls, Park the Bus defends.
              </p>
            )}
            <button
              className="btn primary big"
              disabled={!!busy || !lineupComplete}
              onClick={saveGhost}
            >
              {busy === 'SaveGhostTeam' ? 'Saving…' : 'Save ghost team for arena'}
            </button>
            <p className="muted">
              {ownGhost
                ? `Ghost saved (v${ownGhost.version}) — ATK ${ownGhost.attack} DEF ${ownGhost.defense} POSS ${ownGhost.possession}, frozen until you re-save. It defends your tavern while you are away.`
                : 'No ghost saved yet. Your saved ghost defends your tavern while you are away — others battle it anytime.'}
            </p>
          </section>
        )}

        {tab === 'arena' && (
          <section className="panel">
            <div className="panel-head">
              <h2>Arena — ghost battles</h2>
              <div className="chips">
                <button className={lang === 'en' ? 'chip on' : 'chip'} onClick={() => setLang('en')}>EN</button>
                <button className={lang === 'id' ? 'chip on' : 'chip'} onClick={() => setLang('id')}>ID</button>
              </div>
            </div>

            {!battle && pendingBattle && (
              <div className="ghost">
                <div className="ghost-info">
                  <strong>Battle #{pendingBattle.battleId} vs {pendingBattle.ghostName}</strong>
                  <small>Committed on-chain, not yet revealed. Reveal within 1000 blocks of commit.</small>
                </div>
                <button className="btn primary small" onClick={resumeBattle} disabled={!!busy}>
                  Resume
                </button>
              </div>
            )}

            {!battle && (
              <>
                <p className="muted">
                  Pick a ghost team. StartGhostBattle locks your five + coach, the ghost
                  snapshot and a secret seed hash on-chain; rounds then play locally with
                  the exact realm formula, and the final confirm reveals the seed so the
                  realm settles the same score and awards points.
                </p>
                {!lineupComplete && (
                  <p className="err-text">Your lineup is incomplete — set 5 players + coach on the Team tab.</p>
                )}
                <div className="ghost-list">
                  {shownGhosts
                    .filter((g) => !addr || g.owner.toLowerCase() !== addr.toLowerCase())
                    .map((g) => (
                      <div key={g.owner} className="ghost">
                        <span className="brand-badge">{logoGlyph(g.logo)}</span>
                        <div className="ghost-info">
                          <strong>{g.name}{g.preview ? ' · preview' : ''}</strong>
                          <small>
                            {g.rating != null
                              ? `Rating ${g.rating} · ATK ${g.atk} DEF ${g.def} POSS ${g.poss}`
                              : 'Ratings unavailable'}
                            {` · W${g.wins} D${g.draws} L${g.losses} · ghost v${g.ghostVersion}`}
                          </small>
                        </div>
                        <button
                          className="btn primary small"
                          disabled={!lineupComplete}
                          onClick={() => startBattle(g)}
                        >
                          Challenge
                        </button>
                      </div>
                    ))}
                  {realmLive && !shownGhosts.length && (
                    <p className="muted">No ghost teams saved yet — save yours on the Team tab and be the first defender.</p>
                  )}
                </div>
              </>
            )}

            {battle && (
              <div className="match">
                <div className="scoreboard">
                  <span>{shownTeam.name}</span>
                  <strong>{liveScore[0]} – {liveScore[1]}</strong>
                  <span>{battle.ghost.name}</span>
                </div>

                {battle.phase === 'commit' && (
                  <>
                    <p className="muted">
                      Step 1 — commit. A secret seed is generated on your device; only its
                      hash goes on-chain, locking both teams and the match outcome before kickoff.
                      Keep the secret on this device until you confirm the final result.
                    </p>
                    <button className="btn primary big" onClick={commitBattle} disabled={!!busy}>
                      {busy === 'StartGhostBattle' ? 'Committing…' : 'Commit battle'}
                    </button>
                    <button className="btn" onClick={() => setBattle(null)}>Back to ghosts</button>
                  </>
                )}
                {battle.phase === 'ready' && (
                  <>
                    <p className="muted">
                      Seed locked{battle.battleId !== 'preview' ? ` · battle #${battle.battleId}` : ' (preview)'}.
                      Step 2 — kickoff. These rounds are computed with the exact realm formula;
                      confirming at full-time reveals the seed and settles this score on-chain.
                    </p>
                    <button className="btn primary big" onClick={kickoff}>Kickoff</button>
                    {!preview && (
                      <div className="small-actions">
                        <button className="btn small" onClick={() => copySecret('battle')}>
                          Copy secret backup
                        </button>
                        {battle.deadline > 0 && battle.height > battle.deadline && (
                          <button className="btn small" onClick={expireBattle} disabled={!!busy}>
                            Reveal window passed — expire battle
                          </button>
                        )}
                      </div>
                    )}
                  </>
                )}
                {(battle.phase === 'playing' || battle.phase === 'final' || battle.phase === 'done') && battle.result && (
                  <ol className="commentary">
                    {battle.result.events.slice(0, battle.shown).map((ev, i) => (
                      <li key={i} className={ev.kind}>
                        <span className="minute">{ev.minute}′</span> {ev.text[lang]}
                      </li>
                    ))}
                  </ol>
                )}
                {battle.phase === 'done' && (
                  <>
                    {battle.settled && (
                      <p className="muted">
                        {preview ? 'Preview result (simulated)' : 'Settled on-chain'}:{' '}
                        {battle.settled.homeGoals}–{battle.settled.awayGoals} ·{' '}
                        +{battle.settled.pointsAwarded} pts
                        {battle.settled.pointsAwarded < battle.settled.rawPoints
                          ? ` (pair/day cap ${POINTS.pairDailyCap} applied)` : ''}
                      </p>
                    )}
                    <button className="btn primary big" onClick={() => setBattle(null)}>
                      Back to ghosts
                    </button>
                  </>
                )}
              </div>
            )}
          </section>
        )}
      </main>

      <footer>
        <p>
          Tavern Daily FC · Onyx testnet · realm{' '}
          <code>{REALM_PATH.split('/').slice(-2).join('/')}</code>
          {realmLive === false ? ' (not deployed yet)' : ''}
        </p>
        <p>
          Humble in words, serious in code. Free first — the tavern takes nothing.
          {' '}<a href={FAUCET_URL} target="_blank" rel="noreferrer">Get testnet GNOT</a>
        </p>
        <p className="foot-links">
          <a href={GITHUB_URL} target="_blank" rel="noreferrer">GitHub</a>
          <a href={X_URL} target="_blank" rel="noreferrer">X (Twitter)</a>
        </p>
      </footer>

      <nav className="tabbar" aria-label="Main">
        {[['daily', 'Daily'], ['collection', 'Cards'], ['team', 'Team'], ['arena', 'Arena']].map(([k, label]) => (
          <button key={k} className={tab === k ? 'on' : ''} onClick={() => setTab(k)}>
            {label}
          </button>
        ))}
      </nav>

      {showTeamPopup && (
        <div className="overlay" role="dialog" aria-modal="true" aria-label="Create your team">
          <div className="popup">
            <h2>{team ? 'Team logo' : 'Create your team'}</h2>
            <p className="muted">
              {team
                ? 'Your team name is permanent on-chain; the logo template can change anytime.'
                : 'Unique name, 3–20 characters — letters, numbers and single spaces. Creating a team mints your free starter squad: GK·DF·MF·MF·FW + extra MF + 2 coaches, all soulbound.'}
            </p>
            <input
              value={team ? team.name : teamName}
              onChange={(e) => setTeamName(e.target.value.slice(0, 20))}
              placeholder="e.g. Bandit Rovers"
              disabled={!!team}
              autoFocus={!team}
            />
            <div className="logo-row">
              {LOGO_TEMPLATES.map((l) => (
                <button
                  key={l.id}
                  className={teamLogo === l.id ? 'logo-pick on' : 'logo-pick'}
                  onClick={() => setTeamLogo(l.id)}
                  title={l.label}
                  aria-label={l.label}
                >
                  {l.glyph}
                </button>
              ))}
            </div>
            {!team && teamName && !nameValid && (
              <p className="err-text">3–20 characters, letters/numbers/single spaces only.</p>
            )}
            {!team && nameTaken && (
              <p className="err-text">That team name is already taken on-chain.</p>
            )}
            <button
              className="btn primary big"
              disabled={!!busy || (!team && (!nameValid || nameTaken))
                || (team && teamLogo === team.logo)}
              onClick={submitTeam}
            >
              {busy === 'CreateTeam' ? 'Creating…'
                : busy === 'SetLogo' ? 'Saving…'
                  : team ? 'Save logo'
                    : preview ? 'Create team (preview, simulated)' : 'Create team + starter squad'}
            </button>
            <button className="btn" onClick={() => setShowTeamPopup(false)}>Later</button>
          </div>
        </div>
      )}

      {battle?.phase === 'final' && battle.result && (
        <div className="overlay" role="dialog" aria-modal="true" aria-label="Final result">
          <div className="popup final">
            <h2>Full-time</h2>
            <div className="final-score">
              <span>{shownTeam.name}</span>
              <strong>{battle.result.homeGoals} – {battle.result.awayGoals}</strong>
              <span>{battle.ghost.name}</span>
            </div>
            <p className="muted">
              {battle.result.homeGoals > battle.result.awayGoals
                ? `Win! +${POINTS.win} pts`
                : battle.result.homeGoals === battle.result.awayGoals
                  ? `Draw. +${POINTS.draw} pts`
                  : 'Defeat. No points — and nothing lost. Come back tomorrow.'}
            </p>
            <p className="muted small">
              {preview
                ? 'Preview only — confirming keeps this result locally (simulated points).'
                : `Confirming reveals your seed on-chain; the realm recomputes these exact rounds, settles the score and awards points (max ${POINTS.pairDailyCap} per ghost pair/day, so a capped win may pay less).`}
            </p>
            <button className="btn primary big" onClick={confirmBattle} disabled={!!busy}>
              {busy === 'RevealGhostBattle' ? 'Confirming…' : 'Confirm final result'}
            </button>
            <button
              className="btn"
              onClick={() => setBattle(preview ? { ...battle, phase: 'done' } : null)}
            >
              {preview ? 'Not now' : 'Later — battle stays committed'}
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
