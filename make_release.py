"""Developer tool. Package only the portable runtime, never the user's working documents."""
import hashlib
import json
from pathlib import Path
from zipfile import ZIP_DEFLATED, ZipFile, ZipInfo

from setup_folio import FILES, ROOT, verified_archive


def build_release() -> None:
    version = json.loads((ROOT / "package.json").read_text(encoding="utf-8"))["version"]
    binary = ROOT / "dist"
    paths = {
        "AI_GUIDE.md": ROOT / "AI_GUIDE.md",
        "LICENSE": ROOT / "LICENSE",
        "sample.json": ROOT / "cli/sample.json",
        "sample.pdf": ROOT / "assets/sample.pdf",
        "README.txt": ROOT / "docs/PORTABLE.txt",
    }
    folder = ROOT / "release"
    folder.mkdir(exist_ok=True)
    archive = folder / "Folio-PDF.zip"
    temporary = binary / "portable.tmp"
    with ZipFile(temporary, "w") as bundle:
        for name in FILES:
            data = paths.get(name, binary / name).read_bytes()
            if name == "Folio.html" and f'name="folio-version" content="{version}"'.encode() not in data[:1024]:
                raise ValueError("Run npm run build before creating a release.")
            if name == "README.txt":
                data = data.replace(b"{version}", version.encode())
            item = ZipInfo(name)
            item.create_system = 3
            item.external_attr = (0o100755 if name.endswith(".command") else 0o100644) << 16
            bundle.writestr(item, data, compress_type=ZIP_DEFLATED, compresslevel=6)
    temporary.replace(archive)
    digest = hashlib.sha256(archive.read_bytes()).hexdigest()
    (folder / "SHA256SUMS").write_bytes(f"{digest}  Folio-PDF.zip\n".encode("ascii"))
    with verified_archive(ROOT) as bundle:
        print(f"{archive.name}  {len(bundle.namelist())} files  {archive.stat().st_size/2**20:.1f} MiB")


if __name__ == "__main__":
    build_release()
