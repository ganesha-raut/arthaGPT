"""Public-only Python web search and HTML scraper for Artha Cloud."""

from __future__ import annotations

import ipaddress
import re
import socket
from html import unescape
from html.parser import HTMLParser
from urllib.parse import parse_qs, unquote, urljoin, urlparse

import httpx

USER_AGENT = (
    "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 "
    "(KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36"
)


def _validate_public_https(url: str) -> str:
    parsed = urlparse((url or "").strip())
    if parsed.scheme not in ("https", "http") or not parsed.hostname:
        raise ValueError("Only public HTTP/HTTPS URLs are allowed")
    host = parsed.hostname.lower()
    if host in ("localhost", "127.0.0.1", "::1") or host.endswith(".local"):
        raise ValueError("Private/local hosts are blocked")
    try:
        infos = socket.getaddrinfo(host, None)
    except socket.gaierror as exc:
        raise ValueError(f"Could not resolve host: {host}") from exc
    for info in infos:
        ip_str = info[4][0]
        ip = ipaddress.ip_address(ip_str)
        if (
            ip.is_private
            or ip.is_loopback
            or ip.is_link_local
            or ip.is_multicast
            or ip.is_reserved
        ):
            raise ValueError(f"Blocked non-public address for {host}")
    return parsed.geturl()


class _TextExtractor(HTMLParser):
    SKIP_TAGS = {"script", "style", "noscript", "svg", "nav", "footer"}

    def __init__(self, target_tag: str = "") -> None:
        super().__init__(convert_charrefs=True)
        self.target_tag = target_tag.lower().strip()
        self._skip_depth = 0
        self._target_depth = 0 if self.target_tag else 1
        self.title = ""
        self._in_title = False
        self.headings: list[str] = []
        self._in_heading = False
        self._heading_buf: list[str] = []
        self.links: list[dict[str, str]] = []
        self._chunks: list[str] = []

    def handle_starttag(self, tag: str, attrs: list[tuple[str, str | None]]) -> None:
        t = tag.lower()
        if t in self.SKIP_TAGS:
            self._skip_depth += 1
            return
        if self.target_tag and t == self.target_tag:
            self._target_depth += 1
        if t == "title":
            self._in_title = True
        if t in ("h1", "h2", "h3"):
            self._in_heading = True
            self._heading_buf = []
        if t == "a" and self._skip_depth == 0 and self._target_depth > 0:
            href = dict(attrs).get("href") or ""
            if href and not href.startswith(("#", "javascript:")):
                self.links.append({"href": href, "text": ""})
        if t in ("p", "br", "li", "div", "tr", "h1", "h2", "h3", "h4"):
            self._chunks.append("\n")

    def handle_endtag(self, tag: str) -> None:
        t = tag.lower()
        if t in self.SKIP_TAGS and self._skip_depth > 0:
            self._skip_depth -= 1
            return
        if self.target_tag and t == self.target_tag and self._target_depth > 0:
            self._target_depth -= 1
        if t == "title":
            self._in_title = False
        if t in ("h1", "h2", "h3") and self._in_heading:
            self._in_heading = False
            heading = re.sub(r"\s+", " ", "".join(self._heading_buf)).strip()
            if heading and len(self.headings) < 25:
                self.headings.append(heading[:160])

    def handle_data(self, data: str) -> None:
        if self._in_title:
            self.title += data
        if self._skip_depth > 0 or self._target_depth <= 0:
            return
        if self._in_heading:
            self._heading_buf.append(data)
        if self.links and not self.links[-1]["text"]:
            txt = re.sub(r"\s+", " ", data).strip()
            if txt:
                self.links[-1]["text"] = txt[:120]
        self._chunks.append(data)

    def text(self) -> str:
        raw = "".join(self._chunks)
        lines = [re.sub(r"[ \t]+", " ", ln).strip() for ln in raw.splitlines()]
        return "\n".join(ln for ln in lines if ln)


async def web_search_py(query: str, max_results: int = 8) -> dict:
    q = (query or "").strip()
    if not q:
        raise ValueError("Provide a search query")
    limit = max(1, min(int(max_results), 15))
    async with httpx.AsyncClient(
        timeout=12.0,
        follow_redirects=True,
        headers={"User-Agent": USER_AGENT},
    ) as client:
        resp = await client.post(
            "https://html.duckduckgo.com/html/",
            data={"q": q},
        )
        resp.raise_for_status()
        html = resp.text

    results: list[dict[str, str]] = []
    # Parse DuckDuckGo HTML result blocks
    blocks = re.findall(
        r'<a[^>]+class="result__a"[^>]+href="([^"]+)"[^>]*>(.*?)</a>.*?'
        r'(?:<a[^>]+class="result__snippet"[^>]*>(.*?)</a>)?',
        html,
        flags=re.DOTALL | re.IGNORECASE,
    )
    for raw_href, raw_title, raw_snippet in blocks:
        href = unescape(raw_href)
        if "uddg=" in href:
            qs = parse_qs(urlparse(href).query)
            href = unquote(qs.get("uddg", [href])[0])
        title = unescape(re.sub(r"<[^>]+>", "", raw_title)).strip()
        snippet = unescape(re.sub(r"<[^>]+>", "", raw_snippet or "")).strip()
        if href.startswith(("http://", "https://")) and title:
            results.append(
                {
                    "title": re.sub(r"\s+", " ", title)[:180],
                    "url": href,
                    "snippet": re.sub(r"\s+", " ", snippet)[:320],
                }
            )
        if len(results) >= limit:
            break

    return {"query": q, "count": len(results), "results": results, "runtime": "python"}


async def scrape_page_py(
    url: str,
    selector: str = "",
    max_chars: int = 8000,
) -> dict:
    safe_url = _validate_public_https(url)
    async with httpx.AsyncClient(
        timeout=15.0,
        follow_redirects=True,
        headers={"User-Agent": USER_AGENT},
    ) as client:
        resp = await client.get(safe_url)
        final_url = _validate_public_https(str(resp.url))
        resp.raise_for_status()
        content_type = resp.headers.get("content-type", "")
        if "json" in content_type.lower():
            return {
                "url": final_url,
                "contentType": content_type,
                "text": resp.text[:max_chars],
                "runtime": "python",
            }
        html = resp.text[:600_000]

    tag = selector.lstrip(".#").strip() if selector else ""
    extractor = _TextExtractor(target_tag=tag if re.fullmatch(r"[a-zA-Z0-9]+", tag) else "")
    extractor.feed(html)
    text = extractor.text()[:max_chars]
    abs_links = [
        {"text": l["text"], "url": urljoin(final_url, l["href"])}
        for l in extractor.links[:25]
        if l["href"]
    ]
    return {
        "url": final_url,
        "title": re.sub(r"\s+", " ", extractor.title).strip()[:200],
        "headings": extractor.headings,
        "links": abs_links,
        "text": text,
        "runtime": "python",
    }
