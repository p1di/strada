import json
import os

MUSIC_DIR = os.path.dirname(os.path.abspath(__file__))
MANIFEST = os.path.join(MUSIC_DIR, "tracks.json")
EXTS = (".mp3", ".opus", ".m4a", ".flac", ".ogg", ".wav")


def scan_tracks():
    files = [
        f for f in sorted(os.listdir(MUSIC_DIR), key=str.casefold)
        if os.path.isfile(os.path.join(MUSIC_DIR, f)) and f.lower().endswith(EXTS)
    ]
    return files


def main():
    tracks = scan_tracks()
    with open(MANIFEST, "w", encoding="utf-8") as f:
        json.dump(tracks, f, indent=2)
        f.write("\n")
    print(f"Updated tracks.json with {len(tracks)} track(s).")


if __name__ == "__main__":
    main()
