"""Create a deterministic, runtime-only Chrome upload archive."""
import argparse
import hashlib
import json
import re
import zipfile
from pathlib import Path

root = Path(__file__).resolve().parents[1]
parser = argparse.ArgumentParser()
parser.add_argument("--tag")
parser.add_argument("--output", default="dist")
args = parser.parse_args()
manifest = json.loads((root / "extension/manifest.json").read_text())
version = manifest["version"]
if not re.fullmatch(r"\d+\.\d+\.\d+(?:\.\d+)?", version):
    raise ValueError("invalid Chrome version")
if args.tag and args.tag != "v" + version:
    raise ValueError("tag and manifest version must match")
destination = root / args.output
destination.mkdir(parents=True, exist_ok=True)
target = destination / f"gitpulse-extension-{version}.zip"
with zipfile.ZipFile(target, "w", zipfile.ZIP_DEFLATED, compresslevel=9) as archive:
    for file in sorted((root / "extension").rglob("*")):
        if not file.is_file():
            continue
        name = file.relative_to(root / "extension").as_posix()
        if file.is_symlink() or any(part.startswith(".") for part in file.relative_to(root / "extension").parts):
            raise ValueError("unexpected runtime file")
        if file.suffix not in [".js", ".css", ".html", ".json", ".png", ".txt"]:
            raise ValueError("unexpected runtime extension")
        info = zipfile.ZipInfo(name, date_time=(2020, 1, 1, 0, 0, 0))
        info.compress_type = zipfile.ZIP_DEFLATED
        info.external_attr = 0o100644 << 16
        archive.writestr(info, file.read_bytes())
digest = hashlib.sha256(target.read_bytes()).hexdigest()
(target.with_suffix(".zip.sha256")).write_text(f"{digest}  {target.name}\n")
print(target.name, digest)
