import http.server, json, os, socketserver, urllib.parse, webbrowser

PORT = 8090
ROOT = os.path.dirname(os.path.abspath(__file__))
MUSIC_DIR = os.path.join(ROOT, "music")
AUDIO_EXTS = (".mp3", ".opus", ".m4a", ".flac", ".ogg", ".wav")


def get_music_tracks():
    if not os.path.isdir(MUSIC_DIR):
        return []
    return [
        f for f in sorted(os.listdir(MUSIC_DIR), key=str.casefold)
        if os.path.isfile(os.path.join(MUSIC_DIR, f)) and f.lower().endswith(AUDIO_EXTS)
    ]


class OfflineHandler(http.server.SimpleHTTPRequestHandler):
    extensions_map = {
        **http.server.SimpleHTTPRequestHandler.extensions_map,
        ".mp3": "audio/mpeg",
        ".opus": "audio/ogg",
        ".ogg": "audio/ogg",
        ".m4a": "audio/mp4",
        ".flac": "audio/flac",
        ".wav": "audio/wav",
        ".webp": "image/webp",
    }

    def do_GET(self):
        clean = self.path.split("?", 1)[0].split("#", 1)[0]
        if clean == "/music/tracks.json":
            tracks = get_music_tracks()
            payload = json.dumps(tracks).encode("utf-8")
            self.send_response(200)
            self.send_header("Content-Type", "application/json; charset=utf-8")
            self.send_header("Content-Length", str(len(payload)))
            self.send_header("Cache-Control", "no-store")
            self.end_headers()
            self.wfile.write(payload)
            return
        super().do_GET()

    def translate_path(self, path):
        clean = urllib.parse.unquote(path.split("?", 1)[0].split("#", 1)[0])
        if clean == "/":
            clean = "/index.html"
        rel = os.path.normpath(clean.lstrip("/")).lstrip("\\/")
        direct = os.path.join(ROOT, rel)
        if os.path.exists(direct):
            return direct
        root_fallback = os.path.join(ROOT, "_root", rel)
        if os.path.exists(root_fallback):
            return root_fallback
        return direct

    def end_headers(self):
        super().end_headers()


if __name__ == "__main__":
    # Keep music/tracks.json synced on disk for GitHub Pages pushes
    if os.path.isdir(MUSIC_DIR):
        manifest_path = os.path.join(MUSIC_DIR, "tracks.json")
        with open(manifest_path, "w", encoding="utf-8") as f:
            json.dump(get_music_tracks(), f, indent=2)
            f.write("\n")

    with socketserver.TCPServer(("127.0.0.1", PORT), OfflineHandler) as httpd:
        url = f"http://127.0.0.1:{PORT}/"
        print(f"Serving offline game at {url} (Ctrl+C to stop)")
        webbrowser.open(url)
        httpd.serve_forever()
