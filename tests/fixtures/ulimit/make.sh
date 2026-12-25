#!/bin/sh
# /server-tools 한도 탭의 정답: 실제 ulimit -a / -aH 와 /proc/self/limits. 셸마다 모양이 다르다
#  bash (debian bookworm 5.2·ubuntu 20.04 5.0·centos 7 4.2), dash (debian 의 sh), busybox ash (alpine), zsh (debian 에 깔아서)
#  docker run --ulimit nofile=1024:4096 --ulimit nproc=512:1024 --ulimit core=1048576:2097152 --ulimit fsize=1073741824:2147483648 --ulimit memlock=65536:131072 으로 정한 한도 (정답: 소프트·하드)
#  <이름>.ulimit-a.txt · <이름>.ulimit-aH.txt · <이름>.limits.txt (cat /proc/self/limits)
#  java-<JDK>-maxfd-on|off.limits.txt : 같은 한도로 띄운 JVM 의 /proc/<pid>/limits (기본값·-XX:-MaxFDLimit)
# 이 폴더를 컨테이너에 마운트하지 않고 표준 출력으로 받아 나눈다
# 사용: sh tests/fixtures/ulimit/make.sh
set -e
cd "$(dirname "$0")"
rm -f -- *.txt
run() { # 이름 이미지 셸 [준비]
  docker run --rm --ulimit nofile=1024:4096 --ulimit nproc=512:1024 --ulimit core=1048576:2097152 --ulimit fsize=1073741824:2147483648 --ulimit memlock=65536:131072 "$2" sh -c "$4
    echo '@@@ ulimit-a'; $3 -c 'ulimit -a'
    echo '@@@ ulimit-aH'; $3 -c 'ulimit -aH'
    echo '@@@ limits'; cat /proc/self/limits" > "$1.all"
  awk -v n="$1" '/^@@@ /{f=n"."$2".txt"; next} {print > f}' "$1.all"
  rm -f -- "$1.all"
}
run bash-5.2 debian:bookworm bash
run dash debian:bookworm dash
run bash-5.0 ubuntu:20.04 bash
run bash-4.2 centos:7 bash
run busybox-ash alpine:3.20 sh
# JVM: 같은 한도로 띄운 java 의 /proc/<pid>/limits (HotSpot 은 Linux 에서 MaxFDLimit 로 열린 파일 소프트 한도를 하드까지 올린다), -XX:-MaxFDLimit 이면 그대로
for V in 17 21; do
  for fd in on off; do
    opt=""; [ $fd = off ] && opt="-XX:-MaxFDLimit"
    docker run --rm --ulimit nofile=1024:4096 --ulimit nproc=512:1024 --ulimit core=1048576:2097152 --ulimit fsize=1073741824:2147483648 --ulimit memlock=65536:131072 eclipse-temurin:$V-jdk sh -c "
      cd /tmp && printf 'class S{public static void main(String[] a)throws Exception{Thread.sleep(8000);}}' > S.java
      java $opt S.java & sleep 5; cat /proc/\$!/limits" > "java-$V-maxfd-$fd.limits.txt"
  done
done
run zsh debian:bookworm zsh 'apt-get update -qq >/dev/null && apt-get install -y -qq zsh >/dev/null;'
