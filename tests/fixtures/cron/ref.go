// cases.txt 의 unix 줄마다 robfig/cron v3 (Kubernetes CronJob 이 쓰는 파서) 결과
package main

import (
	"bufio"
	"fmt"
	"os"
	"strconv"
	"strings"
	"time"

	"github.com/robfig/cron/v3"
)

func main() {
	f, _ := os.Open(os.Args[1])
	sc := bufio.NewScanner(f)
	for sc.Scan() {
		line := sc.Text()
		if line == "" || strings.HasPrefix(line, "#") {
			continue
		}
		p := strings.Split(line, "|")
		if p[0] != "unix" {
			continue
		}
		loc, _ := time.LoadLocation(p[2])
		after, _ := time.Parse(time.RFC3339, p[3])
		n, _ := strconv.Atoi(p[4])
		var out []string
		s, err := cron.ParseStandard(p[1])
		if err != nil {
			out = []string{"ERR " + err.Error()}
		} else {
			t := after.In(loc)
			for i := 0; i < n; i++ {
				t = s.Next(t)
				if t.IsZero() {
					break
				}
				out = append(out, t.UTC().Format("2006-01-02T15:04:05Z"))
			}
		}
		fmt.Println(line + "|" + strings.Join(out, ","))
	}
}
