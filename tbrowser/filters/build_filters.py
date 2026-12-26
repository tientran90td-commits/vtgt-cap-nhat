#!/usr/bin/env python3
"""Build TBrowser's ad-blocking data from public filter lists (run in CI, Android and Windows).

Outputs, into the directory given as the first argument:
  hosts.txt     "0.0.0.0 host" lines: hosts blocked outright (proxy / request interception)
  cosmetic.txt  element-hiding rules in a reduced Adblock Plus syntax:
                  ##selector            hide everywhere
                  a.com,b.com##sel      hide on those sites (and their subdomains)
                  a.com#@#sel           do not apply that selector on a.com
                  a.com#@#*             no generic hiding at all on a.com ($generichide)

Sources: StevenBlack hosts (MIT), hostsVN (MIT), EasyList (GPLv3 / CC BY-SA 3.0),
ABPVN List (Vietnamese sites, https://abpvn.com).
"""
import re
import sys
import urllib.request
from pathlib import Path

HOSTS = [
    "https://raw.githubusercontent.com/StevenBlack/hosts/master/hosts",
    "https://raw.githubusercontent.com/bigdargon/hostsVN/master/hosts",
]
FILTERS = [
    "https://raw.githubusercontent.com/easylist/easylist/gh-pages/easylist.txt",
    "https://raw.githubusercontent.com/abpvn/abpvn/master/filter/abpvn.txt",
]

# Rules that need an ad-blocking engine (scriptlets, procedural selectors), not plain CSS.
PROCEDURAL = re.compile(
    r":-abp-|:has-text|:contains\(|:style\(|:remove\(|:upward\(|:xpath\(|:matches-|:min-text-length|"
    r":watch-attr|:others\(|:matches-path|:remove-attr|:remove-class|:if\(|:if-not\(|\{"
)
HOST_RULE = re.compile(r"^(@@)?\|\|([a-z0-9][a-z0-9.-]*\.[a-z0-9-]+)\^?(?:\$(.*))?$")
DOMAIN = re.compile(r"^[a-z0-9][a-z0-9.-]*\.[a-z0-9-]+$")
NO_GENERIC = {"generichide", "ghide", "elemhide", "ehide"}
PLAIN_OPTIONS = {"third-party", "3p", "all", "important", "doc", "document"}


def fetch(url):
    # The list servers are busy now and then (HTTP 503): try again before failing the build.
    import time
    for attempt in range(5):
        try:
            req = urllib.request.Request(url, headers={"User-Agent": "TBrowser-build"})
            with urllib.request.urlopen(req, timeout=60) as r:
                return r.read().decode("utf-8", "replace").splitlines()
        except Exception as e:
            if attempt == 4:
                raise
            print(f"retry {url}: {e}")
            time.sleep(10 * (attempt + 1))


def main(out):
    out = Path(out)
    out.mkdir(parents=True, exist_ok=True)
    blocked, allowed = set(), set()
    for url in HOSTS:
        lines = fetch(url)
        if len(lines) < 1000:
            sys.exit(f"{url}: list too small")
        for raw in lines:
            parts = raw.split("#", 1)[0].split()
            if len(parts) >= 2 and parts[0] in ("0.0.0.0", "127.0.0.1"):
                h = parts[1].lower()
                if DOMAIN.match(h) and h not in ("0.0.0.0", "localhost") and not h.endswith(".localdomain"):
                    blocked.add(h)

    generic, site, exceptions, no_generic = [], [], set(), set()
    seen_generic = set()
    for url in FILTERS:
        lines = fetch(url)
        if len(lines) < 500:
            sys.exit(f"{url}: list too small")
        for line in lines:
            line = line.strip()
            if not line or line.startswith(("!", "[")):
                continue
            m = HOST_RULE.match(line)
            if m:
                exception, host, opts = m.group(1), m.group(2), m.group(3)
                options = set(o.strip() for o in opts.split(",")) if opts else set()
                if exception:
                    if options & NO_GENERIC:
                        no_generic.add(host)
                    else:
                        allowed.add(host)
                elif options <= PLAIN_OPTIONS:
                    blocked.add(host)
                continue
            if "#?#" in line or "#$#" in line or "#%#" in line or "#@?#" in line or "#@$#" in line:
                continue
            sep = "#@#" if "#@#" in line else "##" if "##" in line else None
            if not sep:
                continue
            domains, selector = line.split(sep, 1)
            selector = selector.strip()
            if not selector or selector.startswith(("+js", "^")) or PROCEDURAL.search(selector):
                continue
            names = [d.strip().lower() for d in domains.split(",") if d.strip()]
            positive = [d for d in names if not d.startswith("~") and DOMAIN.match(d)]
            if names and not positive:
                continue  # only "~site" exclusions: would need per-site negation, skip
            if sep == "#@#":
                if positive:
                    site.append(",".join(positive) + "#@#" + selector)
                else:
                    exceptions.add(selector)
            elif positive:
                site.append(",".join(positive) + "##" + selector)
            elif selector not in seen_generic:
                seen_generic.add(selector)
                generic.append(selector)

    blocked -= allowed
    with open(out / "hosts.txt", "w", encoding="utf-8") as f:
        f.write("# TBrowser block list: StevenBlack hosts + hostsVN + EasyList + ABPVN host rules\n")
        for h in sorted(blocked):
            f.write(f"0.0.0.0 {h}\n")
    with open(out / "cosmetic.txt", "w", encoding="utf-8") as f:
        for s in generic:
            if s not in exceptions:
                f.write("##" + s + "\n")
        for r in site:
            f.write(r + "\n")
        for d in sorted(no_generic):
            f.write(d + "#@#*\n")
    print(f"hosts: {len(blocked)}  generic: {len(generic) - len(exceptions & seen_generic)}  "
          f"site rules: {len(site)}  no-generic sites: {len(no_generic)}")


if __name__ == "__main__":
    main(sys.argv[1] if len(sys.argv) > 1 else ".")
