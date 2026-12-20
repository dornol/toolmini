# 받은 요청을 그대로 적어 두는 서버. 8080: 요청을 받아 기록 (/redirect/30x 는 /final 로 보냄), 8081: 제어 (POST /case/<id> 로 지금 사례 표시, GET /log 로 기록 받기)
import json, threading, base64
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

LOG = []
CUR = {'id': None}

class Capture(BaseHTTPRequestHandler):
    protocol_version = 'HTTP/1.1'
    def log_message(self, *a): pass
    def handle_one(self):
        body = b''
        if self.headers.get('Transfer-Encoding', '').lower() == 'chunked':
            while True:
                n = int(self.rfile.readline().split(b';')[0].strip(), 16)
                if n == 0:
                    while self.rfile.readline() not in (b'\r\n', b'\n', b''): pass
                    break
                body += self.rfile.read(n); self.rfile.readline()
        elif self.headers.get('Content-Length'):
            body = self.rfile.read(int(self.headers['Content-Length']))
        LOG.append(dict(case=CUR['id'], method=self.command, target=self.path, version=self.request_version,
                        headers=[[k, v] for k, v in self.headers.items()], body=base64.b64encode(body).decode()))
        if self.path.startswith('/redirect/'):
            code = int(self.path.split('/')[2][:3])
            self.send_response(code); self.send_header('Location', '/final'); self.send_header('Content-Length', '0'); self.end_headers()
            return
        out = b'ok\n'
        self.send_response(200); self.send_header('Content-Type', 'text/plain'); self.send_header('Content-Length', str(len(out))); self.end_headers()
        if self.command != 'HEAD': self.wfile.write(out)
    def __getattr__(self, name):
        if name.startswith('do_'): return self.handle_one
        raise AttributeError(name)

class Control(BaseHTTPRequestHandler):
    def log_message(self, *a): pass
    def do_POST(self):
        CUR['id'] = self.path.split('/')[-1]
        self.send_response(204); self.end_headers()
    def do_GET(self):
        out = json.dumps(LOG).encode()
        self.send_response(200); self.send_header('Content-Length', str(len(out))); self.end_headers(); self.wfile.write(out)
    def do_DELETE(self):
        LOG.clear(); CUR['id'] = None
        self.send_response(204); self.end_headers()

threading.Thread(target=ThreadingHTTPServer(('', 8081), Control).serve_forever, daemon=True).start()
ThreadingHTTPServer(('', 8080), Capture).serve_forever()
