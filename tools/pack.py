"""Package selected compiled files only. Refuse to ship profile paths or build keys."""
import sys, hashlib, json, tarfile, io, gzip
from pathlib import Path
from release_privacy import FIXED, REVISION, check_build, check_content, require

here=Path(__file__).resolve().parent
root=Path(sys.argv[1]).resolve(strict=True)
dest=root/"out"
require(sys.argv[2:] in ([], ["--unsigned-preview"]), "Unknown packaging mode")
preview=sys.argv[2:]==["--unsigned-preview"]
notice_path=here/("PREVIEW.txt" if preview else "PRIVACY.txt")

def read_build(name):
    f=root/name
    require(f.is_file() and f.resolve()==f and not f.is_symlink(), "Expected regular build file")
    return f.read_bytes()

# Review names before reading any compiled chunks or opening the output archive.
files=FIXED.copy()
for folder in ['.next/server','.next/static']:
    base=root/folder
    require(base.is_dir() and base.resolve()==base, "Expected regular build folder")
    for f in sorted(base.rglob('*')):
        require(not f.is_symlink() and not f.is_junction(), "Linked build entry")
        if f.is_dir() or f.name.endswith(('.nft.json','.map')): continue
        files.append(f.relative_to(root).as_posix())
version=json.loads(read_build('package.json'))["version"]
allow=None
check_build(files,read_build,version,allow)
dest.mkdir()
archive=dest/'app.tar.gz'
def digest(p):
    return hashlib.sha256(p.read_bytes()).hexdigest()
keys = list(json.loads(read_build('.next/server/preview-props.json')).values())
keys.append(json.loads(read_build('.next/server/server-reference-manifest.json'))['encryptionKey'])
def notice():
    packages=json.loads(read_build('package-lock.json'))['packages']
    result=["Vivienne includes software from the following projects. Installed dependencies include their own notices."]
    for name,meta in sorted(packages.items()):
        if not name or meta.get('dev') or not (root/name).is_dir(): continue
        require((root/name).resolve()==root/name, "Linked dependency directory")
        result.append(f"\n{name.split('node_modules/')[-1]} {meta['version']}   {meta.get('license','')}")
        for file in (root/name).iterdir():
            if file.is_file() and file.stem.lower() in ('license','licence','notice','copyright'):
                require(file.resolve()==file, "Linked dependency notice")
                result.append(file.read_text(encoding='utf-8',errors='replace'))
    return '\n'.join(result).encode()
def add(name,data):
    check_content(name,data,keys)
    file=tarfile.TarInfo(name)
    file.size=len(data)
    file.mode=0o644
    tar.addfile(file,io.BytesIO(data))
with gzip.GzipFile(str(archive),"wb",mtime=0,compresslevel=6) as stream,tarfile.open(fileobj=stream,mode='w|') as tar:
    for name in files:
        data=read_build(name)
        if name.startswith('.next/'):
            for key in keys:
                data=data.replace(key.encode(),b'GENERATE_AT_INSTALL')
            # Keep server and client component identifiers consistent while removing build paths.
            for back in ['\\'*4,'\\'*2,'\\','/']:
                for d,new in [(str(root),'.'),(str(root.parent),'..')]:
                    data=data.replace(d.replace('\\',back).encode(),new.encode())
        add(name,data)
    add("Local.cjs",(here/'Local.cjs').read_bytes())
    add("build/PRIVACY.txt",notice_path.read_bytes())
    add("THIRD_PARTY_NOTICES.txt",notice())
for name in ("Setup.cjs","Models.ps1","PRIVACY.txt"):
    data=(notice_path if name=="PRIVACY.txt" else here/name).read_bytes()
    check_content(name,data,keys)
    (dest/name).write_bytes(data)
manifest={'version':version,'revision':REVISION,'archive':digest(archive),'models':digest(dest/'Models.ps1'),'privacy':digest(dest/'PRIVACY.txt')}
if preview: manifest["channel"]="unsigned-preview"
(dest/'release.json').write_text(json.dumps(manifest,indent=2),encoding='utf-8')
