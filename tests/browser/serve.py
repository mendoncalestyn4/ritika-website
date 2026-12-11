"""TEST ONLY: serves the site locally.
  python3 tests/browser/serve.py 8801 mock   -> fake Supabase (tests/browser/mock-supabase.js)
  python3 tests/browser/serve.py 8802 plain  -> the site exactly as it is
"""
import http.server, os, sys, functools

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", ".."))
port, mode = int(sys.argv[1]), sys.argv[2]

TEST_CONFIG = b"""window.APP_CONFIG = {
  SUPABASE_URL: "https://mocktest.supabase.co",
  SUPABASE_ANON_KEY: "mock-anon-key-for-local-tests-only",
  VIDEO_BITS_PER_SECOND: 1200000, SIGNED_URL_SECONDS: 900, GRADERS_CAN_DELETE_VIDEOS: true };"""

class Handler(http.server.SimpleHTTPRequestHandler):
    def log_message(self, *a):
        pass
    def do_GET(self):
        path = self.path.split("?")[0]
        if mode == "mock" and path == "/config.js":
            return self.send_bytes(TEST_CONFIG, "text/javascript")
        if mode == "mock" and path.startswith("/vendor/supabase-"):
            with open(os.path.join(ROOT, "tests/browser/mock-supabase.js"), "rb") as f:
                return self.send_bytes(f.read(), "text/javascript")
        return super().do_GET()
    def send_bytes(self, data, ctype):
        self.send_response(200)
        self.send_header("Content-Type", ctype)
        self.send_header("Content-Length", str(len(data)))
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        self.wfile.write(data)
    def end_headers(self):
        self.send_header("Cache-Control", "no-store")
        super().end_headers()

http.server.ThreadingHTTPServer(("127.0.0.1", port), functools.partial(Handler, directory=ROOT)).serve_forever()
