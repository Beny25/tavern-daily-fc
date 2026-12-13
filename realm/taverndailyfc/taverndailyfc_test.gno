package taverndailyfc

import (
	"strconv"
	"strings"
	"testing"
	"time"

	"chain"
)

// asUser switches the caller and sets block time to midday UTC of the
// given day index, so daily/streak logic is deterministic.
func asUser(addr address, day int64) {
	ctx := testing.GetContext()
	ctx.CurrentRealm = testing.NewUserRealm(addr)
	ctx.OriginCaller = addr
	ctx.Time = time.Unix(day*86400+43200, 0)
	testing.SetContext(ctx)
}

func parseIDs(s string) []int {
	parts := strings.Split(s, ",")
	ids := make([]int, len(parts))
	for i := 0; i < len(parts); i++ {
		id, err := strconv.Atoi(parts[i])
		if err != nil {
			panic("bad id list: " + s)
		}
		ids[i] = id
	}
	return ids
}

func makeTeam(cur realm, addr address, name string, day int64) []int {
	asUser(addr, day)
	return parseIDs(CreateTeam(cross(cur), name, 3))
}

func TestCreateTeamStarterSquad(cur realm, t *testing.T) {
	alice := chain.PackageAddress("gno.land/r/test/fc-alice1")
	ids := makeTeam(cur, alice, "Alice Rovers", 20000)
	if len(ids) != 8 {
		t.Fatalf("starter must be 6 players + 2 coaches, got %d ids", len(ids))
	}
	wantPos := []int{PosGK, PosDF, PosMF, PosMF, PosFW, PosMF, PosCoach, PosCoach}
	for i := 0; i < 8; i++ {
		c := cards[ids[i]]
		if c.Position != wantPos[i] {
			t.Fatalf("starter %d position %d want %d", i, c.Position, wantPos[i])
		}
		if c.Rarity != RarityCommon || !c.Soulbound || c.Tradable {
			t.Fatalf("starter %d must be Common soulbound non-tradable", i)
		}
		if c.Owner != alice || c.Level != 1 || c.Source != "starter" {
			t.Fatalf("starter %d owner %s want %s level %d source %s", i, c.Owner.String(), alice.String(), c.Level, c.Source)
		}
		if c.Power < 50 || c.Power > 64 {
			t.Fatalf("starter %d power %d outside Common range", i, c.Power)
		}
	}
	if cards[ids[6]].Style != StyleCounter || cards[ids[7]].Style != StylePossession {
		t.Fatal("starter coaches must be Counter and Possession")
	}
	if TeamNameOwner("alice rovers") != alice.String() {
		t.Fatal("team name lookup must be case-insensitive")
	}
	if TeamNameOwner("Nobody FC") != "" {
		t.Fatal("free name must return empty owner")
	}
	pj := GetPlayer(alice)
	if !strings.Contains(pj, "\"name\":\"Alice Rovers\"") ||
		!strings.Contains(pj, "\"cards\":8") ||
		!strings.Contains(pj, "\"points\":0") {
		t.Fatalf("GetPlayer JSON unexpected: %s", pj)
	}
	cj := GetCards(alice, 0, 3)
	if strings.Count(cj, "\"id\":") != 3 {
		t.Fatalf("GetCards page of 3 expected: %s", cj)
	}
	if !strings.Contains(GetCard(ids[0]), "\"position\":0") {
		t.Fatal("GetCard GK JSON wrong")
	}
	asUser(alice, 20000)
	SetLogo(cross(cur), 11)
	if players[alice].Logo != 11 {
		t.Fatal("SetLogo failed")
	}
}

func TestDailyCommitRevealAndStreak7(cur realm, t *testing.T) {
	bob := chain.PackageAddress("gno.land/r/test/fc-bob1")
	makeTeam(cur, bob, "Bob United", 20100)
	cardsBefore := len(players[bob].CardIDs)
	for d := int64(0); d < 7; d++ {
		day := 20100 + d
		secret := "bob-secret-" + strconv.FormatInt(day, 10)
		asUser(bob, day)
		CommitDaily(cross(cur), CommitOf(secret))
		if !players[bob].PendingDaily {
			t.Fatal("daily must be pending after commit")
		}
		out := RevealDaily(cross(cur), secret)
		ids := parseIDs(out)
		if d < 6 && len(ids) != 1 {
			t.Fatalf("day %d: expected 1 card, got %s", d+1, out)
		}
		if d == 6 {
			if len(ids) != 2 {
				t.Fatalf("streak day 7 must grant card + coach, got %s", out)
			}
			coach := cards[ids[1]]
			if coach.Position != PosCoach || coach.Rarity != RarityRare ||
				coach.Source != "streak7" || !coach.Soulbound {
				t.Fatal("streak-7 bonus must be a Rare soulbound coach")
			}
		}
		c := cards[ids[0]]
		if c.Position == PosCoach || !c.Soulbound || c.Tradable || c.Source != "daily" {
			t.Fatal("daily card must be a soulbound player card")
		}
		if players[bob].Streak != int(d)+1 {
			t.Fatalf("streak %d want %d", players[bob].Streak, d+1)
		}
	}
	if len(players[bob].CardIDs) != cardsBefore+8 {
		t.Fatal("7 dailies + streak coach must add 8 cards")
	}
	// Gap day: streak resets to 1, no punishment beyond that.
	asUser(bob, 20109)
	CommitDaily(cross(cur), CommitOf("bob-after-gap"))
	RevealDaily(cross(cur), "bob-after-gap")
	if players[bob].Streak != 1 {
		t.Fatalf("streak after gap %d want 1", players[bob].Streak)
	}
}

func TestDailyExpireAfterLostSecret(cur realm, t *testing.T) {
	cara := chain.PackageAddress("gno.land/r/test/fc-cara1")
	makeTeam(cur, cara, "Cara City", 20200)
	asUser(cara, 20200)
	CommitDaily(cross(cur), CommitOf("lost-secret"))
	// Two days later anyone can expire it; then a fresh commit works.
	asUser(cara, 20202)
	ExpireDaily(cross(cur), cara)
	if players[cara].PendingDaily {
		t.Fatal("expired daily must clear pending state")
	}
	CommitDaily(cross(cur), CommitOf("fresh-secret"))
	RevealDaily(cross(cur), "fresh-secret")
	if players[cara].Streak != 1 {
		t.Fatal("first revealed daily streak must be 1")
	}
}

func TestRarityOddsDistribution(cur realm, t *testing.T) {
	// The draw stream + 60/28/10/2 bucketing, over many secrets.
	counts := []int{0, 0, 0, 0}
	const n = 20000
	for i := 0; i < n; i++ {
		prefix := []byte("taverndailyfc/daily/v1")
		prefix = encField(prefix, "odds-secret-"+strconv.Itoa(i))
		st := newStream(prefix)
		roll := st.draw(100)
		switch {
		case roll >= 98:
			counts[3]++
		case roll >= 88:
			counts[2]++
		case roll >= 60:
			counts[1]++
		default:
			counts[0]++
		}
	}
	want := []int{60, 28, 10, 2}
	for i := 0; i < 4; i++ {
		pct := counts[i] * 100 / n
		if pct < want[i]-2 || pct > want[i]+2 {
			t.Fatalf("rarity %d at %d%%, want ~%d%%", i, pct, want[i])
		}
	}
}

func TestGhostSnapshotFrozenAndVersioned(cur realm, t *testing.T) {
	dan := chain.PackageAddress("gno.land/r/test/fc-dan1")
	ids := makeTeam(cur, dan, "Dan Wanderers", 20300)
	asUser(dan, 20300)
	v := SaveGhostTeam(cross(cur), ids[0], ids[1], ids[2], ids[3], ids[4], ids[6])
	if v != 1 {
		t.Fatalf("first ghost version %d want 1", v)
	}
	ghostPower := players[dan].Ghost.FW.Power
	// Simulate a later upgrade: snapshot must not move.
	cards[ids[4]].Level = 5
	if players[dan].Ghost.FW.Power != ghostPower {
		t.Fatal("ghost snapshot mutated after card upgrade")
	}
	v = SaveGhostTeam(cross(cur), ids[0], ids[1], ids[2], ids[3], ids[4], ids[7])
	if v != 2 || players[dan].Ghost.FW.Power != ghostPower+8 {
		t.Fatal("re-save must bump version and freeze new stats")
	}
	if players[dan].Ghost.Coach.Style != StylePossession {
		t.Fatal("re-saved ghost coach style wrong")
	}
	gj := GetGhost(dan)
	if !strings.Contains(gj, "\"version\":2") || !strings.Contains(gj, "\"attack\":") {
		t.Fatalf("GetGhost JSON unexpected: %s", gj)
	}
	if !strings.Contains(ListGhosts(0, 50), "Dan Wanderers") {
		t.Fatal("ListGhosts must include saved ghosts")
	}
	eve := chain.PackageAddress("gno.land/r/test/fc-eve1")
	makeTeam(cur, eve, "Eve Athletic", 20300)
	if GetGhost(eve) != "null" {
		t.Fatal("no ghost must render as null")
	}
}

// winningSecret grinds a secret that wins the pending battle, using
// the realm's own simulate on a peeked copy. Test-only: it also
// documents the known grinding limit (soulbound + capped rewards).
func winningSecret(battleID int) string {
	b := battles[battleID]
	for i := 0; i < 10000; i++ {
		secret := "grind-" + strconv.Itoa(battleID) + "-" + strconv.Itoa(i)
		probe := *b
		probe.Secret = secret
		home, away, _ := simulate(&probe)
		if home > away {
			return secret
		}
	}
	panic("no winning secret found")
}

func TestGhostBattleSettlesDeterministic(cur realm, t *testing.T) {
	fay := chain.PackageAddress("gno.land/r/test/fc-fay1")
	gil := chain.PackageAddress("gno.land/r/test/fc-gil1")
	fayIDs := makeTeam(cur, fay, "Fay Rovers", 20400)
	gilIDs := makeTeam(cur, gil, "Gil Town", 20400)
	asUser(gil, 20400)
	SaveGhostTeam(cross(cur), gilIDs[0], gilIDs[1], gilIDs[2], gilIDs[3], gilIDs[4], gilIDs[6])

	secret := "fay-battle-secret"
	asUser(fay, 20400)
	id := StartGhostBattle(cross(cur), gil, fayIDs[0], fayIDs[1], fayIDs[2], fayIDs[3], fayIDs[4], fayIDs[7], CommitOf(secret))
	bj := GetBattle(id)
	if !strings.Contains(bj, "\"status\":\"committed\"") ||
		!strings.Contains(bj, "\"rounds\":\"\"") {
		t.Fatalf("committed battle JSON wrong: %s", bj)
	}
	if strings.Contains(bj, secret) {
		t.Fatal("battle JSON must never expose the secret")
	}
	out := RevealGhostBattle(cross(cur), id, secret)
	b := battles[id]
	if b.Status != 1 {
		t.Fatal("battle must settle on reveal")
	}
	home, away, events := simulate(b)
	if home != b.HomeGoals || away != b.AwayGoals {
		t.Fatal("stored result must equal recomputed simulation")
	}
	if strings.Count(events, ";") != 9 {
		t.Fatalf("10 rounds must produce 10 events: %s", events)
	}
	if !strings.Contains(out, "\"rounds\":\""+events+"\"") {
		t.Fatal("reveal JSON must carry the round events for replay")
	}
	wantRaw := 0
	if home > away {
		wantRaw = 10
	} else if home == away {
		wantRaw = 3
	}
	if b.RawPoints != wantRaw || b.PointsAwarded != wantRaw {
		t.Fatalf("points raw/awarded %d/%d want %d", b.RawPoints, b.PointsAwarded, wantRaw)
	}
	if PointsOf(fay) != wantRaw {
		t.Fatal("attacker points balance wrong after battle")
	}
	if GetBattle(id) != out {
		t.Fatal("GetBattle must be deterministic after settlement")
	}
}

func TestPairDailyCapAndUpgrade(cur realm, t *testing.T) {
	hal := chain.PackageAddress("gno.land/r/test/fc-hal1")
	ivy := chain.PackageAddress("gno.land/r/test/fc-ivy1")
	halIDs := makeTeam(cur, hal, "Hal County", 20500)
	ivyIDs := makeTeam(cur, ivy, "Ivy Vale", 20500)
	asUser(ivy, 20500)
	SaveGhostTeam(cross(cur), ivyIDs[0], ivyIDs[1], ivyIDs[2], ivyIDs[3], ivyIDs[4], ivyIDs[6])

	// Four ground wins vs the same ghost on the same day: 10+10+10+0.
	awards := []int{}
	for k := 0; k < 4; k++ {
		asUser(hal, 20500)
		// Commit a placeholder, grind the winning secret against the
		// locked teams, then point the commitment at it (test-only
		// shortcut; onchain the commitment is fixed at start).
		id := StartGhostBattle(cross(cur), ivy, halIDs[0], halIDs[1], halIDs[2], halIDs[3], halIDs[4], halIDs[6], CommitOf("placeholder"))
		secret := winningSecret(id)
		battles[id].Commit = CommitOf(secret)
		RevealGhostBattle(cross(cur), id, secret)
		awards = append(awards, battles[id].PointsAwarded)
	}
	if awards[0] != 10 || awards[1] != 10 || awards[2] != 10 || awards[3] != 0 {
		t.Fatalf("pair/day cap awards %v want [10 10 10 0]", awards)
	}
	if PointsOf(hal) != 30 {
		t.Fatalf("points %d want 30 (cap)", PointsOf(hal))
	}
	// Next day the pair cap resets.
	asUser(hal, 20501)
	id := StartGhostBattle(cross(cur), ivy, halIDs[0], halIDs[1], halIDs[2], halIDs[3], halIDs[4], halIDs[6], CommitOf("placeholder"))
	secret := winningSecret(id)
	battles[id].Commit = CommitOf(secret)
	RevealGhostBattle(cross(cur), id, secret)
	if battles[id].PointsAwarded != 10 {
		t.Fatal("pair cap must reset on a new UTC day")
	}

	// Upgrade: FW level 1->2 costs 10, +2 effective power.
	fw := halIDs[4]
	if UpgradeCost(fw) != 10 {
		t.Fatal("level-1 upgrade cost must be 10")
	}
	before := PointsOf(hal)
	asUser(hal, 20501)
	if lvl := UpgradePlayer(cross(cur), fw); lvl != 2 {
		t.Fatalf("upgraded level %d want 2", lvl)
	}
	if PointsOf(hal) != before-10 {
		t.Fatal("upgrade must deduct exactly the cost")
	}
	if !strings.Contains(GetCard(fw), "\"level\":2") {
		t.Fatal("card JSON must show new level")
	}
	if UpgradeCost(fw) != 20 {
		t.Fatal("level-2 upgrade cost must be 20")
	}
	cards[fw].Level = maxLevel
	if UpgradeCost(fw) != -1 {
		t.Fatal("max-level upgrade cost must be -1")
	}
}

func TestBattleExpire(cur realm, t *testing.T) {
	jan := chain.PackageAddress("gno.land/r/test/fc-jan1")
	kim := chain.PackageAddress("gno.land/r/test/fc-kim1")
	janIDs := makeTeam(cur, jan, "Jan Forest", 20600)
	kimIDs := makeTeam(cur, kim, "Kim Albion", 20600)
	asUser(kim, 20600)
	SaveGhostTeam(cross(cur), kimIDs[0], kimIDs[1], kimIDs[2], kimIDs[3], kimIDs[4], kimIDs[6])
	asUser(jan, 20600)
	id := StartGhostBattle(cross(cur), kim, janIDs[0], janIDs[1], janIDs[2], janIDs[3], janIDs[4], janIDs[6], CommitOf("jan-secret"))
	testing.SetHeight(battles[id].Deadline + 1)
	ExpireGhostBattle(cross(cur), id)
	if battles[id].Status != 2 || battles[id].PointsAwarded != 0 {
		t.Fatal("expired battle must award 0 points")
	}
	if players[jan].PendingBattles != 0 {
		t.Fatal("expiry must release the pending-battle slot")
	}
	if !strings.Contains(GetBattle(id), "\"status\":\"expired\"") {
		t.Fatal("expired battle JSON wrong")
	}
}

func TestCoachStyleTradeoffs(cur realm, t *testing.T) {
	base := TeamSnapshot{
		GK: Slot{Position: PosGK, Power: 60}, DF: Slot{Position: PosDF, Power: 60},
		MF1: Slot{Position: PosMF, Power: 60}, MF2: Slot{Position: PosMF, Power: 60},
		FW: Slot{Position: PosFW, Power: 60},
	}
	ratings := map[int][3]int{}
	for style := 0; style < 4; style++ {
		team := base
		team.Coach = Slot{Position: PosCoach, Power: 60, Style: style}
		atk, def, poss := teamRatings(team)
		ratings[style] = [3]int{atk, def, poss}
	}
	if ratings[StyleCounter][0] <= ratings[StyleParkTheBus][0] {
		t.Fatal("Counter must out-attack Park the Bus")
	}
	if ratings[StyleParkTheBus][1] <= ratings[StyleCounter][1] {
		t.Fatal("Park the Bus must out-defend Counter")
	}
	if ratings[StylePossession][2] <= ratings[StyleCounter][2] {
		t.Fatal("Possession must out-possess Counter")
	}
	// No style dominates another on all three axes.
	for a := 0; a < 4; a++ {
		for b := 0; b < 4; b++ {
			if a == b {
				continue
			}
			ra, rb := ratings[a], ratings[b]
			if ra[0] >= rb[0] && ra[1] >= rb[1] && ra[2] >= rb[2] {
				t.Fatalf("style %d dominates style %d", a, b)
			}
		}
	}
}

func TestConfigAndRender(cur realm, t *testing.T) {
	cfg := Config()
	for _, want := range []string{"\"dailyOdds\":[60,28,10,2]",
		"\"pairDailyCap\":30", "\"battleRounds\":10", "\"premium\":\"deferred\""} {
		if !strings.Contains(cfg, want) {
			t.Fatalf("Config missing %s: %s", want, cfg)
		}
	}
	r := Render("anything-attacker-controlled")
	if strings.Contains(r, "anything-attacker-controlled") {
		t.Fatal("Render must not reflect the path")
	}
	for _, want := range []string{"Tavern Daily FC", "60%", "soulbound", "deferred"} {
		if !strings.Contains(r, want) {
			t.Fatalf("Render missing %q", want)
		}
	}
	if BattleCount() < 1 || CardCount() < 8 || TeamCount() < 1 {
		t.Fatal("aggregate counters wrong")
	}
}

func TestGhostBattleDrawPoints(cur realm, t *testing.T) {
	leo := chain.PackageAddress("gno.land/r/test/fc-leo1")
	mia := chain.PackageAddress("gno.land/r/test/fc-mia1")
	leoIDs := makeTeam(cur, leo, "Leo Rovers", 20700)
	miaIDs := makeTeam(cur, mia, "Mia Town", 20700)
	asUser(mia, 20700)
	SaveGhostTeam(cross(cur), miaIDs[0], miaIDs[1], miaIDs[2], miaIDs[3], miaIDs[4], miaIDs[6])
	asUser(leo, 20700)
	id := StartGhostBattle(cross(cur), mia, leoIDs[0], leoIDs[1], leoIDs[2], leoIDs[3], leoIDs[4], leoIDs[6], CommitOf("placeholder"))
	secret := ""
	for i := 0; i < 10000 && secret == ""; i++ {
		candidate := "draw-" + strconv.Itoa(i)
		probe := *battles[id]
		probe.Secret = candidate
		home, away, _ := simulate(&probe)
		if home == away {
			secret = candidate
		}
	}
	if secret == "" {
		t.Fatal("no draw secret found")
	}
	battles[id].Commit = CommitOf(secret)
	RevealGhostBattle(cross(cur), id, secret)
	if battles[id].RawPoints != 3 || battles[id].PointsAwarded != 3 || PointsOf(leo) != 3 {
		t.Fatal("draw must award exactly 3 points")
	}
	if players[leo].Draws != 1 {
		t.Fatal("draw must be recorded")
	}
}
