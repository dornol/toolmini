#!/bin/sh
# 운영체제 패키지 목록과 버전 비교의 정답을 실제 배포판에서 받는다 → 이 폴더(또는 첫 인자)의 목록 *.txt 와 compare.json
# 목록: /etc/os-release + 도구 화면이 안내하는 명령(소스 이름·epoch 포함)과 흔히 붙여 넣는 다른 꼴(dpkg -l·apk info -v·rpm -qa)
# 정답: dpkg --compare-versions (Debian), rpm.labelCompare (Rocky), apk version -t (Alpine)
set -e
HERE=$(cd "$(dirname "$0")" && pwd)
OUT=${1:-$HERE}
mkdir -p "$OUT"
T=$(mktemp -d)
trap 'rm -rf "$T" 2>/dev/null || :' EXIT
run() { docker run --rm "$1" sh -c "$2" 2>/dev/null; }
run debian:12 "cat /etc/os-release; dpkg-query -W -f='\${source:Package} \${source:Version}\n' | sort -u" > "$OUT/debian.txt"
run debian:12 "cat /etc/os-release; dpkg -l" > "$OUT/debian-l.txt"
run ubuntu:22.04 "cat /etc/os-release; dpkg-query -W -f='\${source:Package} \${source:Version}\n' | sort -u" > "$OUT/ubuntu.txt"
run alpine:3.19 "cat /etc/os-release; apk list --installed" > "$OUT/alpine.txt"
run alpine:3.19 "cat /etc/os-release; apk info -v" > "$OUT/alpine-v.txt"
run rockylinux:9 "cat /etc/os-release; rpm -qa --qf '%{NAME} %{EPOCHNUM}:%{VERSION}-%{RELEASE}\n'" > "$OUT/rocky.txt"
run rockylinux:9 "cat /etc/os-release; rpm -qa" > "$OUT/rocky-qa.txt"
node "$HERE/pairs.mjs" "$OUT" > "$T/pairs.tsv"
grep '^deb' "$T/pairs.tsv" | cut -f2,3 > "$T/deb.tsv"
grep '^rpm' "$T/pairs.tsv" | cut -f2,3 > "$T/rpm.tsv"
grep '^apk' "$T/pairs.tsv" | cut -f2,3 > "$T/apk.tsv"
docker run --rm -v "$T":/w:ro debian:12 sh -c 'while IFS="	" read a b; do if dpkg --compare-versions "$a" lt "$b"; then r=-1; elif dpkg --compare-versions "$a" eq "$b"; then r=0; else r=1; fi; printf "%s\t%s\t%s\n" "$a" "$b" "$r"; done < /w/deb.tsv' > "$T/deb.out"
docker run --rm -v "$T":/w:ro rockylinux:9 python3 -c '
import rpm, sys
def evr(s):
    e, rest = s.split(":", 1)
    v, r = rest.rsplit("-", 1)
    return (e, v, r)
for line in open("/w/rpm.tsv"):
    a, b = line.rstrip("\n").split("\t")
    print(f"{a}\t{b}\t{rpm.labelCompare(evr(a), evr(b))}")
' > "$T/rpm.out"
docker run --rm -v "$T":/w:ro alpine:3.19 sh -c 'while IFS="	" read a b; do r=$(apk version -t "$a" "$b"); case "$r" in "<") r=-1;; "=") r=0;; ">") r=1;; *) r="?$r";; esac; printf "%s\t%s\t%s\n" "$a" "$b" "$r"; done < /w/apk.tsv' > "$T/apk.out"
node -e '
const fs = require("fs");
const [t, out] = process.argv.slice(1);
const rows = (k) => fs.readFileSync(`${t}/${k}.out`, "utf8").trim().split("\n").map((l) => { const [a, b, r] = l.split("\t"); return [a, b, +r]; });
fs.writeFileSync(`${out}/compare.json`, JSON.stringify({ deb: rows("deb"), rpm: rows("rpm"), apk: rows("apk") }, null, 0).replace(/\],\[/g, "],\n[") + "\n");
' "$T" "$OUT"
