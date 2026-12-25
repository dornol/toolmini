# TCP 통계 정답을 만드는 시나리오 (tests/fixtures/netstat/make.sh 가 경우마다 새 컨테이너 = 새 네트워크 이름공간에서 돌린다: 카운터가 0 부터)
#   clean    : 정상 연결 20번 (보내고 받고 닫기)
#   overflow : backlog 1 로 listen 하고 accept 하지 않는 서버에 연결 30개 (accept 대기열 넘침)
#   abort    : 받은 데이터를 읽지 않고 close (커널이 FIN 대신 RST: TCPAbortOnData) 10번
#   loss     : 연결을 맺고 lo 에 netem 손실 20% 를 건 뒤 1MB 보내기 (재전송, 60초에서 멈춤. lo 의 MTU 는 make.sh 가 1500 으로)
# 끝에 「answer <이름> <수>」 로 일으킨 일을 적는다
import socket, subprocess, sys, threading, time

case = sys.argv[1]


def server(backlog=128, accept=True, read=True, reply=True):
    s = socket.socket()
    s.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
    s.bind(('127.0.0.1', 0))
    s.listen(backlog)
    port = s.getsockname()[1]

    def loop():
        while accept:
            c, _ = s.accept()
            if read:
                data = b''
                while len(data) < want:
                    d = c.recv(65536)
                    if not d:
                        break
                    data += d
                if reply:
                    c.sendall(b'ok')
            else:
                time.sleep(0.2)  # 데이터가 도착하도록
            c.close()

    threading.Thread(target=loop, daemon=True).start()
    return s, port


want = 5
if case == 'clean':
    s, port = server()
    for i in range(20):
        c = socket.create_connection(('127.0.0.1', port))
        c.sendall(b'hello')
        c.recv(2)
        c.close()
    print('answer connections 20')
elif case == 'overflow':
    s, port = server(backlog=1, accept=False)
    ok = fail = 0
    cs = []
    for i in range(30):
        c = socket.socket()
        c.settimeout(0.3)
        try:
            c.connect(('127.0.0.1', port))
            ok += 1
        except OSError:
            fail += 1
        cs.append(c)
    time.sleep(2)  # SYN 재전송이 몇 번 더 들어오게
    print(f'answer connected {ok}')
    print(f'answer timedout {fail}')
    print('answer backlog 1')
elif case == 'abort':
    s, port = server(read=False)
    for i in range(10):
        c = socket.create_connection(('127.0.0.1', port))
        c.sendall(b'unread data ' * 10)
        time.sleep(0.3)
        try:
            c.recv(10)
        except OSError:
            pass
        c.close()
    print('answer unread_closes 10')
elif case == 'loss':
    want = 1024 * 1024
    s, port = server()
    # 연결을 맺은 뒤에 손실을 건다 (SYN 이 거듭 버려지면 맺는 데만 몇 분: 재전송 기록이 목적). 꼬리 쪽 손실이 겹치면 오래 걸려 60초에서 멈춘다
    c = socket.create_connection(('127.0.0.1', port), timeout=60)
    subprocess.run(['tc', 'qdisc', 'add', 'dev', 'lo', 'root', 'netem', 'loss', '20%'], check=True)
    try:
        c.sendall(b'x' * want)
        c.recv(2)
    except OSError:
        pass
    c.close()
    print(f'answer bytes {want}')
    print('answer loss_percent 20')
print('done')
