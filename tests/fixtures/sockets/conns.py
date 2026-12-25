# 소켓 정답용: 정해진 수만큼 TCP 상태를 만든다 (127.0.0.1)
#  LISTEN 2개 (8080, 9090), ESTABLISHED 5쌍 (8080), CLOSE_WAIT 3개 (9090 서버 쪽이 안 닫음 → 서버 CLOSE_WAIT·클라이언트 FIN_WAIT2),
#  TIME_WAIT 4개 (8080 에 붙었다가 클라이언트가 먼저 닫음)
import socket, time, sys
def listen(port):
    s = socket.socket(); s.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1); s.bind(('127.0.0.1', port)); s.listen(64); return s
a, b = listen(8080), listen(9090)
keep = []
for _ in range(5):
    c = socket.create_connection(('127.0.0.1', 8080)); s, _a = a.accept(); keep += [c, s]
for _ in range(3):
    c = socket.create_connection(('127.0.0.1', 9090)); s, _a = b.accept(); keep.append(s); c.close()
for _ in range(4):
    c = socket.create_connection(('127.0.0.1', 8080)); s, _a = a.accept(); c.close(); time.sleep(0.05); s.close()
sys.stdout.write('ready\n'); sys.stdout.flush()
time.sleep(120)
