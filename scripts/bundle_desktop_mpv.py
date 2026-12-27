#!/usr/bin/env python3
"""Copy the complete native libmpv dependency closure for private CI previews.

Package-manager receipts and file digests travel with the preview. Public
release needs a pinned, license/source-compliant dependency manifest.
"""
import argparse
import hashlib
import json
import os
from pathlib import Path
import re
import shutil
import subprocess
import sys

def run(*args):
    return subprocess.check_output(args, text=True, errors="replace").strip()

def mac_deps(path):
    return [line.strip().split(" (compatibility", 1)[0]
            for line in run("otool", "-L", str(path)).splitlines()[1:]]

def mac_id(path):
    lines = run("otool", "-D", str(path)).splitlines()
    return lines[1].strip() if len(lines) > 1 else ""

def mac_system(ref):
    return ref.startswith(("/usr/lib/", "/System/Library/", "/Library/Apple/System/"))

def mac_resolve(ref, owner, prefix):
    if ref.startswith("@loader_path/"):
        return (owner.parent / ref[len("@loader_path/"):]).resolve(strict=True)
    if ref.startswith("@rpath/"):
        name = ref[len("@rpath/"):]
        paths = [owner.parent, prefix / "lib"]
        lines = run("otool", "-l", str(owner)).splitlines()
        for i, line in enumerate(lines):
            if "cmd LC_RPATH" in line and i+2<len(lines):
                found = re.search(r"path (.+) \(offset", lines[i+2])
                if found:
                    value = found.group(1).replace("@loader_path", str(owner.parent))
                    if value.startswith("/"): paths.append(Path(value))
        for base in paths:
            candidate = base / name
            if candidate.is_file(): return candidate.resolve(strict=True)
        candidates = sorted({p.resolve() for p in (prefix/"opt").glob("*/lib/"+name) if p.is_file()})
        if len(candidates)==1: return candidates[0]
        raise RuntimeError(f"unresolved/ambiguous runtime dependency {ref} of {owner}")
    if ref.startswith("/"): return Path(ref).resolve(strict=True)
    raise RuntimeError(f"unexpected runtime dependency {ref} of {owner}")

def mac_bundle(root, out, prefix):
    pending=[(root.resolve(strict=True),"libmpv.2.dylib")]
    sources={}
    references={}
    while pending:
        src,name=pending.pop()
        if name in sources:
            if sources[name]!=src: raise RuntimeError(f"conflicting Mach-O dependency {name}")
            continue
        sources[name]=src
        deps=[]
        identity=mac_id(src)
        for ref in mac_deps(src):
            if ref==identity or mac_system(ref):continue
            target=mac_resolve(ref,src,prefix)
            new=Path(ref).name
            pending.append((target,new));deps.append((ref,new))
        references[name]=deps
    for name,src in sources.items():
        dst=out/name;shutil.copy2(src,dst);dst.chmod(0o755)
    for name,deps in references.items():
        dst=out/name
        subprocess.run(["install_name_tool","-id","@loader_path/"+name,str(dst)],check=True)
        for old,new in deps:
            if old=="@loader_path/"+new:continue
            subprocess.run(["install_name_tool","-change",old,"@loader_path/"+new,str(dst)],check=True)
        subprocess.run(["codesign","--force","--sign","-",str(dst)],check=True)
        for ref in mac_deps(dst):
            if mac_system(ref):continue
            if not ref.startswith("@loader_path/") or not (dst.parent/Path(ref).name).is_file():
                raise RuntimeError(f"external or missing dependency {ref}")
    return sources

def windows_bundle(root,out,prefix,objdump):
    lookup={p.name.lower():p for p in (prefix/"bin").glob("*.dll")}
    sysroot=Path(os.environ.get("SystemRoot",r"C:\Windows"))/"System32"
    pending=[root.resolve(strict=True)]
    sources={}
    while pending:
        src=pending.pop();name=src.name.lower()
        if name in sources:continue
        sources[name]=src;shutil.copy2(src,out/src.name)
        imports=re.findall(r"DLL Name:\s*([^\r\n]+)",run(objdump,"-p",str(src)))
        for dep in imports:
            dep=dep.strip();key=dep.lower()
            if key in lookup:pending.append(lookup[key].resolve())
            elif key.startswith(("api-ms-win-","ext-ms-win-")) or (sysroot/dep).is_file():continue
            else:raise RuntimeError(f"missing Windows native dependency {dep} of {src.name}")
    return sources

def main():
    parser=argparse.ArgumentParser()
    parser.add_argument("--platform",choices=["macos","windows"],required=True)
    parser.add_argument("--library",type=Path,required=True)
    parser.add_argument("--prefix",type=Path,required=True)
    parser.add_argument("--output",type=Path,required=True)
    parser.add_argument("--objdump",default="objdump")
    args=parser.parse_args()
    out=args.output.resolve();out.mkdir(parents=True,exist_ok=True)
    sources=mac_bundle(args.library,out,args.prefix) if args.platform=="macos" else windows_bundle(args.library,out,args.prefix,args.objdump)
    manifest={p.name:{"sha256":hashlib.sha256(p.read_bytes()).hexdigest(),"bytes":p.stat().st_size}
              for p in sorted(out.iterdir()) if p.is_file()}
    (out/"preview-dependencies.json").write_text(json.dumps(manifest,indent=2)+"\n")
    print(f"Packaged {len(sources)} native libraries ({sum(x['bytes'] for x in manifest.values())//1024//1024} MiB uncompressed)")
if __name__=="__main__":main()
