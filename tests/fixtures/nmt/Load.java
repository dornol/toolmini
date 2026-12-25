import java.nio.ByteBuffer;
import java.util.concurrent.CountDownLatch;

/** NMT 정답용 부하: 잠자는 스레드 50개 (Thread 의 threads # 가 50 넘게), direct ByteBuffer 64MiB 를 잡고 다 씀 (Other 가 64MiB 넘게) */
public class Load {
	public static void main(String[] a) throws Exception {
		CountDownLatch never = new CountDownLatch(1);
		for (int i = 0; i < 50; i++) {
			Thread t = new Thread(() -> { try { never.await(); } catch (InterruptedException e) { } }, "sleeper-" + i);
			t.setDaemon(true);
			t.start();
		}
		ByteBuffer b = ByteBuffer.allocateDirect(64 * 1024 * 1024);
		for (int i = 0; i < b.capacity(); i += 4096) b.put(i, (byte) 1);
		System.out.println("ready");
		Thread.sleep(60_000);
		System.out.println(b.get(0));
	}
}
