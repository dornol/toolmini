#!/bin/sh
# 컨테이너 안(systemd 가 PID 1)에서 돌린다: 서비스 상태 열네 가지를 만들고 systemctl status 를 「@@@ <이름>」 뒤에 찍는다
unit() { n=$1; printf '%s\n' "[Unit]" "Description=$2" "[Service]" > "/etc/systemd/system/$n.service"; shift 2; for l in "$@"; do printf '%s\n' "$l" >> "/etc/systemd/system/$n.service"; done; } # echo 는 dash·bash 가 \ 를 다르게 다룬다
unit ok 'Demo app (runs)' 'ExecStart=/bin/sleep 100000'
unit crash 'Demo app (exits 3, start limit)' 'ExecStart=/bin/sh -c "echo starting; echo fatal: config missing >&2; exit 3"' 'Restart=on-failure' 'RestartSec=100ms'
unit restarting 'Demo app (waits to restart)' 'ExecStart=/bin/sh -c "exit 1"' 'Restart=always' 'RestartSec=60'
unit oom 'Demo app (memory limit)' 'ExecStart=/bin/sh -c "tail /dev/zero"' 'MemoryMax=16M' 'MemorySwapMax=0'
unit stopped 'Demo app (stopped)' 'ExecStart=/bin/sleep 100000'
unit noexec 'Demo app (missing binary)' 'ExecStart=/opt/demo/bin/missing-app'
unit nouser 'Demo app (missing user)' 'ExecStart=/bin/sleep 100000' 'User=demo-missing'
unit timeout 'Demo app (never notifies)' 'Type=notify' 'ExecStart=/bin/sleep 100000' 'TimeoutStartSec=2'
unit killed 'Demo app (SIGKILL)' 'ExecStart=/bin/sleep 100000'
unit enabled 'Demo app (enabled)' 'ExecStart=/bin/sleep 100000' '[Install]' 'WantedBy=multi-user.target'
unit disabled 'Demo app (not enabled)' 'ExecStart=/bin/sleep 100000' '[Install]' 'WantedBy=multi-user.target'
unit changed 'Demo app (edited, no daemon-reload)' 'ExecStart=/bin/sleep 100000'
unit term143 'Demo app (exits 143 on SIGTERM like the JVM)' 'ExecStart=/bin/sh -c "trap \"exit 143\" TERM; while sleep 1; do :; done"'
systemctl daemon-reload
systemctl enable enabled >/dev/null 2>&1
for s in ok crash restarting oom stopped noexec nouser killed enabled disabled term143 changed; do systemctl start --no-block $s; done
systemctl start timeout 2>/dev/null
sleep 3
systemctl stop stopped term143
printf '%s\n' 'Environment=APP_MODE=edited' >> /etc/systemd/system/changed.service
pid=$(systemctl show -p MainPID --value killed); kill -9 "$pid"; sleep 1
for s in ok crash restarting oom stopped noexec nouser timeout killed enabled disabled term143 changed; do
  echo "@@@ $s"
  SYSTEMD_COLORS=0 systemctl status $s.service --no-pager -n 10 2>&1
  echo "@@@ $s.rc"
  SYSTEMD_COLORS=0 systemctl status $s.service --no-pager >/dev/null 2>&1; echo $?
  echo "@@@ $s.show"
  systemctl show $s.service -p ActiveState -p SubState -p Result -p ExecMainCode -p ExecMainStatus -p NRestarts -p UnitFileState -p MemoryMax 2>&1
done
echo "@@@ nope"
SYSTEMD_COLORS=0 systemctl status nope.service --no-pager 2>&1
echo "@@@ nope.rc"
SYSTEMD_COLORS=0 systemctl status nope.service --no-pager >/dev/null 2>&1; echo $?
echo "@@@ many"
SYSTEMD_COLORS=0 systemctl status ok crash --no-pager -n 3 2>&1
echo "@@@ version"
systemctl --version | head -1
