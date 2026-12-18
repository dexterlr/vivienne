"""Build the unsigned preview only. No key, signing request or network call."""
from pathlib import Path
import hashlib
import io
import json
import os
import re
import subprocess
import tarfile
import tempfile

from installer import RESOURCES, digest
from release_privacy import check_build, check_content, require, REVISION

HERE = Path(__file__).resolve().parent
NAME = "VivienneSetup-Preview.exe"
PERSONALISED = {".next/server/preview-props.json", ".next/server/server-reference-manifest.json",
                ".next/prerender-manifest.json"}


def contents(folder):
    require({f.name for f in folder.iterdir()} == set(RESOURCES), "Need exactly five preview inputs")
    data = {}
    for n in RESOURCES:
        f = folder / n
        require(f.resolve() == f and f.is_file() and f.stat().st_nlink == 1, "Unexpected resource")
        data[n] = f.read_bytes()
    meta = json.loads(data["release.json"])
    require(meta.get("channel") == "unsigned-preview" and meta.get("revision") == REVISION,
            "Need the unsigned preview package")
    for name, field in [("app.tar.gz", "archive"), ("Models.ps1", "models"), ("PRIVACY.txt", "privacy")]:
        require(hashlib.sha256(data[name]).hexdigest() == meta[field], "Resource digest mismatch")
    for name in ["Setup.cjs", "Models.ps1", "PRIVACY.txt"]:
        source = HERE / ("PREVIEW.txt" if name == "PRIVACY.txt" else name)
        require(data[name] == source.read_bytes(), "Preview resource differs from source")
    with tarfile.open(fileobj=io.BytesIO(data["app.tar.gz"]), mode="r:gz") as tar:
        files = {}
        for member in tar:
            n = member.name
            require(member.isfile() and not member.issparse() and n not in files and
                    re.fullmatch(r"[a-zA-Z0-9_./\[\]-]+", n) and
                    all(part not in {"", ".", ".."} for part in n.split("/")), "Unexpected archive entry")
            files[n] = tar.extractfile(member).read()
    extra = {"Local.cjs", "build/PRIVACY.txt", "THIRD_PARTY_NOTICES.txt"}
    require(extra <= files.keys() and files["Local.cjs"] == (HERE/"Local.cjs").read_bytes()
            and files["build/PRIVACY.txt"] == data["PRIVACY.txt"], "Preview launcher or notice changed")
    check_build(sorted(files.keys() - extra), files.__getitem__, meta["version"])
    for name, buf in files.items():
        check_content(name, buf)
    return {name: hashlib.sha256(buf).hexdigest().upper() for name, buf in files.items()
            if name not in PERSONALISED}


def build(folder):
    hashes = contents(folder)
    compiler = Path(os.environ["SystemRoot"]) / "Microsoft.NET/Framework64/v4.0.30319/csc.exe"
    code = ["using System.Collections.Generic;", "internal static class PreviewFiles {"]
    for key, values in [("Resources", {n:digest(folder/n) for n in RESOURCES}), ("Program", hashes)]:
        code.append("internal static readonly Dictionary<string,string> " + key +
                    " = new Dictionary<string,string> {")
        code.extend('{"%s","%s"},' % (k, v) for k, v in sorted(values.items()))
        code.append("};")
    code.append("}")
    with tempfile.TemporaryDirectory(dir=folder) as work:
        generated = Path(work)/"PreviewFiles.cs"
        generated.write_text("\n".join(code), encoding="ascii")
        subprocess.run([str(compiler), "/nologo", "/target:exe", "/platform:x64", "/optimize+",
                        "/warnaserror+", "/out:"+NAME, *["/resource:"+n+","+n for n in RESOURCES],
                        str(HERE/"Preview.cs"), str(generated)], cwd=folder, timeout=120, check=True)
    image = folder/NAME
    subprocess.run([str(image), "--check-preview"], cwd=folder, check=True, timeout=30)
    (folder/(NAME+".sha256")).write_bytes((digest(image).lower()+"  "+NAME+"\n").encode("ascii"))
    print("Unsigned preview built with", len(hashes), "program file checks.")


if __name__ == "__main__":
    build(HERE.parent/"out")
