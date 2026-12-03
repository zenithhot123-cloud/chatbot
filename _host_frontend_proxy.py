"""Serve frontend files and proxy API paths to the host-run FastAPI backend."""
from http.client import HTTPConnection
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import urlsplit


ROOT = Path(__file__).resolve().parent / "frontend"
API_PREFIXES = ("/public", "/admin", "/knowledge", "/health", "/docs", "/redoc", "/openapi.json")
HOP_BY_HOP = {"connection", "keep-alive", "proxy-authenticate", "proxy-authorization", "te", "trailers", "transfer-encoding", "upgrade"}


class Handler(SimpleHTTPRequestHandler):
    protocol_version = "HTTP/1.0"

    def __init__(self, *args, **kwargs):
        super().__init__(*args, directory=str(ROOT), **kwargs)

    def _is_api(self):
        path = urlsplit(self.path).path
        return any(path == prefix or path.startswith(prefix + "/") for prefix in API_PREFIXES)

    def _handle(self):
        if not self._is_api():
            return super().do_GET() if self.command == "GET" else self.send_error(405)

        body = self.rfile.read(int(self.headers.get("Content-Length", "0")))
        headers = {k: v for k, v in self.headers.items() if k.lower() not in HOP_BY_HOP}
        headers["Host"] = "127.0.0.1:8000"
        upstream = HTTPConnection("127.0.0.1", 8000, timeout=180)
        try:
            target = self.path
            if urlsplit(target).path == "/health":
                target = "/" + ("?" + urlsplit(target).query if urlsplit(target).query else "")
            upstream.request(self.command, target, body=body or None, headers=headers)
            response = upstream.getresponse()
            self.send_response(response.status, response.reason)
            for key, value in response.getheaders():
                if key.lower() not in HOP_BY_HOP and key.lower() != "content-length":
                    self.send_header(key, value)
            self.end_headers()
            while True:
                chunk = response.read(65536)
                if not chunk:
                    break
                self.wfile.write(chunk)
                self.wfile.flush()
        except (OSError, TimeoutError):
            if not self.wfile.closed:
                self.send_error(502, "Backend API unavailable")
        finally:
            upstream.close()

    do_GET = _handle
    do_POST = _handle
    do_DELETE = _handle
    do_OPTIONS = _handle


ThreadingHTTPServer(("127.0.0.1", 3100), Handler).serve_forever()
