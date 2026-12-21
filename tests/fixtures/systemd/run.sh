#!/bin/sh
# 컨테이너(systemd 가 PID 1) 안에서: /g 의 유닛·logrotate 설정을 실제로 써 보고 결과를 /out 에
set -u
O=/out
mkdir -p /opt/myapp/out /etc/myapp && cp /g/Env.java /opt/myapp/ && chown -R app:app /opt/myapp
# ── systemd ──
for u in /g/units/*.service; do
  n=$(basename "$u" .service)
  cp "$u" /etc/systemd/system/
  systemd-analyze verify "/etc/systemd/system/$n.service" > "$O/$n.verify.txt" 2>&1; echo "exit $?" >> "$O/$n.verify.txt"
done
systemctl daemon-reload
for u in /g/units/*.service; do
  n=$(basename "$u" .service)
  systemctl start "$n"
  i=0; until [ -s "/opt/myapp/out/$n.txt" ] || [ $i -gt 120 ]; do sleep 0.5; i=$((i+1)); done
  cp "/opt/myapp/out/$n.txt" "$O/$n.got.txt" 2>/dev/null || echo "(시작 실패)" > "$O/$n.got.txt"
  systemctl show -p Description "$n" > "$O/$n.show.txt"
  systemctl stop "$n"
  systemctl show -p Result -p ExecMainCode -p ExecMainStatus "$n" >> "$O/$n.show.txt"
  journalctl -u "$n" --no-pager -o cat > "$O/$n.journal.txt" 2>&1
done
# ── logrotate ── 앱이 계속 쓰는 동안 세 번 돌리고, 줄이 하나도 빠지거나 겹치지 않는지 본다
lr() { # 이름 폴더 쓰는방식
  name=$1; dir=$2
  mkdir -p "$dir" && chown app:app "$dir" && chmod 0750 "$dir"
  if [ "$name" = copytruncate ]; then
    su -s /bin/sh app -c "i=0; while [ \$i -lt 3000 ]; do echo \$i; i=\$((i+1)); sleep 0.002; done >> $dir/app.log" &
  else
    # create: USR1 을 받으면 파일을 다시 연다 (logback·nginx 가 하는 일)
    sh -c "echo \$\$ > /run/writer2.pid; exec 3>>$dir/app.log; trap 'exec 3>>$dir/app.log' USR1; i=0; while [ \$i -lt 3000 ]; do echo \$i >&3; i=\$((i+1)); sleep 0.002; done" &
  fi
  w=$!
  sleep 1
  logrotate -d -s /tmp/st-$name "/g/logrotate/$name.conf" > "$O/lr-$name.debug.txt" 2>&1
  for k in 1 2 3; do logrotate -f -s /tmp/st-$name "/g/logrotate/$name.conf" > "$O/lr-$name.run$k.txt" 2>&1; echo "exit $?" >> "$O/lr-$name.run$k.txt"; sleep 1.2; done
  wait $w
  ( cd "$dir" && ls | sed -E 's/[0-9]{8}-[0-9]{9,}/DATE-EPOCH/' | sort ) > "$O/lr-$name.files.txt"
  ( cd "$dir" && for f in *; do case $f in *.gz) zcat "$f" ;; *) cat "$f" ;; esac; done ) | sort -n > /tmp/all
  dup=$(( $(wc -l < /tmp/all) - $(sort -u /tmp/all | wc -l) ))
  miss=$(seq 0 2999 | sort > /tmp/want; sort -u /tmp/all | comm -23 /tmp/want - | wc -l)
  # copytruncate 는 복사와 비우기 사이에 쓴 줄을 잃을 수 있다 (몇 줄인지는 그때그때 달라 "10줄 이하"로 적는다)
  if [ "$name" = copytruncate ]; then m="missing<=10 $([ $miss -le 10 ] && echo yes || echo "no ($miss)")"; else m="missing $miss"; fi
  { echo "duplicates $dup"; echo "$m"; } > "$O/lr-$name.lines.txt"
  stat -c '%U %G %a' "$dir/app.log" >> "$O/lr-$name.lines.txt"
}
lr copytruncate /var/log/myapp
lr create /var/log/myapp2
{ systemctl --version | head -1; logrotate --version 2>&1 | head -1; java -version 2>&1 | head -1; } > "$O/versions.txt"
