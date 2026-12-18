"""Windows source checks with fictional inputs only. No downloads or installs."""
import hashlib
import json
import os
from pathlib import Path
import re
import struct
import subprocess
import tempfile
import unittest

import installer
import preview
import release_privacy as policy

ROOT = Path(__file__).resolve().parents[1]
TOOLS = ROOT / "tools"


class OfflineChecks(unittest.TestCase):
    def test_dependencies(self):
        lock = json.loads((ROOT / "package-lock.json").read_bytes())["packages"]
        pkg = json.loads((ROOT / "package.json").read_bytes())
        self.assertFalse(pkg.get("scripts"))
        self.assertEqual(pkg["dependencies"], lock[""]["dependencies"])
        self.assertEqual(pkg["devDependencies"], lock[""]["devDependencies"])
        for name, dep in lock.items():
            if name:
                self.assertRegex(dep["resolved"], r"^https://registry\.npmjs\.org/[@\w/.-]+\.tgz$")
                self.assertRegex(dep["integrity"], r"^sha512-[A-Za-z0-9+/]{86}==$")

    def test_routes(self):
        files = (ROOT / "src/app").rglob("*.ts*")
        found = {"/" + file.parent.relative_to(ROOT / "src/app").as_posix().rstrip(".")
                 for file in files if file.name in ("page.tsx", "route.ts")}
        self.assertEqual(found | {"/_not-found", "/_global-error"}, policy.ROUTES)
        self.assertTrue(policy.CORE <= found)

    def test_local_worker_sources(self):
        # Next resolves worker URLs during bundling. A type check alone misses them.
        workers = set()
        for module in (ROOT / "src").rglob("*.ts*"):
            text = module.read_text(encoding="utf-8")
            for name in re.findall(r"""new\s+Worker\s*\(\s*new\s+URL\s*\(\s*["']([^"']+)["']\s*,\s*import\.meta\.url""", text):
                worker = (module.parent / name).resolve()
                self.assertTrue(worker.is_relative_to(ROOT / "src") and worker.is_file())
                workers.add(worker.relative_to(ROOT).as_posix())
        self.assertIn("src/lib/codexforge/local-jobs/job.worker.ts", workers)

    def test_guard(self):
        policy.check_content("clean", b"task-planner-with-a-really-long-name")
        for data in ["C:" + "/Users/" + "Fixture/", "gh" + "p_" + "a" * 40,
                     "sk" + "-proj-" + "b" * 44, "fixture-key-value"]:
            for encoding in ("utf-8", "utf-16-le"):
                with self.assertRaises(policy.PolicyError):
                    policy.check_content("fixture", data.encode(encoding), ["fixture-key-value"])

    def test_launcher(self):
        for name in ("Local.cjs", "Setup.cjs"):
            subprocess.run(["node", "--check", name], cwd=TOOLS, check=True, timeout=15)
        subprocess.run(["node", "-e", """
const assert=require("node:assert/strict"),fs=require("node:fs");
const setup=require("./Setup.cjs"),launcher=require("./Local.cjs");
assert.ok(setup.entries.includes("Start Vivienne.exe"));
const note=launcher.noticeHtml(fs.readFileSync("PRIVACY.txt","utf8"));
assert.ok(note.includes("Ollama") && note.includes("npm") && note.includes("browser"));
assert.throws(()=>launcher.noticeHtml("short"));
"""], cwd=TOOLS, check=True, timeout=15)
        setup = (TOOLS / "Setup.cjs").read_text(encoding="utf-8")
        self.assertNotIn(".cmd", setup)
        self.assertIn("VIVIENNE_SETUP_IMAGE", setup)
        self.assertIn("--ignore-scripts", setup)

    def test_workflow(self):
        source = (ROOT / ".github/workflows/sign-windows.yml").read_text(encoding="utf8")
        self.assertNotRegex(source, r"pull_request|contents: write|push:|self-hosted")
        self.assertIn("github.ref_protected", source)
        self.assertIn("environment: signpath-release", source)
        self.assertIn("needs.build.outputs.unsigned", source)
        self.assertEqual(source.count("secrets."), 1)
        actions = re.findall(r"uses: (\S+)", source)
        self.assertGreaterEqual(len(actions), 6)
        for action in actions:
            self.assertRegex(action, r"^[\w/-]+@[a-f0-9]{40}$")

    def test_refuse_missing_pin(self):
        for pin in ("", "F" * 64, "fixture"):
            with self.assertRaises(ValueError):
                installer.compile_installer(None, None, pin)

    def test_preview_is_separate(self):
        self.assertNotEqual(preview.NAME, "VivienneSetup.exe")
        self.assertNotIn("Preview.cs", (TOOLS / "installer.py").read_text())
        self.assertNotIn("UnsignedPreview", (ROOT / ".github/workflows/sign-windows.yml").read_text())
        with tempfile.TemporaryDirectory() as temp:
            folder = Path(temp)
            for name in installer.RESOURCES:
                (folder / name).write_bytes(b"{}")
            with self.assertRaisesRegex(policy.PolicyError, "preview package"):
                preview.contents(folder)

    def test_preview_notice_cancel_and_wrong_channel(self):
        with tempfile.TemporaryDirectory() as temp:
            folder = Path(temp)
            data = (TOOLS / "PREVIEW.txt").read_bytes()
            (folder / "PRIVACY.txt").write_bytes(data)
            (folder / "Setup.cjs").write_bytes((TOOLS / "Setup.cjs").read_bytes())
            meta = dict(privacy=hashlib.sha256(data).hexdigest(), version="0.0.0", revision=policy.REVISION)
            env = dict(SystemRoot=os.environ["SystemRoot"], LOCALAPPDATA=temp)
            for channel, image, success in [(True, preview.NAME, True), (True, "VivienneSetup.exe", False),
                                             (False, preview.NAME, False)]:
                manifest = dict(meta, channel="unsigned-preview") if channel else meta
                (folder / "release.json").write_text(json.dumps(manifest))
                result = subprocess.run(["node", "Setup.cjs"], cwd=folder, input=b"\r\n",
                                        env=dict(env, VIVIENNE_SETUP_IMAGE=image), capture_output=True, timeout=10)
                self.assertEqual(result.returncode == 0, success)
                if success:
                    self.assertLess(result.stdout.index(b"UNSIGNED PREVIEW"), result.stdout.index(b"Type INSTALL"))
                    self.assertIn(b"ViviennePreview", result.stdout)
                self.assertFalse((folder / "VivienneCommunity").exists())
                self.assertFalse((folder / "ViviennePreview").exists())

    def test_windows_entry(self):
        with tempfile.TemporaryDirectory() as temp:
            folder = Path(temp)
            for name in installer.RESOURCES:
                (folder / name).write_bytes(b"fictional inert test")
            pin = hashlib.sha256(b"fictional test marker").hexdigest().upper()
            exe = installer.compile_installer(folder, TOOLS / "Local.cjs", pin)
            image = exe.read_bytes()
            for name in ("VivienneSetup.exe", "Start Vivienne.exe"):
                if name != exe.name:
                    exe = exe.rename(folder / name)
                result = subprocess.run([str(exe)], timeout=15, capture_output=True)
                self.assertEqual(result.returncode, 20)
            table = struct.unpack_from("<I", image, 60)[0] + 24 + 112 + 32
            fixture = bytearray(image) + bytes(64)
            struct.pack_into("<II", fixture, table, len(image), 64)
            installer.compare_image(image, fixture)
            for offset in [0, len(image) - 1, table + 4]:
                changed = fixture.copy()
                changed[offset] ^= 1
                with self.assertRaises(ValueError):
                    installer.compare_image(image, changed)


if __name__ == "__main__":
    unittest.main(verbosity=2)
