#!/bin/sh
# 컨테이너 안: /w/cmds.tsv 의 (id, 입력 파일, 명령) 을 /w/in/<입력>.json 을 data.json 으로 둔 폴더에서 셸마다 그대로 실행해
# /out/<이름>/<셸>/<id>.out·.err·.code 로 남긴다
set -e
name=$1; shift
for sh in "$@"; do
  mkdir -p /out/$name/$sh
  while IFS="$(printf '\t')" read -r id input cmd; do
    cmd=$(printf '%s' "$cmd" | tr '\001' '\n')
    d=$(mktemp -d); cp /w/in/$input.json $d/data.json
    (cd $d && $sh -c "$cmd" > /out/$name/$sh/$id.out 2> /out/$name/$sh/$id.err; echo $? > /out/$name/$sh/$id.code) || true
    rm -rf $d
  done < /w/cmds.tsv
done
echo "$name: $(jq --version)"
