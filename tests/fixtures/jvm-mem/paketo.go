// paketo-cases.txt 마다 Paketo libjvm 의 실제 메모리 계산기(helper.MemoryCalculator)를 돌린 결과: JAVA_TOOL_OPTIONS 또는 ERR
package main

import (
	"bufio"
	"fmt"
	"os"
	"path/filepath"
	"strings"

	"github.com/paketo-buildpacks/libpak/bard"
	"github.com/paketo-buildpacks/libjvm/helper"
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
		tmp, _ := os.MkdirTemp("", "pk")
		limit := filepath.Join(tmp, "memory.max")
		if p[0] == "-" {
			os.WriteFile(limit, []byte("max\n"), 0644)
		} else {
			os.WriteFile(limit, []byte(p[0]+"\n"), 0644)
		}
		app := filepath.Join(tmp, "app")
		os.MkdirAll(app, 0755)
		var n int
		fmt.Sscan(p[5], &n)
		for i := 0; i < n; i++ {
			os.WriteFile(filepath.Join(app, fmt.Sprintf("C%d.class", i)), nil, 0644)
		}
		os.Clearenv()
		os.Setenv("BPL_JVM_THREAD_COUNT", p[1])
		os.Setenv("BPL_JVM_HEAD_ROOM", p[2])
		if p[3] != "-" {
			os.Setenv("BPL_JVM_LOADED_CLASS_COUNT", p[3])
		}
		os.Setenv("BPI_JVM_CLASS_COUNT", p[4])
		os.Setenv("BPI_APPLICATION_PATH", app)
		if p[6] != "" {
			os.Setenv("BPL_JVM_CLASS_ADJUSTMENT", p[6])
		}
		if p[7] != "" {
			os.Setenv("JAVA_TOOL_OPTIONS", p[7])
		}
		m := helper.MemoryCalculator{Logger: bard.NewLogger(os.Stderr), MemoryLimitPathV1: filepath.Join(tmp, "none"), MemoryLimitPathV2: limit, MemoryInfoPath: filepath.Join(tmp, "none")}
		r, err := m.Execute()
		out := ""
		if err != nil {
			out = "ERR " + strings.ReplaceAll(err.Error(), "\n", " ")
		} else {
			out = r["JAVA_TOOL_OPTIONS"]
		}
		fmt.Println(line + "|" + out)
		os.RemoveAll(tmp)
	}
}
