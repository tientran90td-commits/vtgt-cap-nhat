#!/usr/bin/env python3
"""Build TBrowser's ad-blocking data from public filter lists (run in CI, Android and Windows).

Outputs, into the directory given as the first argument:
  hosts.txt       "0.0.0.0 host" lines: hosts blocked outright (proxy / request interception)
  cosmetic.txt    element-hiding rules in a reduced Adblock Plus syntax:
                    ##selector            hide everywhere
                    a.com,b.com##sel      hide on those sites (and their subdomains)
                    a.com#@#sel           do not apply that selector on a.com
                    a.com#@#*             no generic hiding at all on a.com ($generichide)
  network.txt     address rules that need more than a host name (Adblock Plus / uBlock
                  syntax, options limited to what TBrowser's engine understands)
  scriptlets.txt  uBlock "+js(...)" rules of the scriptlets TBrowser implements
                  (assets/scriptlets.js), and their exceptions

Sources: StevenBlack hosts (MIT), hostsVN (MIT), EasyList and EasyPrivacy (GPLv3 /
CC BY-SA 3.0), ABPVN List (https://abpvn.com), uBlock Origin's own lists (uAssets, GPLv3:
filters, quick fixes, unbreak, privacy, badware).
"""
import re
import sys
import urllib.request
from pathlib import Path

HOSTS = [
    "https://raw.githubusercontent.com/StevenBlack/hosts/master/hosts",
    "https://raw.githubusercontent.com/bigdargon/hostsVN/master/hosts",
]
UASSETS = "https://raw.githubusercontent.com/uBlockOrigin/uAssets/master/filters/"
FILTERS = [
    "https://raw.githubusercontent.com/easylist/easylist/gh-pages/easylist.txt",
    "https://raw.githubusercontent.com/easylist/easylist/gh-pages/easyprivacy.txt",
    "https://raw.githubusercontent.com/abpvn/abpvn/master/filter/abpvn.txt",
    UASSETS + "filters.txt",
    UASSETS + "quick-fixes.txt",
    UASSETS + "unbreak.txt",
    UASSETS + "privacy.txt",
    UASSETS + "badware.txt",
]

# Rules that need an ad-blocking engine (scriptlets, procedural selectors), not plain CSS.
PROCEDURAL = re.compile(
    r":-abp-|:has-text|:contains\(|:style\(|:remove\(|:upward\(|:xpath\(|:matches-|:min-text-length|"
    r":watch-attr|:others\(|:matches-path|:remove-attr|:remove-class|:if\(|:if-not\(|:matches-css|\{"
)
HOST_RULE = re.compile(r"^(@@)?\|\|([a-z0-9][a-z0-9.-]*\.[a-z0-9-]+)\^?(?:\$(.*))?$")
DOMAIN = re.compile(r"^[a-z0-9][a-z0-9.-]*\.(?:[a-z0-9-]+|\*)$")
NO_GENERIC = {"generichide", "ghide", "elemhide", "ehide"}
PLAIN_OPTIONS = {"third-party", "3p", "all", "important", "doc", "document"}

# How uBlock evaluates "!#if" in its lists, for a Chromium browser on a phone.
ENV = {
    "env_chromium": True, "env_mobile": True, "env_edge": False, "env_firefox": False,
    "env_legacy": False, "env_mv3": False, "env_safari": False, "env_devbuild": False,
    "ext_ubol": False, "ext_devbuild": False, "cap_html_filtering": False,
    "cap_user_stylesheet": True, "cap_ipaddress": False, "false": False, "true": True,
    "adguard": False, "adguard_app_android": False, "adguard_ext_chromium": False,
}

# Address rule options TBrowser's engine (AdBlock.kt) understands.
TYPES = {"script", "image", "stylesheet", "css", "xmlhttprequest", "xhr", "media", "font", "subdocument",
         "frame", "object", "ping", "websocket", "other", "all", "document", "doc"}
MODIFIERS = {"third-party", "3p", "first-party", "1p", "strict3p", "strict1p", "important", "match-case",
             "empty", "mp4"}
SCRIPTLETS = {
    "abort-current-script", "acs", "abort-current-inline-script", "acis",
    "abort-on-property-read", "aopr", "abort-on-property-write", "aopw", "abort-on-stack-trace", "aost",
    "addEventListener-defuser", "prevent-addEventListener", "aeld",
    "json-prune", "nano-setInterval-booster", "nano-sib", "nano-setTimeout-booster", "nano-stb",
    "adjust-setInterval", "adjust-setTimeout",
    "noeval", "silent-noeval", "noeval-if", "prevent-eval-if",
    "no-fetch-if", "prevent-fetch", "no-xhr-if", "prevent-xhr",
    "no-setInterval-if", "prevent-setInterval", "setInterval-defuser", "nosiif",
    "no-setTimeout-if", "prevent-setTimeout", "setTimeout-defuser", "nostif",
    "no-window-open-if", "prevent-window-open", "window.open-defuser", "nowoif",
    "nowebrtc", "remove-attr", "ra", "remove-class", "rc", "remove-node-text", "rmnt",
    "replace-node-text", "rpnt", "trusted-replace-node-text", "trusted-rpnt",
    "set-constant", "set", "trusted-set-constant", "trusted-set",
    "trusted-replace-fetch-response", "trusted-rpfr", "trusted-replace-xhr-response",
    "set-local-storage-item", "set-session-storage-item", "trusted-set-local-storage-item",
    "set-cookie", "remove-cookie", "cookie-remover", "set-attr", "href-sanitizer",
    "bab-defuser", "nobab", "fuckadblock.js-3.2.0", "nofab", "popads-dummy", "popads.net",
    "refresh-defuser", "prevent-refresh", "nowebrtc", "no-requestAnimationFrame-if", "norafif",
    "prevent-requestAnimationFrame", "window.name-defuser", "disable-newtab-links",
}


def condition(expr):
    """Value of an "!#if" expression (unknown names are false)."""
    py = expr.replace("&&", " and ").replace("||", " or ")
    py = re.sub(r"!(?!=)", " not ", py)
    py = re.sub(r"[A-Za-z_][A-Za-z0-9_]*", lambda m: m.group(0) if m.group(0) in ("and", "or", "not")
                else str(ENV.get(m.group(0), False)), py)
    try:
        return bool(eval(py, {"__builtins__": {}}))
    except Exception:
        return False


def expand(url, depth=0):
    """The list's lines, with "!#if" blocks resolved and "!#include" files read in."""
    out, stack = [], []
    for line in fetch(url):
        s = line.strip()
        if s.startswith("!#if "):
            stack.append(condition(s[5:]))
            continue
        if s.startswith("!#else"):
            if stack:
                stack[-1] = not stack[-1]
            continue
        if s.startswith("!#endif"):
            if stack:
                stack.pop()
            continue
        if not all(stack):
            continue
        if s.startswith("!#include ") and depth < 3:
            name = s[10:].strip()
            out.extend(expand(url.rsplit("/", 1)[0] + "/" + name, depth + 1))
            continue
        out.append(line)
    return out


def split_args(text):
    """uBlock's "+js(...)" arguments: comma separated, "\\," inside one, quotes optional."""
    args, cur, i = [], "", 0
    while i < len(text):
        c = text[i]
        if c == "\\" and i + 1 < len(text) and text[i + 1] == ",":
            cur += ","
            i += 2
            continue
        if c == ",":
            args.append(cur.strip())
            cur = ""
            i += 1
            continue
        cur += c
        i += 1
    args.append(cur.strip())
    out = []
    for a in args:
        if len(a) >= 2 and a[0] == a[-1] and a[0] in "'\"`":
            a = a[1:-1]
        out.append(a)
    return out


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


def network_rule(line):
    """The rule as TBrowser's engine reads it, or None when it needs something else."""
    pattern, _, opts = line.partition("$") if not line.startswith("/") or not re.search(r"/\$", line) else (line, "", "")
    if line.startswith("/") and "$" in line:
        # Regular expression rules: the options are after the closing slash.
        m = re.match(r"^(/.*/)\$(.*)$", line)
        if m:
            pattern, opts = m.group(1), m.group(2)
    options = [o.strip() for o in opts.split(",")] if opts else []
    kept = []
    for o in options:
        name = o.lstrip("~").split("=", 1)[0]
        if name in TYPES or name in MODIFIERS:
            kept.append(o)
        elif name in ("domain", "from"):
            value = o.split("=", 1)[1] if "=" in o else ""
            if "/" in value:
                return None  # regex domains
            kept.append("domain=" + value)
        elif name in ("redirect", "redirect-rule"):
            if name == "redirect-rule":
                return None  # only changes how another rule blocks
        elif name == "badfilter":
            return None
        else:
            return None  # csp, removeparam, header, popup, method, to, denyallow, ...
    names = {k.lstrip("~").split("=", 1)[0] for k in kept}
    types = names & TYPES
    if types and types <= {"document", "doc"} and not line.startswith("@@"):
        return None  # whole pages are not blocked
    if not pattern or pattern in ("*", "@@", "@@*"):
        if not (line.startswith("@@") and names & {"document", "doc"}):
            return None
    return pattern + ("$" + ",".join(kept) if kept else "")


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
                if DOMAIN.match(h) and "*" not in h and h not in ("0.0.0.0", "localhost") and not h.endswith(".localdomain"):
                    blocked.add(h)

    generic, site, exceptions, no_generic = [], [], set(), set()
    seen_generic = set()
    network, seen_network, bad = [], set(), set()
    scriptlets, seen_scriptlets = [], set()
    for url in FILTERS:
        lines = expand(url)
        if len(lines) < 500:
            sys.exit(f"{url}: list too small")
        for line in lines:
            line = line.strip()
            if not line or line.startswith(("!", "[")):
                continue
            if "##+js(" in line or "#@#+js(" in line:
                sep = "#@#+js(" if "#@#+js(" in line else "##+js("
                domains, body = line.split(sep, 1)
                if not body.endswith(")"):
                    continue
                args = split_args(body[:-1]) if body[:-1].strip() else []
                if args and args[0].removesuffix(".js") not in SCRIPTLETS:
                    continue
                if args:
                    args[0] = args[0].removesuffix(".js")
                names = [d.strip().lower() for d in domains.split(",") if d.strip()]
                positive = [d for d in names if not d.startswith("~") and DOMAIN.match(d)]
                if not positive:
                    continue  # generic scriptlets: too broad to run in every page
                rule = ",".join(positive) + ("#@#" if sep.startswith("#@#") else "##") + "\t".join(args)
                if rule not in seen_scriptlets:
                    seen_scriptlets.add(rule)
                    scriptlets.append(rule)
                continue
            if "#?#" in line or "#$#" in line or "#%#" in line or "#@?#" in line or "#@$#" in line or "##^" in line:
                continue
            sep = "#@#" if "#@#" in line else "##" if "##" in line else None
            if not sep:
                if line.endswith("$badfilter") or ",badfilter" in line:
                    bad.add(re.sub(r"(\$|,)badfilter(,|$)", lambda m: m.group(1) if m.group(2) else "", line).rstrip("$,"))
                    continue
                m = HOST_RULE.match(line)
                if m:
                    exception, host, opts = m.group(1), m.group(2), m.group(3)
                    options = set(o.strip() for o in opts.split(",")) if opts else set()
                    if exception:
                        if options & NO_GENERIC:
                            no_generic.add(host)
                            continue
                        if not options or options <= PLAIN_OPTIONS:
                            allowed.add(host)
                            if options & {"doc", "document"}:
                                network.append(line)
                            continue
                    elif options <= PLAIN_OPTIONS:
                        blocked.add(host)
                        continue
                rule = network_rule(line)
                if rule and rule not in seen_network:
                    seen_network.add(rule)
                    network.append(rule)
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
    network = [r for r in network if r not in bad]
    with open(out / "hosts.txt", "w", encoding="utf-8") as f:
        f.write("# TBrowser block list: StevenBlack hosts + hostsVN + EasyList/EasyPrivacy + ABPVN + uBlock host rules\n")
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
    with open(out / "network.txt", "w", encoding="utf-8") as f:
        for r in network:
            f.write(r + "\n")
    with open(out / "scriptlets.txt", "w", encoding="utf-8") as f:
        for r in scriptlets:
            f.write(r + "\n")
    print(f"hosts: {len(blocked)}  generic: {len(generic) - len(exceptions & seen_generic)}  "
          f"site rules: {len(site)}  no-generic sites: {len(no_generic)}  network: {len(network)}  "
          f"scriptlets: {len(scriptlets)}")


if __name__ == "__main__":
    main(sys.argv[1] if len(sys.argv) > 1 else ".")
