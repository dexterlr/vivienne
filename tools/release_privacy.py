"""Offline Windows personal-edition policy shared by the packer and the release checks."""
import json
from pathlib import Path
import re

HERE = Path(__file__).resolve().parent
REVISION = 4
ROUTES = set((HERE / "personal-routes.txt").read_text(encoding="utf-8").splitlines())
CORE = {"/", "/updates", "/social-studio/manage", "/jarvis-chatbot", "/api/codexforge/home-ai-status"}
FIXED = ["package.json", "package-lock.json", "public/LICENSE.txt",
         "build/Release/codexforge_creator_filesystem.node"]
FIXED += [".next/" + item for item in """
    BUILD_ID build-manifest.json routes-manifest.json prerender-manifest.json package.json
    app-path-routes-manifest.json images-manifest.json react-loadable-manifest.json
    required-server-files.json""".split()]
SERVER = {".next/server/" + item for item in """
    app-paths-manifest.json functions-config-manifest.json interception-route-rewrite-manifest.js
    middleware-build-manifest.js middleware-manifest.json middleware-react-loadable-manifest.js
    next-font-manifest.js next-font-manifest.json pages-manifest.json prefetch-hints.json
    preview-props.json server-reference-manifest.js server-reference-manifest.json
    webpack-runtime.js pages/404.html pages/500.html""".split()}

# Only the output families used by this Windows build. Review changes to Next's layout.
CHUNK = re.compile(
    r"\.next/(?:server/chunks/[0-9]+\.js|static/css/[a-f0-9]{16}\.css|"
    r"static/chunks/(?:(?:[a-f0-9]+|main|main-app|webpack|polyfills|framework)[.-]|"
    r"next/dist/client/components/builtin/(?:app-error|forbidden|global-error|unauthorized)-)"
    r"[a-f0-9]{16}\.js)"
)
APP_CHUNK = re.compile(r"\.next/static/chunks/app(/.+)-[a-f0-9]{16}\.js")


class PolicyError(ValueError):
    """Only use fixed, shareable messages. Unexpected file names may be private."""


def require(ok, message):
    if not ok:
        raise PolicyError(message)


PRIVATE_MARKERS = re.compile(
    rb"(?i)(?:[a-z]:[\\/]+users[\\/]+|/(?:users|home)/[^/\s]+/|-----BEGIN [A-Z ]*PRIVATE KEY"
    rb"|github_pat_[\w]{40,}|gh[pousr]_[a-z0-9]{30,}|\bsk-(?:proj-)?[\w-]{28,}|AKIA[A-Z0-9]{16})"
)


def check_content(name, data, build_keys=()):
    for b in (data, data.replace(b'\0', b'')) if b'\0' in data else (data,):
        m = PRIVATE_MARKERS.search(b)
        if m or any(k.encode() in b for k in build_keys):
            raise PolicyError('Blocked private marker or build key in release content')


def check_build(names, read, version, groups=None):
    """Read only release metadata. Match both Next manifests and the actual files."""
    require(len(names) == len({n.casefold() for n in names}), "Duplicate payload name")
    files = set(names)
    require(set(FIXED) | SERVER <= files, "Missing program file")
    pkg = json.loads(read("package.json"))
    require(pkg.get("name") == "vivienne-private-desktop" and not pkg.get("scripts")
            and pkg.get("version") == version and re.fullmatch(r"[0-9]+\.[0-9]+\.[0-9]+", version),
            "Unexpected desktop identity")
    require(read(".next/BUILD_ID").strip() == ("vivienne-" + version).encode(), "Build ID mismatch")
    lock = json.loads(read("package-lock.json"))["packages"]
    for name, dep in lock.items():
        if name:
            require(re.fullmatch(r"(?:node_modules/(?:@[\w.-]+/)?[\w-][\w.-]*/)*node_modules/(?:@[\w.-]+/)?[\w-][\w.-]*", name)
                    and dep.get("resolved", "").startswith("https://registry.npmjs.org/")
                    and dep.get("integrity", "").startswith("sha512-"), "Unverified dependency")

    app = json.loads(read(".next/app-path-routes-manifest.json"))
    routes = set(app.values())
    require(CORE <= routes == ROUTES, "Missing core route or unreviewed personal route")
    if groups is not None:
        for route in routes - {"/", "/_global-error", "/_not-found"}:
            parts = route[1:].split("/")
            if parts[0] == "api":
                require(parts[2] in groups["services"] and parts[2] not in
                        {"project", "files", "work-email", "social-accounts", "chatgpt", "trading-research", "private-alpha"},
                        "Service excluded from staging")
            else:
                require(parts[0] in groups["pages"], "Page excluded from staging")
    expected = {r.rstrip("/") + ("/route" if r.startswith("/api/") else "/page"): r for r in routes}
    require(app == expected, "Unexpected route entry point")
    handlers = {"app" + key + ".js" for key in app}
    require(json.loads(read(".next/server/app-paths-manifest.json")) ==
            {key: "app" + key + ".js" for key in app}, "Unexpected server route mapping")
    manifest = json.loads(read(".next/routes-manifest.json"))
    require({entry["page"] for kind in ("staticRoutes", "dynamicRoutes") for entry in manifest[kind]}
            == routes, "Compiled routes disagree")
    require(not any(manifest["rewrites"].values()) and not manifest["headers"]
            and all(rule.get("internal") is True and rule["source"] == "/:path+/"
                    and rule["destination"] == "/:path+" for rule in manifest["redirects"]),
            "Unreviewed redirects, headers or rewrites")
    middleware = json.loads(read(".next/server/middleware-manifest.json"))
    require(not middleware["middleware"] and not middleware["functions"], "Unexpected middleware")

    required = {".next/server/" + h for h in handlers}
    require(required <= files, "Missing route handler")
    known = set(FIXED) | SERVER | required
    known.update(".next/server/app" + key + "_client-reference-manifest.js" for key in app)
    for key, route in app.items():
        if key.endswith("/page"):
            stem = ".next/server/app" + (route if route != "/" else "/index")
            known.update(stem + ext for ext in (".html", ".meta", ".rsc", ".segments/_tree.segment.rsc",
                         ".segments" + route.rstrip("/") + "/__PAGE__.segment.rsc"))
    known.update(".next/static/vivienne-" + version + "/" + name
                 for name in ("_buildManifest.js", "_ssgManifest.js"))
    client = set(app) | {"/error", "/layout", "/loading", "/not-found"}
    for name in files - known:
        chunk = APP_CHUNK.fullmatch(name)
        require(CHUNK.fullmatch(name) or (chunk and chunk[1] in client), "Unreviewed compiled file")
    return len(routes)
