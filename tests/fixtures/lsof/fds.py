# lsof 정답용: 정한 수의 파일·소켓·파이프를 열어 두고 기다린다 (/data 는 익명 볼륨)
#  app.log 를 40번 (안 닫는 누수), big.bin 8MiB 를 열고 지움 (deleted), old.log 2MiB 를 열고 지움,
#  127.0.0.1:18080 LISTEN 하나 + 연결 5쌍, 파이프 3개 (fd 6개), 폴더 하나, /dev/null
import os, socket, sys, time
os.makedirs('/data', exist_ok=True)
keep = []
for _ in range(40):
    keep.append(open('/data/app.log', 'a'))
with open('/data/big.bin', 'wb') as f:
    f.write(b'\0' * (8 << 20))
keep.append(open('/data/big.bin', 'rb'))
os.unlink('/data/big.bin')
with open('/data/old.log', 'w') as f:
    f.write('x' * (2 << 20))
keep.append(open('/data/old.log', 'r'))
os.unlink('/data/old.log')
srv = socket.socket(); srv.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1); srv.bind(('127.0.0.1', 18080)); srv.listen(16); keep.append(srv)
for _ in range(5):
    c = socket.create_connection(('127.0.0.1', 18080)); a, _ = srv.accept(); keep += [c, a]
for _ in range(3):
    keep += list(os.pipe())
keep.append(os.open('/data', os.O_RDONLY))
keep.append(open('/dev/null'))
print('READY', os.getpid(), flush=True)
time.sleep(100000)
