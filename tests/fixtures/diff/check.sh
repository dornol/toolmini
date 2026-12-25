#!/bin/bash
# 컨테이너 안 (/g: gen.mjs 결과, /out): 우리 패치를 GNU patch·git apply 로 옛 글에 적용해 새 글과 같은지,
# GNU diff --minimal 의 바뀐 줄 수(-·+), 무시 옵션(-b·-w·-i) 아래 같은지, git diff -U99999 출력(patchSides 확인용)을 남긴다
set -e
apt-get update -qq >/dev/null && apt-get install -y -qq git patch diffutils >/dev/null 2>&1
W=$(mktemp -d); cd "$W"
git config --global user.email t@example.com; git config --global user.name t; git config --global core.autocrlf false
# git format-patch 의 날짜·해시가 실행마다 같도록 (끝의 "-- " 서명 뒤 줄은 git 버전)
export GIT_AUTHOR_DATE='2026-01-01T00:00:00+00:00' GIT_COMMITTER_DATE='2026-01-01T00:00:00+00:00'
mkdir -p /out/gitdiff /out/formatpatch
printf 'id\tpatch\tgit_apply\tdel\tadd\tsame_b\tsame_w\tsame_i\n' > /out/check.tsv
while read -r id; do
  cp "/g/$id.a" old; cp "/g/$id.patch" p
  if patch -s -o new old < p >/dev/null 2>&1 && cmp -s new "/g/$id.b"; then P=ok; else P=FAIL; fi
  rm -rf r; mkdir r; cp "/g/$id.a" "r/$id"; (cd r && git init -q && git add . && git commit -qm a)
  # createTwoFilesPatch 는 a/<id>·b/<id> 이름을 쓰므로 -p1 로 적용
  if (cd r && git apply -p1 --whitespace=nowarn ../p 2>/dev/null) && cmp -s "r/$id" "/g/$id.b"; then G=ok; else G=FAIL; fi
  # 바뀐 줄 수: 최소 diff 기준 (LCS 길이는 하나뿐이라 구현이 달라도 같아야 함)
  D=$(diff --minimal "/g/$id.a" "/g/$id.b" | grep -c '^<' || true)
  A=$(diff --minimal "/g/$id.a" "/g/$id.b" | grep -c '^>' || true)
  diff -q -b "/g/$id.a" "/g/$id.b" >/dev/null && SB=1 || SB=0
  diff -q -w "/g/$id.a" "/g/$id.b" >/dev/null && SW=1 || SW=0
  diff -q -i "/g/$id.a" "/g/$id.b" >/dev/null && SI=1 || SI=0
  printf '%s\t%s\t%s\t%s\t%s\t%s\t%s\t%s\n' "$id" "$P" "$G" "$D" "$A" "$SB" "$SW" "$SI" >> /out/check.tsv
  (cd r && cp "/g/$id.b" "$id" && git diff -U99999 > "/out/gitdiff/$id.diff") || true
  # 같은 바뀜을 커밋해 git format-patch 로 (메일로 보내는 꼴: 머리말 · diffstat · 끝의 "-- " 서명)
  (cd r && git diff --quiet || (git commit -qam "change $id" && git format-patch -1 -U99999 --stdout > "/out/formatpatch/$id.patch")) || true
done < /g/cases.txt
# 여러 파일·이름 바꿈·새 파일·지운 파일·바이너리가 섞인 실제 git diff
rm -rf m; mkdir m; cd m; git init -q
printf 'keep\nold line\nkeep2\n' > a.txt; printf 'to be removed\n' > gone.txt; printf 'rename me\nsame\nsame2\nsame3\n' > before.txt; printf '\x00\x01\x02' > bin.dat
git add . && git commit -qm base
printf 'keep\nnew line\nkeep2\n' > a.txt; git rm -q gone.txt; git mv before.txt after.txt; printf 'rename me!\nsame\nsame2\nsame3\n' > after.txt
printf 'brand new\nfile\n' > added.txt; printf '\x00\x09\x02' > bin.dat; git add -A
git diff --cached -M > /out/gitdiff/multi.diff
# 두 커밋을 이어 붙인 format-patch (가운데에도 서명): 위 여러 파일 바뀜 + 한 줄 더
git commit -qm multi; printf 'keep\nnew line\nkeep2\nlast\n' > a.txt; git commit -qam more
git format-patch -M --stdout HEAD~2 > /out/formatpatch/two-commits.patch
# 내용이 "- " 인 줄(빈 Markdown 목록)을 지우면 패치에 "-- " 줄이 생긴다: 서명과 헷갈리면 안 된다.
# 첫 파일은 hunk 끝이 그 줄이고 다음이 diff --git, 둘째 파일은 마지막 줄이 그 줄이라 바로 뒤가 진짜 서명
cd /; rm -rf dl; mkdir dl; cd dl; git init -q
printf 'title\n- \n' > a.md; printf 'list\nitem\n- \n' > b.md; git add . && git commit -qm base
printf 'title\n' > a.md; printf 'list\nitem\n' > b.md; git commit -qam "drop empty bullets"
git format-patch -1 --stdout > /out/formatpatch/dash-line.patch
git --version > /out/versions.txt; diff --version | head -1 >> /out/versions.txt; patch --version | head -1 >> /out/versions.txt
