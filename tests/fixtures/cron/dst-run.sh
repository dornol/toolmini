#!/bin/sh
# 컨테이너 안에서 돈다: 몇 분 뒤 시차가 바뀌는 TZ 로 cron 을 돌리고 작업 실행 시각을 남긴다.
# 인자: fwd(시계가 7분 앞으로) | bwd(시계가 3분 뒤로).  결과(stdout): 바뀌는 순간과 작업마다 실행된 UTC 시각
set -e
MODE=$1
now=$(date -u +%s)
T=$(( (now / 60 + 4) * 60 ))   # 바뀌는 순간 (UTC, 4분 뒤 정각 분)
doy() { y=$(date -u -d @$1 +%Y); j=$(date -u -d @$1 +%j | sed 's/^0*//'); m=$(date -u -d @$1 +%m)
  # POSIX Jn 은 2월 29일을 세지 않는다
  if [ $((y % 4)) -eq 0 ] && [ "$m" -gt 2 ]; then j=$((j - 1)); fi; echo $j; }
hm() { date -u -d @$1 +%H:%M:%S; }
J=$(doy $T)
if [ "$MODE" = fwd ]; then
  # 표준시 UTC+0, T 에 7분 앞당김 (T 의 벽시계 = UTC). 건너뛰는 벽시계 분: T … T+6
  export TZ="UTC0FWD-0:07,J$J/$(hm $T),J365/23:59"
  in=$((T + 180)); after=$((T + 540))
  cron_line() { echo "$(date -u -d @$2 +'%-M %-H') * * * $3"; }
  { cron_line x $in "echo \$(date -u +\%T) fixed-in >> /tmp/log"
    echo "$(date -u -d @$in +%-M) * * * * echo \$(date -u +\%T) hourstar-in >> /tmp/log"
    cron_line x $after "echo \$(date -u +\%T) fixed-after >> /tmp/log"
    echo "* * * * * echo \$(date -u +\%T) every >> /tmp/log"; } > /tmp/ct
  END=$((T + 600))
else
  # 일광절약 UTC+0:03 이 T 에 끝나 벽시계가 T+3 에서 T 로 돌아간다. 두 번 오는 벽시계 분: T, T+1, T+2
  # (T-3~T-1 UTC 에 한 번, T~T+2 UTC 에 또 한 번)
  E=$((T + 180))    # 끝나는 순간의 일광절약 벽시계
  export TZ="UTC0BWD-0:03,J1/0,J$J/$(hm $E)"
  in=$((T + 60))
  { echo "$(date -u -d @$in +'%-M %-H') * * * echo \$(date -u +\%T) fixed-in >> /tmp/log"
    echo "$(date -u -d @$in +%-M) * * * * echo \$(date -u +\%T) hourstar-in >> /tmp/log"
    echo "* * * * * echo \$(date -u +\%T) every >> /tmp/log"; } > /tmp/ct
  END=$((T + 300))
fi
echo "mode $MODE, change at $(hm $T) UTC, TZ=$TZ"
echo "wall now $(date +%T), crontab:"; sed 's/^/  /' /tmp/ct
crontab /tmp/ct
if command -v crond >/dev/null; then crond -n -s & else cron -f & fi
while [ $(date -u +%s) -lt $END ]; do sleep 5; done
echo "runs:"; sort /tmp/log | sed 's/^/  /'
