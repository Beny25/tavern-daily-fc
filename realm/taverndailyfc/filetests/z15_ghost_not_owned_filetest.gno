// PKGPATH: gno.land/r/test
package test

import (
	"chain"
	"testing"
	"time"

	"gno.land/r/g1x65zaklt0cw4peqak855d2hrhql9n4lf9zy3vk/taverndailyfc"
)

func as(addr address, day int64) {
	ctx := testing.GetContext()
	ctx.CurrentRealm = testing.NewUserRealm(addr)
	ctx.OriginCaller = addr
	ctx.Time = time.Unix(day*86400+43200, 0)
	testing.SetContext(ctx)
}

func starter(s string) (int, int, int, int, int, int, int, int) {
	ids := []int{}
	n := 0
	for i := 0; i < len(s); i++ {
		if s[i] == ',' {
			ids = append(ids, n)
			n = 0
		} else {
			n = n*10 + int(s[i]-'0')
		}
	}
	ids = append(ids, n)
	return ids[0], ids[1], ids[2], ids[3], ids[4], ids[5], ids[6], ids[7]
}

func main(cur realm) {
	a := chain.PackageAddress("gno.land/r/test/ft-a15")
	b := chain.PackageAddress("gno.land/r/test/ft-b15")
	as(a, 21000)
	gk, df, mf1, mf2, fw, _, coach, _ := starter(taverndailyfc.CreateTeam(cross(cur), "Owner FC", 1))
	as(b, 21000)
	taverndailyfc.CreateTeam(cross(cur), "Thief FC", 1)
	taverndailyfc.SaveGhostTeam(cross(cur), gk, df, mf1, mf2, fw, coach)
}

// Error:
// card not owned by caller
