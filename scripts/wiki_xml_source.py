"""Read wiki page text from the XML-built saved wiki (wiki_store/pages.jsonl). Never touches the network."""
import json
import os
from pathlib import Path

WIKI_ROOT = Path(os.environ.get("WIKI_ROOT") or Path(__file__).resolve().parents[3])
_pages = None
_redirects = None


def _load():
    global _pages, _redirects
    if _pages is None:
        _pages = {}
        with open(WIKI_ROOT / "wiki_store" / "pages.jsonl", encoding="utf-8") as f:
            for line in f:
                d = json.loads(line)
                _pages[d["title"]] = d["wikitext"]
        rp = WIKI_ROOT / "wiki_store" / "redirects.json"
        _redirects = json.load(open(rp, encoding="utf-8")) if rp.exists() else {}


def fetch_raw(title):
    """Return the saved wikitext for a page title (following one saved redirect), or None if the XML wiki has no such page."""
    _load()
    text = _pages.get(title)
    if text is None and title in _redirects:
        text = _pages.get(_redirects[title])
    return text if text and text.strip() else None
