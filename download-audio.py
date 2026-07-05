import json
import pathlib
import re
import time
import urllib.parse
import urllib.request
import argparse

ROOT = pathlib.Path(__file__).resolve().parent
DATA_FILE = ROOT / "units-data.js"
AUDIO_ROOT = ROOT / "audio"
HEADERS = {"User-Agent": "Mozilla/5.0"}
DEFAULT_PROXY = "http://127.0.0.1:7897"
OPENER = urllib.request.build_opener()


def load_units():
    text = DATA_FILE.read_text(encoding="utf-8")
    match = re.search(r"window\.VOCAB_UNITS\s*=\s*(\[.*\])\s*;\s*$", text, re.S)
    if not match:
        raise RuntimeError("Cannot parse units-data.js")
    return json.loads(match.group(1))


def clean_word(word):
    return re.sub(r"[^A-Za-z0-9-]", "", word)


def target_path(unit, word):
    unit_dir = AUDIO_ROOT / f"unit-{unit['unit']:02d}"
    unit_dir.mkdir(parents=True, exist_ok=True)
    return unit_dir / f"{word['no']}-{clean_word(word['word'])}.mp3"


def request_bytes(url, timeout=25):
    req = urllib.request.Request(url, headers=HEADERS)
    with OPENER.open(req, timeout=timeout) as response:
        return response.read()


def dictionary_audio_urls(word):
    api = "https://api.dictionaryapi.dev/api/v2/entries/en/" + urllib.parse.quote(word)
    data = json.loads(request_bytes(api).decode("utf-8"))
    urls = []
    for entry in data:
        for phonetic in entry.get("phonetics", []):
            audio = phonetic.get("audio") or ""
            if audio:
                urls.append(audio)
    return sorted(
        set(urls),
        key=lambda url: (
            0 if "-us." in url or "us.mp3" in url else 1,
            0 if url.endswith(".mp3") else 1,
            url,
        ),
    )


def google_tts_url(word):
    return (
        "https://translate.google.com/translate_tts"
        "?ie=UTF-8&client=tw-ob&tl=en-us&q="
        + urllib.parse.quote(word)
    )


def download_word(word_text):
    candidates = []
    try:
        candidates.extend(dictionary_audio_urls(word_text))
    except Exception:
        pass
    candidates.append(google_tts_url(word_text))

    last_error = None
    for url in candidates:
        try:
            data = request_bytes(url)
            if len(data) < 1000:
                raise RuntimeError(f"audio too small: {len(data)} bytes")
            return data
        except Exception as error:
            last_error = error
    raise RuntimeError(str(last_error))


def main():
    global OPENER
    parser = argparse.ArgumentParser(description="Download local MP3 audio for the vocabulary reader.")
    parser.add_argument("--proxy", default=DEFAULT_PROXY, help="HTTP/Mixed proxy, default: http://127.0.0.1:7897")
    parser.add_argument("--no-proxy", action="store_true", help="Do not use a proxy.")
    args = parser.parse_args()
    if not args.no_proxy and args.proxy:
        OPENER = urllib.request.build_opener(
            urllib.request.ProxyHandler({"http": args.proxy, "https": args.proxy})
        )

    units = load_units()
    total = sum(len(unit["words"]) for unit in units)
    done = 0
    failed = []

    for unit in units:
        for word in unit["words"]:
            done += 1
            out = target_path(unit, word)
            if out.exists() and out.stat().st_size > 1000:
                print(f"[{done}/{total}] skip {unit['listName']} {word['word']}")
                continue
            try:
                data = download_word(word["word"])
                out.write_bytes(data)
                print(f"[{done}/{total}] ok {unit['listName']} {word['word']} {len(data)} bytes")
                time.sleep(0.08)
            except Exception as error:
                failed.append((unit["listName"], word["no"], word["word"], str(error)))
                print(f"[{done}/{total}] fail {unit['listName']} {word['word']}: {error}")

    print("\nFinished")
    print("Total words:", total)
    print("Failed:", len(failed))
    for item in failed:
        print("FAILED", *item)


if __name__ == "__main__":
    main()
