"""Compile the Windows entry point from the five files made by this source build."""
from pathlib import Path
import hashlib
import os
import re
import struct
import sys
import subprocess
import tempfile

HERE = Path(__file__).resolve().parent
RESOURCES = ("Setup.cjs", "app.tar.gz", "release.json", "PRIVACY.txt", "Models.ps1")


def digest(path):
    return hashlib.sha256(path.read_bytes()).hexdigest().upper()


def compile_installer(folder, launcher, pin):
    if not re.fullmatch(r"[A-F0-9]{64}", pin) or len(set(pin)) < 8:
        raise ValueError("Require the reviewed public Foundation certificate SHA-256")
    if {f.name for f in folder.iterdir()} != set(RESOURCES):
        raise ValueError("Unexpected installer inputs")
    compiler = Path(os.environ["SystemRoot"]) / "Microsoft.NET/Framework64/v4.0.30319/csc.exe"
    rows = ",\n".join('{"%s","%s"}' % (name, digest(folder / name)) for name in RESOURCES)
    with tempfile.TemporaryDirectory(dir=folder) as work:
        pins = Path(work) / "Pins.cs"
        pins.write_text('''using System.Collections.Generic;
internal static class Pins {
    internal static readonly string Publisher = "%s", Launcher = "%s";
    internal static readonly Dictionary<string,string> Resources = new Dictionary<string,string> {
        %s
    };
}''' % (pin, digest(launcher), rows), encoding="ascii")
        subprocess.run([str(compiler), "/nologo", "/target:exe", "/platform:x64", "/optimize+",
                        "/warnaserror+", "/out:VivienneSetup.exe",
                        *["/resource:" + name + "," + name for name in RESOURCES],
                        str(HERE / "EntryPoint.cs"), str(pins)], cwd=folder, check=True, timeout=120)
    result = folder / "VivienneSetup.exe"
    test = subprocess.run([str(result), "--verify-only"], capture_output=True, timeout=20)
    if test.returncode != 20:
        raise ValueError("Unsigned installer must refuse to launch")
    return result


def compare_image(unsigned, signed):
    """Only the PE checksum, security directory and appended signature may change."""
    start = struct.unpack_from("<I", unsigned, 60)[0]
    optional = start + 24
    if unsigned[start:start+4] != b"PE\0\0" or unsigned[optional:optional+2] != b"\x0b\x02":
        raise ValueError("Expected PE32+")
    checksum = optional + 64
    directory = optional + 112 + 4 * 8
    offset, size = struct.unpack_from("<II", signed, directory)
    if (unsigned[directory:directory+8] != bytes(8) or offset != len(unsigned)
            or size < 8 or offset + size != len(signed)):
        raise ValueError("Unexpected certificate table")
    restored = bytearray(signed[:offset])
    restored[checksum:checksum+4] = unsigned[checksum:checksum+4]
    restored[directory:directory+8] = bytes(8)
    if restored != unsigned:
        raise ValueError("Signing changed the program")


if __name__ == "__main__" and sys.argv[1:] == ["--compare"]:
    compare_image(*[(HERE.parent / folder / "VivienneSetup.exe").read_bytes()
                    for folder in ("out", "signed")])
elif __name__ == "__main__":
    compile_installer(HERE.parent / "out", HERE / "Local.cjs", os.environ["FOUNDATION_CERT_SHA256"])
