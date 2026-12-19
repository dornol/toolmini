// JVM 크래시 로그(hs_err_pid*.log) 예시. 실제 JVM 이 남기는 형식을 따르되 값·이름·경로는 지어낸 것이다.
// 화면의 예시 버튼과 단위 테스트에서 쓴다.

/** JDK 17 · Alpine 컨테이너 · 네이티브 라이브러리(zstd-jni) 안의 SIGSEGV */
export const NATIVE = `#
# A fatal error has been detected by the Java Runtime Environment:
#
#  SIGSEGV (0xb) at pc=0x00007f3a8c1d2e4f, pid=1, tid=87
#
# JRE version: OpenJDK Runtime Environment Temurin-17.0.12+7 (17.0.12+7) (build 17.0.12+7)
# Java VM: OpenJDK 64-Bit Server VM Temurin-17.0.12+7 (17.0.12+7, mixed mode, sharing, tiered, compressed oops, compressed class ptrs, g1 gc, linux-amd64)
# Problematic frame:
# C  [libzstd-jni-1.5.5-11.so+0x5ae4f]  ZSTD_decompressStream+0x2f
#
# Core dump will be written. Default location: /app/core
#
# If you would like to submit a bug report, please visit:
#   https://github.com/adoptium/adoptium-support/issues
# The crash happened outside the Java Virtual Machine in native code.
# See problematic frame for where to report the bug.
#

---------------  S U M M A R Y ------------

Command Line: -Xms512m -Xmx512m -javaagent:/opt/agent/demo-apm-agent.jar -Dspring.datasource.password=s3cr3t-demo -Dspring.profiles.active=prod /app/app.jar

Host: Intel(R) Xeon(R) Platinum 8259CL CPU @ 2.50GHz, 2 cores, 1G, Alpine Linux v3.19
Time: Tue Mar  3 10:15:42 2026 KST elapsed time: 52311.402871 seconds (0d 14h 31m 51s)

---------------  T H R E A D  ---------------

Current thread (0x00007f3a9c0b2800):  JavaThread "kafka-consumer-3" daemon [_thread_in_native, id=87, stack(0x00007f3a7d2f0000,0x00007f3a7d3f0000)]

Stack: [0x00007f3a7d2f0000,0x00007f3a7d3f0000],  sp=0x00007f3a7d3ee5a0,  free space=1017k
Native frames: (J=compiled Java code, j=interpreted, Vv=VM code, C=native code)
C  [libzstd-jni-1.5.5-11.so+0x5ae4f]  ZSTD_decompressStream+0x2f
C  [libzstd-jni-1.5.5-11.so+0x1b2a0]  Java_com_github_luben_zstd_ZstdInputStreamNoFinalizer_decompressStream+0x90
j  com.github.luben.zstd.ZstdInputStreamNoFinalizer.decompressStream(J[BI[BI)I+0
j  com.github.luben.zstd.ZstdInputStreamNoFinalizer.readInternal([BIZ)I+215
J 2817 c2 com.example.events.EventReader.next()Lcom/example/events/Event; (88 bytes) @ 0x00007f3a8d4a1c10 [0x00007f3a8d4a1b40+0x00000000000000d0]
j  com.example.events.ConsumerLoop.run()V+41
j  java.lang.Thread.run()V+11 java.base@17.0.12
v  ~StubRoutines::call_stub
V  [libjvm.so+0x83c2a5]  JavaCalls::call_helper(JavaValue*, methodHandle const&, JavaCallArguments*, JavaThread*)+0x315
V  [libjvm.so+0x83dd6b]  JavaCalls::call_virtual(JavaValue*, Handle, Klass*, Symbol*, Symbol*, JavaThread*)+0x1cb
C  [ld-musl-x86_64.so.1+0x5a6e1]

Java frames: (J=compiled Java code, j=interpreted, Vv=VM code)
j  com.github.luben.zstd.ZstdInputStreamNoFinalizer.decompressStream(J[BI[BI)I+0
j  com.github.luben.zstd.ZstdInputStreamNoFinalizer.readInternal([BIZ)I+215
J 2817 c2 com.example.events.EventReader.next()Lcom/example/events/Event; (88 bytes) @ 0x00007f3a8d4a1c10 [0x00007f3a8d4a1b40+0x00000000000000d0]
j  com.example.events.ConsumerLoop.run()V+41
j  java.lang.Thread.run()V+11 java.base@17.0.12
v  ~StubRoutines::call_stub

siginfo: si_signo: 11 (SIGSEGV), si_code: 1 (SEGV_MAPERR), si_addr: 0x0000000000000010

Registers:
RAX=0x0000000000000000, RBX=0x00007f3a7d3ee6c0, RCX=0x0000000000000008, RDX=0x0000000000000000
RSP=0x00007f3a7d3ee5a0, RBP=0x00007f3a7d3ee600, RSI=0x00007f3a6c012340, RDI=0x0000000000000000

---------------  P R O C E S S  ---------------

Threads class SMR info:
_java_thread_list=0x00007f3a9c1a3f40, length=38, elements={
0x00007f3a9c014800, 0x00007f3a9c0a1000, 0x00007f3a9c0b2800
}

Java Threads: ( => current thread )
  0x00007f3a9c014800 JavaThread "main" [_thread_blocked, id=7, stack(0x00007f3aa2c00000,0x00007f3aa2d00000)]
  0x00007f3a9c0a1000 JavaThread "Reference Handler" daemon [_thread_blocked, id=14, stack(0x00007f3a7f0f0000,0x00007f3a7f1f0000)]
=>0x00007f3a9c0b2800 JavaThread "kafka-consumer-3" daemon [_thread_in_native, id=87, stack(0x00007f3a7d2f0000,0x00007f3a7d3f0000)]

Other Threads:
  0x00007f3a9c09a000 VMThread "VM Thread" [stack: 0x00007f3a7f1f0000,0x00007f3a7f2f0000] [id=13]

Heap address: 0x00000000e0000000, size: 512 MB, Compressed Oops mode: 32-bit

Heap:
 garbage-first heap   total 524288K, used 301234K [0x00000000e0000000, 0x0000000100000000)
  region size 1024K, 120 young (122880K), 8 survivors (8192K)
 Metaspace       used 98765K, committed 99840K, reserved 1138688K
  class space    used 12345K, committed 12800K, reserved 1048576K

Dynamic libraries:
55d7c0a00000-55d7c0a01000 r--p 00000000 00:2f 1234                       /opt/java/openjdk/bin/java
7f3aa2e00000-7f3aa3e7b000 r-xp 00000000 00:2f 2345                       /opt/java/openjdk/lib/server/libjvm.so
7f3a8c180000-7f3a8c240000 r-xp 00000000 00:30 3456                       /tmp/libzstd-jni-1.5.5-11.so
7f3aa4100000-7f3aa41a0000 r-xp 00000000 00:2f 4567                       /lib/ld-musl-x86_64.so.1
7f3aa4300000-7f3aa4320000 r-xp 00000000 00:2f 5678                       /opt/java/openjdk/lib/libjava.so

VM Arguments:
jvm_args: -Xms512m -Xmx512m -javaagent:/opt/agent/demo-apm-agent.jar -Dspring.datasource.password=s3cr3t-demo -Dspring.profiles.active=prod
java_command: /app/app.jar
java_class_path (initial): /app/app.jar
Launcher Type: SUN_STANDARD

Environment Variables:
PATH=/opt/java/openjdk/bin:/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin
JAVA_HOME=/opt/java/openjdk

---------------  S Y S T E M  ---------------

OS:
NAME="Alpine Linux"
ID=alpine
VERSION_ID=3.19.1
uname: Linux 6.1.0-18-cloud-amd64 #1 SMP PREEMPT_DYNAMIC Debian 6.1.76-1 (2024-02-01) x86_64
OS uptime: 21 days 3:12 hours
libc: musl 1.2.4
rlimit (soft/hard): STACK 8192k/infinity , CORE infinity/infinity , NPROC infinity/infinity , NOFILE 1048576/1048576 , AS infinity/infinity , CPU infinity/infinity , DATA infinity/infinity , FSIZE infinity/infinity , MEMLOCK 8192k/8192k
load average: 1.21 0.98 0.85

container (cgroup) information:
container_type: cgroupv2
cpu_cpuset_cpus: 0-1
active_processor_count: 2
cpu_quota: 200000
cpu_period: 100000
memory_limit_in_bytes: 1048576 k
memory_and_swap_limit_in_bytes: 1048576 k
memory_soft_limit_in_bytes: unlimited
memory_usage_in_bytes: 702345 k
memory_max_usage_in_bytes: not supported

Memory: 4k page, physical 16252928k(3456789k free), swap 0k(0k free)

vm_info: OpenJDK 64-Bit Server VM (17.0.12+7) for linux-amd64 JRE (17.0.12+7), built on Jul 16 2024 22:08:44 by "admin" with gcc 11.3.0

END.
`;

/** JDK 21 · 컨테이너 1GB 에 힙 90% · 스레드를 만들다 네이티브 메모리 부족 */
export const OOM = `#
# There is insufficient memory for the Java Runtime Environment to continue.
# Native memory allocation (mmap) failed to map 16384 bytes. Error detail: committing reserved memory.
# Possible reasons:
#   The system is out of physical RAM or swap space
#   This process is running with CompressedOops enabled, and the Java Heap may be blocking the growth of the native heap
# Possible solutions:
#   Reduce memory load on the system
#   Increase physical memory or swap space
#   Check if swap backing store is full
#   Decrease Java heap size (-Xmx/-Xms)
#   Decrease number of Java threads
#   Decrease Java thread stack sizes (-Xss)
#   Set larger code cache with -XX:ReservedCodeCacheSize=
#   JVM is running with Unscaled Compressed Oops mode in which the Java heap is
#     placed in the first 4GB address space. The Java Heap base address is the
#     maximum limit for the native heap growth. Please use -XX:HeapBaseMinAddress
#     to set the Java Heap base and to place the Java Heap above 4GB virtual address.
# This output file may be truncated or incomplete.
#
#  Out of Memory Error (os_linux.cpp:2804), pid=1, tid=1188
#
# JRE version: OpenJDK Runtime Environment (21.0.5+11) (build 21.0.5+11-LTS)
# Java VM: OpenJDK 64-Bit Server VM (21.0.5+11-LTS, mixed mode, sharing, tiered, compressed oops, compressed class ptrs, g1 gc, linux-amd64)
# No core dump will be written. Core dumps have been disabled. To enable core dumping, try "ulimit -c unlimited" before starting Java again
#

---------------  S U M M A R Y ------------

Command Line: -XX:MaxRAMPercentage=90.0 -Xss1m -Dserver.port=8080 /workspace/order-api.jar

Host: AMD EPYC 7R13 Processor, 4 cores, 1G, Ubuntu 22.04.4 LTS
Time: Wed Mar  4 02:41:09 2026 UTC elapsed time: 186402.118734 seconds (2d 3h 46m 42s)

---------------  T H R E A D  ---------------

Current thread (0x00007f81e40a3000):  JavaThread "http-nio-8080-exec-187" daemon [_thread_new, id=1188, stack(0x00007f80b2a00000,0x00007f80b2b00000) (1024K)]

Stack: [0x00007f80b2a00000,0x00007f80b2b00000],  sp=0x00007f80b2afe9b0,  free space=1018k
Native frames: (J=compiled Java code, j=interpreted, Vv=VM code, C=native code)
V  [libjvm.so+0xf1d2a3]  VMError::report_and_die(int, char const*, char const*, __va_list_tag*, Thread*, unsigned char*, void*, void*, char const*, int, unsigned long)+0x1a3
V  [libjvm.so+0x6c8a1b]  report_vm_out_of_memory(char const*, int, unsigned long, VMErrorType, char const*, ...)+0xcb
V  [libjvm.so+0xc4e2f0]  os::pd_commit_memory_or_exit(char*, unsigned long, unsigned long, bool, char const*)+0xf0
V  [libjvm.so+0xe8a3c1]  JavaThread::run()+0x41
C  [libc.so.6+0x94ac3]

---------------  P R O C E S S  ---------------

Threads class SMR info:
_java_thread_list=0x00007f81a8012c40, length=1043, elements={
0x00007f81e4014800, 0x00007f81e40a3000
}

Java Threads: ( => current thread )
  0x00007f81e4014800 JavaThread "main" [_thread_blocked, id=7, stack(0x00007f81ea100000,0x00007f81ea200000) (1024K)]
=>0x00007f81e40a3000 JavaThread "http-nio-8080-exec-187" daemon [_thread_new, id=1188, stack(0x00007f80b2a00000,0x00007f80b2b00000) (1024K)]

Heap address: 0x00000000c6600000, size: 922 MB, Compressed Oops mode: 32-bit

Heap:
 garbage-first heap   total 944128K, used 803211K [0x00000000c6600000, 0x0000000100000000)
  region size 1024K, 12 young (12288K), 3 survivors (3072K)
 Metaspace       used 142313K, committed 143680K, reserved 1179648K
  class space    used 18342K, committed 18944K, reserved 1048576K

Dynamic libraries:
5610a1e00000-5610a1e01000 r--p 00000000 08:01 1111                       /usr/lib/jvm/java-21-openjdk-amd64/bin/java
7f81eb000000-7f81ec11c000 r-xp 00000000 08:01 2222                       /usr/lib/jvm/java-21-openjdk-amd64/lib/server/libjvm.so
7f81ec600000-7f81ec795000 r-xp 00000000 08:01 3333                       /usr/lib/x86_64-linux-gnu/libc.so.6

VM Arguments:
jvm_args: -XX:MaxRAMPercentage=90.0 -Xss1m -Dserver.port=8080
java_command: /workspace/order-api.jar
Launcher Type: SUN_STANDARD

---------------  S Y S T E M  ---------------

OS:
DISTRIB_ID=Ubuntu
DISTRIB_RELEASE=22.04
uname: Linux 5.10.230-223.885.amzn2.x86_64 #1 SMP Tue Dec 3 14:36:00 UTC 2024 x86_64
libc: glibc 2.35 NPTL 2.35
rlimit (soft/hard): STACK 8192k/infinity , CORE 0k/infinity , NPROC infinity/infinity , NOFILE 1048576/1048576 , AS infinity/infinity , CPU infinity/infinity , DATA infinity/infinity , FSIZE infinity/infinity , MEMLOCK 64k/64k
load average: 3.88 3.12 2.41

container (cgroup) information:
container_type: cgroupv2
cpu_cpuset_cpus: 0-3
active_processor_count: 4
memory_limit_in_bytes: 1048576 k
memory_and_swap_limit_in_bytes: 1048576 k
memory_soft_limit_in_bytes: unlimited
memory_usage_in_bytes: 1046120 k
memory_max_usage_in_bytes: not supported

Memory: 4k page, physical 1048576k(2456k free), swap 0k(0k free)

vm_info: OpenJDK 64-Bit Server VM (21.0.5+11-LTS) for linux-amd64 JRE (21.0.5+11-LTS), built on 2024-10-15T00:00:00Z by "buildd" with gcc 11.4.0

END.
`;

/** JDK 11 · Parallel GC · C2 로 컴파일된 메서드 안의 SIGSEGV */
export const JIT = `#
# A fatal error has been detected by the Java Runtime Environment:
#
#  SIGSEGV (0xb) at pc=0x00007f1c2d3e4a5b, pid=2345, tid=2378
#
# JRE version: OpenJDK Runtime Environment (11.0.22+7) (build 11.0.22+7)
# Java VM: OpenJDK 64-Bit Server VM (11.0.22+7, mixed mode, tiered, compressed oops, parallel gc, linux-amd64)
# Problematic frame:
# J 15234 c2 com.example.pricing.RuleEngine.evaluate(Lcom/example/pricing/Context;)Ljava/math/BigDecimal; (412 bytes) @ 0x00007f1c2d3e4a5b [0x00007f1c2d3e4800+0x000000000000025b]
#
# Core dump will be written. Default location: Core dumps may be processed with "/usr/share/apport/apport %p %s %c %d %P %E" (or dumping to /srv/pricing/core.2345)
#
# If you would like to submit a bug report, please visit:
#   https://bugreport.java.com/bugreport/crash.jsp
#

---------------  S U M M A R Y ------------

Command Line: -Xmx4g -XX:+UseParallelGC -Dlogging.config=/srv/pricing/logback.xml /srv/pricing/pricing.jar

Host: Intel(R) Xeon(R) Gold 6248R CPU @ 3.00GHz, 16 cores, 31G, Rocky Linux release 8.9 (Green Obsidian)
Time: Thu Mar  5 14:02:11 2026 KST elapsed time: 7322.551203 seconds (0d 2h 2m 2s)

---------------  T H R E A D  ---------------

Current thread (0x00007f1c5c0f6800):  JavaThread "pricing-worker-7" [_thread_in_Java, id=2378, stack(0x00007f1c0d8f8000,0x00007f1c0d9f9000)]

Stack: [0x00007f1c0d8f8000,0x00007f1c0d9f9000],  sp=0x00007f1c0d9f6c20,  free space=1019k
Native frames: (J=compiled Java code, A=aot compiled Java code, j=interpreted, Vv=VM code, C=native code)
J 15234 c2 com.example.pricing.RuleEngine.evaluate(Lcom/example/pricing/Context;)Ljava/math/BigDecimal; (412 bytes) @ 0x00007f1c2d3e4a5b [0x00007f1c2d3e4800+0x000000000000025b]
J 14987 c2 com.example.pricing.PriceService.quote(Lcom/example/pricing/Order;)Lcom/example/pricing/Quote; (233 bytes) @ 0x00007f1c2d1a9e3c [0x00007f1c2d1a9c00+0x000000000000023c]
J 12011 c1 com.example.pricing.QuoteTask.call()Ljava/lang/Object; (5 bytes) @ 0x00007f1c25b1d7a4 [0x00007f1c25b1d6e0+0x00000000000000c4]
J 9918 c2 java.util.concurrent.FutureTask.run()V java.base@11.0.22 (126 bytes) @ 0x00007f1c2cf3b1d0 [0x00007f1c2cf3b0a0+0x0000000000000130]
J 9440 c2 java.util.concurrent.ThreadPoolExecutor.runWorker(Ljava/util/concurrent/ThreadPoolExecutor$Worker;)V java.base@11.0.22 (187 bytes) @ 0x00007f1c2ce5a2e8 [0x00007f1c2ce5a120+0x00000000000001c8]
j  java.util.concurrent.ThreadPoolExecutor$Worker.run()V+5 java.base@11.0.22
j  java.lang.Thread.run()V+11 java.base@11.0.22
v  ~StubRoutines::call_stub
V  [libjvm.so+0x8b1f3a]  JavaCalls::call_helper(JavaValue*, methodHandle const&, JavaCallArguments*, Thread*)+0x37a
C  [libpthread.so.0+0x81ca]  start_thread+0xea

siginfo: si_signo: 11 (SIGSEGV), si_code: 1 (SEGV_MAPERR), si_addr: 0x00000000000000c8

Registers:
RAX=0x0000000000000000, RBX=0x00000007c1a2b3c8, RCX=0x0000000000000019, RDX=0x0000000000000000

---------------  P R O C E S S  ---------------

Threads class SMR info:
_java_thread_list=0x00007f1c3c0a2b10, length=214, elements={
0x00007f1c5c016800, 0x00007f1c5c0f6800
}

Java Threads: ( => current thread )
  0x00007f1c5c016800 JavaThread "main" [_thread_blocked, id=2346, stack(0x00007f1c63c4e000,0x00007f1c63d4f000)]
=>0x00007f1c5c0f6800 JavaThread "pricing-worker-7" [_thread_in_Java, id=2378, stack(0x00007f1c0d8f8000,0x00007f1c0d9f9000)]

Heap address: 0x0000000700000000, size: 4096 MB, Compressed Oops mode: Zero based, Oop shift amount: 3

Heap:
 PSYoungGen      total 1223168K, used 512340K [0x00000007aab00000, 0x0000000800000000, 0x0000000800000000)
  eden space 1048576K, 41% used [0x00000007aab00000,0x00000007c4f5d3a8,0x00000007eab00000)
 ParOldGen       total 2796544K, used 1834220K [0x0000000700000000, 0x00000007aab00000, 0x00000007aab00000)
 Metaspace       used 121044K, capacity 126300K, committed 126464K, reserved 1159168K
  class space    used 14321K, capacity 16290K, committed 16384K, reserved 1048576K

Dynamic libraries:
00400000-00401000 r-xp 00000000 fd:00 1001                               /usr/lib/jvm/java-11-openjdk/bin/java
7f1c62a00000-7f1c63a9c000 r-xp 00000000 fd:00 1002                       /usr/lib/jvm/java-11-openjdk/lib/server/libjvm.so
7f1c64000000-7f1c64019000 r-xp 00000000 fd:00 1003                       /usr/lib64/libpthread-2.28.so

VM Arguments:
jvm_args: -Xmx4g -XX:+UseParallelGC -Dlogging.config=/srv/pricing/logback.xml
java_command: /srv/pricing/pricing.jar
Launcher Type: SUN_STANDARD

---------------  S Y S T E M  ---------------

OS:Rocky Linux release 8.9 (Green Obsidian)
uname:Linux 4.18.0-513.5.1.el8_9.x86_64 #1 SMP Fri Nov 17 03:31:10 UTC 2023 x86_64
libc:glibc 2.28 NPTL 2.28
rlimit: STACK 8192k, CORE infinity, NPROC 127421, NOFILE 65536, AS infinity, DATA infinity, FSIZE infinity
load average:5.42 4.90 4.31

Memory: 4k page, physical 32505856k(9876543k free), swap 4194300k(4194300k free)

vm_info: OpenJDK 64-Bit Server VM (11.0.22+7) for linux-amd64 JRE (11.0.22+7), built on Jan 16 2024 00:00:00 by "mockbuild" with gcc 8.5.0

END.
`;

/** JDK 8 · Windows 데스크톱 앱 · GC 스레드가 JVM 안에서 접근 위반 */
export const JDK8_WINDOWS = `#
# A fatal error has been detected by the Java Runtime Environment:
#
#  EXCEPTION_ACCESS_VIOLATION (0xc0000005) at pc=0x000000006c8a3f21, pid=6120, tid=0x0000000000001a2c
#
# JRE version: Java(TM) SE Runtime Environment (8.0_202-b08) (build 1.8.0_202-b08)
# Java VM: Java HotSpot(TM) 64-Bit Server VM (25.202-b08 mixed mode windows-amd64 compressed oops)
# Problematic frame:
# V  [jvm.dll+0x1e3f21]
#
# Failed to write core dump. Minidumps are not enabled by default on client versions of Windows
#
# If you would like to submit a bug report, please visit:
#   http://bugreport.java.com/bugreport/crash.jsp
#

---------------  T H R E A D  ---------------

Current thread (0x0000000002a5e800):  GCTaskThread [stack: 0x0000000012b40000,0x0000000012c40000] [id=6700]

siginfo: ExceptionCode=0xc0000005, reading address 0x0000000000000008

Registers:
RAX=0x0000000000000000, RBX=0x00000000e3c1a000, RCX=0x0000000000000000, RDX=0x0000000000000008

Stack: [0x0000000012b40000,0x0000000012c40000],  sp=0x0000000012c3f6e0,  free space=1021k
Native frames: (J=compiled Java code, j=interpreted, Vv=VM code, C=native code)
V  [jvm.dll+0x1e3f21]
V  [jvm.dll+0x1e4a10]
V  [jvm.dll+0x2c11b5]
C  [msvcr100.dll+0x21d9f]
C  [msvcr100.dll+0x21e3b]
C  [KERNEL32.DLL+0x17034]
C  [ntdll.dll+0x52651]


---------------  P R O C E S S  ---------------

Java Threads: ( => current thread )
  0x000000001e3c1800 JavaThread "AWT-EventQueue-0" [_thread_blocked, id=8840, stack(0x0000000020a10000,0x0000000020b10000)]
  0x000000001e3b2000 JavaThread "AWT-Windows" daemon [_thread_in_native, id=7720, stack(0x0000000020810000,0x0000000020910000)]
  0x0000000002a63000 JavaThread "main" [_thread_in_native, id=7012, stack(0x0000000002910000,0x0000000002a10000)]

Other Threads:
  0x000000001c8e5000 VMThread [stack: 0x000000001e800000,0x000000001e900000] [id=5132]
=>0x0000000002a5e800 GCTaskThread [stack: 0x0000000012b40000,0x0000000012c40000] [id=6700]

VM state:at safepoint (normal execution)

Heap:
 PSYoungGen      total 611840K, used 123456K [0x00000000d5580000, 0x0000000100000000, 0x0000000100000000)
  eden space 524800K, 20% used [0x00000000d5580000,0x00000000dcd2a3b0,0x00000000f5600000)
 ParOldGen       total 1398272K, used 1200000K [0x0000000080000000, 0x00000000d5580000, 0x00000000d5580000)
 Metaspace       used 65432K, capacity 67000K, committed 67328K, reserved 1107968K
  class space    used 7890K, capacity 8200K, committed 8320K, reserved 1048576K

Dynamic libraries:
0x00007ff6c1a20000 - 0x00007ff6c1a57000 	C:\\Program Files\\Java\\jre1.8.0_202\\bin\\javaw.exe
0x00007ffb3a5d0000 - 0x00007ffb3a7c8000 	C:\\Windows\\SYSTEM32\\ntdll.dll
0x00007ffb39a60000 - 0x00007ffb39b1d000 	C:\\Windows\\System32\\KERNEL32.DLL
0x000000006c6c0000 - 0x000000006cf9f000 	C:\\Program Files\\Java\\jre1.8.0_202\\bin\\server\\jvm.dll
0x000000006c5e0000 - 0x000000006c6b2000 	C:\\Program Files\\Java\\jre1.8.0_202\\bin\\msvcr100.dll
0x00007ffb2a1b0000 - 0x00007ffb2a2a1000 	C:\\Users\\tester\\AppData\\Local\\Temp\\jna-1234567\\jna9876543210.dll

VM Arguments:
jvm_args: -Xmx2g -XX:+UseParallelGC
java_command: com.example.desktop.Main
java_class_path (initial): C:\\Users\\tester\\AppData\\Local\\DemoDesk\\app\\demo-desk.jar
Launcher Type: SUN_STANDARD

Environment Variables:
USERNAME=tester
OS=Windows_NT

---------------  S Y S T E M  ---------------

OS: Windows 10.0 , 64 bit Build 19041 (10.0.19041.3636)

CPU:total 8 (initial active 8) (4 cores per cpu, 2 threads per core) family 6 model 142 stepping 12, cmov, cx8, fxsr, mmx, sse, sse2, sse3, ssse3, sse4.1, sse4.2, popcnt, avx, avx2

Memory: 4k page, physical 16645876k(2345678k free), swap 19136372k(1234567k free)

vm_info: Java HotSpot(TM) 64-Bit Server VM (25.202-b08) for windows-amd64 JRE (1.8.0_202-b08), built on Dec 15 2018 19:54:30 by "java_re" with MS VC++ 10.0 (VS2010)

time: Tue Mar 03 09:12:44 2026
timezone: 대한민국 표준시
elapsed time: 18234 seconds (0d 5h 3m 54s)
`;
