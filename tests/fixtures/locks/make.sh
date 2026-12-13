#!/bin/sh
# DB 데드락·락 분석기(locks.ts) 시험 자료: Docker 의 MySQL 8.4·MariaDB 11.8·PostgreSQL 16 에서 데드락과 락 대기를 일부러 만들고 출력을 남긴다.
#   mysql-deadlock-rows.txt     두 트랜잭션이 행 두 개를 반대 순서로 잠금 → SHOW ENGINE INNODB STATUS\G
#   mysql-deadlock-gap.txt      없는 키를 SELECT … FOR UPDATE 한 뒤 둘 다 INSERT (갭 락 ↔ 삽입 의도 락)
#   mysql-deadlock-index.txt    보조 인덱스로 UPDATE 하는 쪽과 PK 로 UPDATE 하는 쪽 (인덱스 → PK 순서가 다름)
#   mysql-lockwait.txt          대기 중 performance_schema.data_locks·data_lock_waits·sys.innodb_lock_waits \G
#   mariadb-deadlock-rows.txt   MariaDB 의 같은 상황
#   pg-deadlock.log             PostgreSQL 서버 로그 (deadlock detected, log_lock_waits 의 still waiting)
#   pg-locks.txt                대기 중 pg_locks·pg_stat_activity·pg_blocking_pids 조회 결과
# 데이터는 가상 계좌·주문 표. 사용: sh tests/fixtures/locks/make.sh
set -e
cd "$(dirname "$0")"
PW=demo-pass

my_run() { # 이미지 이름 출력파일접두어
  img=$1; name=lk-$2
  docker rm -f $name >/dev/null 2>&1 || true
  docker run -d --name $name -e MYSQL_ROOT_PASSWORD=$PW -e MARIADB_ROOT_PASSWORD=$PW -e MYSQL_DATABASE=shop -e MARIADB_DATABASE=shop $img >/dev/null
  CLI=mysql; docker exec $name sh -c 'command -v mysql' >/dev/null 2>&1 || CLI=mariadb
  for i in $(seq 1 90); do docker exec $name $CLI -uroot -p$PW -e 'select 1' shop >/dev/null 2>&1 && break; sleep 1; done
  q() { docker exec -i $name $CLI -uroot -p$PW shop 2>/dev/null; }
  q <<'SQL'
create table account (id bigint primary key, owner varchar(30) not null, balance decimal(12,2) not null) engine=InnoDB;
insert into account values (1,'alice',1000),(2,'bob',1000),(3,'carol',1000);
create table orders (id bigint primary key, user_id bigint not null, status varchar(10) not null, key idx_user (user_id)) engine=InnoDB;
insert into orders values (10,1,'NEW'),(20,2,'NEW'),(30,3,'NEW'),(40,5,'NEW');
SQL
}
my_status() { docker exec lk-$1 sh -c "$2 -uroot -p$PW -e 'SHOW ENGINE INNODB STATUS\G' 2>/dev/null"; }

# 세션 둘을 시간 차로: A 문장들 / B 문장들 (사이사이 sleep)
pair() { name=lk-$1; cli=$2; a=$3; b=$4
  docker exec $name sh -c "$cli -uroot -p$PW shop -e \"$a\"" >/dev/null 2>&1 &
  docker exec $name sh -c "$cli -uroot -p$PW shop -e \"$b\"" >/dev/null 2>&1 &
  wait
}

my_run mysql:8.4 my
pair my mysql "begin; update account set balance=balance-100 where id=1; do sleep(1); update account set balance=balance+100 where id=2; commit;" \
              "do sleep(0.5); begin; update account set balance=balance-50 where id=2; do sleep(1); update account set balance=balance+50 where id=1; commit;"
my_status my mysql > mysql-deadlock-rows.txt
pair my mysql "begin; select * from orders where user_id=4 for update; do sleep(1); insert into orders values (41,4,'NEW'); commit;" \
              "do sleep(0.5); begin; select * from orders where user_id=4 for update; do sleep(1); insert into orders values (42,4,'NEW'); commit;"
my_status my mysql > mysql-deadlock-gap.txt
pair my mysql "begin; update orders set status='PAID' where user_id=1; do sleep(1); update orders set status='PAID' where id=20; commit;" \
              "do sleep(0.5); begin; update orders set status='SHIP' where id=20; do sleep(1); update orders set status='SHIP' where user_id=1; commit;"
my_status my mysql > mysql-deadlock-index.txt
# 락 대기: A 가 잡고 4초 쉬는 동안 B 가 기다림, 그 사이에 조회
docker exec lk-my sh -c "mysql -uroot -p$PW shop -e \"begin; update account set balance=0 where id=3; do sleep(4); commit;\"" >/dev/null 2>&1 &
sleep 0.5
docker exec lk-my sh -c "mysql -uroot -p$PW shop -e \"update account set balance=1 where id=3;\"" >/dev/null 2>&1 &
sleep 1
docker exec lk-my sh -c "mysql -uroot -p$PW -e \"
select * from performance_schema.data_locks\G
select * from performance_schema.data_lock_waits\G
select * from sys.innodb_lock_waits\G\" 2>/dev/null" > mysql-lockwait.txt
wait
docker rm -f lk-my >/dev/null

my_run mariadb:11.8 ma
pair ma mariadb "begin; update account set balance=balance-100 where id=1; do sleep(1); update account set balance=balance+100 where id=2; commit;" \
                "do sleep(0.5); begin; update account set balance=balance-50 where id=2; do sleep(1); update account set balance=balance+50 where id=1; commit;"
my_status ma mariadb > mariadb-deadlock-rows.txt
docker rm -f lk-ma >/dev/null

# PostgreSQL: 로그에 남는 것
docker rm -f lk-pg >/dev/null 2>&1 || true
docker run -d --name lk-pg -e POSTGRES_PASSWORD=$PW -e POSTGRES_DB=shop postgres:16-alpine \
  -c log_lock_waits=on -c deadlock_timeout=300ms -c log_line_prefix='%m [%p] %q%u@%d ' >/dev/null
for i in $(seq 1 60); do docker exec lk-pg pg_isready -U postgres >/dev/null 2>&1 && break; sleep 1; done
sleep 2
P() { docker exec -i lk-pg psql -U postgres -d shop -q "$@"; }
P <<'SQL'
create table account (id bigint primary key, owner varchar(30) not null, balance numeric(12,2) not null);
insert into account values (1,'alice',1000),(2,'bob',1000),(3,'carol',1000);
SQL
LOGSTART=$(docker logs lk-pg 2>&1 | wc -l)
P -c "begin; update account set balance=balance-100 where id=1; select pg_sleep(1); update account set balance=balance+100 where id=2; commit;" >/dev/null 2>&1 &
sleep 0.5
P -c "begin; update account set balance=balance-50 where id=2; select pg_sleep(1); update account set balance=balance+50 where id=1; commit;" >/dev/null 2>&1 &
wait
P -c "begin; update account set balance=0 where id=3; select pg_sleep(4); commit;" >/dev/null 2>&1 &
sleep 0.5
P -c "update account set balance=1 where id=3;" >/dev/null 2>&1 &
sleep 1.5
P > pg-locks.txt <<'SQL'
select pid, pg_blocking_pids(pid) as blocked_by, state, wait_event_type, wait_event, now() - xact_start as xact_age, left(query, 60) as query
  from pg_stat_activity where datname = 'shop' and pid <> pg_backend_pid() order by pid;
select l.locktype, l.relation::regclass, l.mode, l.granted, l.pid, l.transactionid, l.virtualxid
  from pg_locks l join pg_stat_activity a using (pid) where a.datname = 'shop' and l.pid <> pg_backend_pid() order by l.pid, l.granted desc;
SQL
wait
sleep 1
docker logs lk-pg 2>&1 | tail -n +$((LOGSTART + 1)) > pg-deadlock.log
docker rm -f lk-pg >/dev/null
ls -la
