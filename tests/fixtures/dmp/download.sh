#!/bin/sh
# rust-minidump 시험 덤프(MIT)를 고정 커밋에서 받아 <폴더>에 둔다 (SHA-256 확인). 남의 컴퓨터에서 만든 것이라 경로가 들어 있을 수 있어 저장소에는 두지 않는다
# 사용: sh download.sh <폴더>   (단위 시험 dmp-ref 는 TOOLMINI_DMP_CACHE 또는 ~/.cache/toolmini/dmp 를 본다)
set -e
D=${1:-${TOOLMINI_DMP_CACHE:-$HOME/.cache/toolmini/dmp}}
mkdir -p "$D"
C=f20c235c65b26f05c2f77b1f05cc04c377bb9906
while read -r sum f; do
  [ -f "$D/$f" ] && echo "$sum  $D/$f" | shasum -a 256 -c - >/dev/null 2>&1 && continue
  curl -fsSL "https://raw.githubusercontent.com/rust-minidump/rust-minidump/$C/testdata/$f" -o "$D/$f"
  echo "$sum  $D/$f" | shasum -a 256 -c - >/dev/null
done <<LIST
24b0ea7794b2d2523c46c9aea72c03ccbb0ab88ad76d8258d3752c7b71d233ff test.dmp
5edaec6b6d8e360c8f26c5907d3ccb29d79cfd4c66d617b23005a2f1396aff9b invalid-parameter.dmp
eeac82c333080aa59a5815424b09eeb7f3f223f8fe18b7c50a361bd9c9d75148 simple-crashpad.dmp
ec4b64062545eb9874d25037bf0624c96a49098eed20b595344c72d344381576 linux-mini.dmp
7e1dd1f116eb648565f50192995c43c222bd33e9a342c0735d13018f688f5a77 full-dump.dmp
LIST
