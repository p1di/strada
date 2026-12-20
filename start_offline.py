import http.server, os, socketserver, webbrowser

PORT = 8090
ROOT = os.path.dirname(os.path.abspath(__file__))

class OfflineHandler(http.server.SimpleHTTPRequestHandler):
    def translate_path(self, path):
        clean = path.split("?", 1)[0].split("#", 1)[0]
        if clean == "/":
            clean = "/index.html"
        direct = os.path.join(ROOT, clean.lstrip("/").replace("/", os.sep))
        if os.path.exists(direct):
            return direct
        root_fallback = os.path.join(ROOT, "_root", clean.lstrip("/").replace("/", os.sep))
        if os.path.exists(root_fallback):
            return root_fallback
        return direct

    def end_headers(self):
        super().end_headers()

with socketserver.TCPServer(("127.0.0.1", PORT), OfflineHandler) as httpd:
    url = f"http://127.0.0.1:{PORT}/"
    print(f"Serving offline game at {url} (Ctrl+C to stop)")
    webbrowser.open(url)
    httpd.serve_forever()
