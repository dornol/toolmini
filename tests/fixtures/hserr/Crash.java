// 일부러 JVM 을 죽여 hs_err_pid*.log 를 남긴다. 사용: java Crash <unsafe|jni|heap|jit|deep>
import java.lang.reflect.Field;
import java.util.ArrayList;
import java.util.List;

public class Crash {
    static native void crash();

    static sun.misc.Unsafe unsafe() throws Exception {
        Field f = sun.misc.Unsafe.class.getDeclaredField("theUnsafe");
        f.setAccessible(true);
        return (sun.misc.Unsafe) f.get(null);
    }

    // JIT 컴파일될 때까지 돌린 뒤 그 코드 안에서 잘못된 주소를 읽는다
    static long hot(sun.misc.Unsafe u, long addr) {
        return u.getLong(addr);
    }

    static int depth(int n) {
        return n == 0 ? 0 : depth(n - 1) + 1;
    }

    public static void main(String[] args) throws Exception {
        String mode = args[0];
        Thread.currentThread().setName("order-worker-1");
        switch (mode) {
            case "unsafe":
                unsafe().putAddress(0, 42);
                break;
            case "jni":
                System.load("/work/libcrash.so");
                crash();
                break;
            case "heap": {
                List<long[]> keep = new ArrayList<>();
                while (true) keep.add(new long[1 << 20]);
            }
            case "jit": {
                sun.misc.Unsafe u = unsafe();
                long buf = u.allocateMemory(8);
                long sum = 0;
                for (int i = 0; i < 200_000; i++) sum += hot(u, buf);
                System.out.println(sum);
                hot(u, 8);
                break;
            }
            default:
                throw new IllegalArgumentException(mode);
        }
    }
}
