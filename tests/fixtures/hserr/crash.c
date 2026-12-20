/* JNI 로 부르는 네이티브 함수: NULL 포인터에 쓴다 (라이브러리 안 SIGSEGV 재현용) */
#include <jni.h>
#include <stddef.h>

static void write_record(int *slot, int value) {
    *slot = value;
}

JNIEXPORT void JNICALL Java_Crash_crash(JNIEnv *env, jclass cls) {
    volatile int *p = NULL;
    write_record((int *)p, 7);
}
