"""Check or unpack the official Folio bundle without modifying existing files."""
from __future__ import annotations

import argparse
import hashlib
import hmac
import io
import re
import stat
import sys
import zipfile
from pathlib import Path

ROOT = Path(__file__).resolve().parent
FILES = (
    "Folio.html", "Folio-Guide.html", "folio.mjs", "Folio-Codex.mjs",
    "Folio-Codex.command", "Folio-Codex.cmd", "AI_GUIDE.md", "LICENSE",
    "sample.json", "sample.pdf", "README.txt",
)
LIMIT = 100 * 1024 * 1024


class SetupError(Exception):
    pass


def require(condition: bool, message: str) -> None:
    if not condition:
        raise SetupError(message)


def regular(path: Path, *, directory: bool = False) -> bool:
    # Refuse symbolic links and Windows junctions, even if the target is local.
    info = path.lstat()
    if getattr(info, "st_file_attributes", 0) & stat.FILE_ATTRIBUTE_REPARSE_POINT:
        return False
    return stat.S_ISDIR(info.st_mode) if directory else stat.S_ISREG(info.st_mode)


def verified_archive(base: Path) -> zipfile.ZipFile:
    folder = base / "release"
    checksum = folder / "SHA256SUMS"
    archive = folder / "Folio-PDF.zip"
    require(regular(folder, directory=True) and regular(checksum) and regular(archive),
            "配布物にリンクまたは通常ファイル以外の項目があります。")
    require(checksum.stat().st_size <= 256 and archive.stat().st_size <= LIMIT,
            "配布物のサイズが不正です。")
    match = re.fullmatch(r"([0-9a-f]{64})  Folio-PDF\.zip\n?", checksum.read_text("ascii"))
    require(match is not None, "SHA256SUMS の形式が不正です。")
    data = archive.read_bytes()
    require(hmac.compare_digest(hashlib.sha256(data).hexdigest(), match[1]),
            "配布ZIPの SHA-256 が一致しません。")
    # Inspect and extract the same verified bytes. Never use archive paths as destinations.
    bundle = zipfile.ZipFile(io.BytesIO(data))
    try:
        items = bundle.infolist()
        require(sorted(bundle.namelist()) == sorted(FILES), "配布ファイルの一覧が一致しません。")
        require(sum(item.file_size for item in items) <= LIMIT and all(
            item.file_size > 0 and stat.S_ISREG(item.external_attr >> 16)
            and item.compress_type == zipfile.ZIP_DEFLATED for item in items
        ), "配布ファイルの種類またはサイズが不正です。")
        require(bundle.testzip() is None, "配布ファイルが破損しています。")
    except Exception:
        bundle.close()
        raise
    return bundle


def check_installation(bundle: zipfile.ZipFile, dest: Path) -> None:
    require(regular(dest, directory=True), "dist が通常のフォルダではありません。")
    require(sorted(item.name for item in dest.iterdir()) == sorted(FILES),
            "dist のファイル構成が違います。既存の内容は変更しません。")
    for name in FILES:
        file = dest / name
        require(regular(file) and file.stat().st_size == bundle.getinfo(name).file_size,
                f"dist/{name} の種類またはサイズが違います。")
        with bundle.open(name) as src, file.open("rb") as actual:
            while chunk := src.read(1024 * 1024):
                require(actual.read(len(chunk)) == chunk, f"dist/{name} が配布版と一致しません。")
            require(not actual.read(1), f"dist/{name} に追加データがあります。")


def run(base: Path, action: str) -> None:
    dest = base / "dist"
    with verified_archive(base) as bundle:
        if action == "verify_only":
            return
        if action == "install":
            try:
                dest.mkdir(mode=0o700)
            except FileExistsError:
                raise SetupError("dist が既にあります。上書きせず停止しました。確認には --check を使えます。") from None
            for name in FILES:
                # Exclusive creation, no replacement of files or symlinks.
                file = dest / name
                with bundle.open(name) as src, file.open("xb") as out:
                    while chunk := src.read(1024 * 1024):
                        out.write(chunk)
                if name == "Folio-Codex.command" and sys.platform != "win32":
                    file.chmod(0o700)
        check_installation(bundle, dest)


def main() -> int:
    parser = argparse.ArgumentParser(description="Folio PDF の配布版を照合し、新しい dist に展開します。")
    mode = parser.add_mutually_exclusive_group(required=True)
    for option, help_text in (("verify-only", "配布ZIPのみ照合"), ("install", "新規展開して照合"),
                              ("check", "配布ZIPと展開済みのファイルを照合")):
        mode.add_argument("--" + option, action="store_const", dest="action",
                          const=option.replace("-", "_"), help=help_text)
    args = parser.parse_args()
    try:
        run(ROOT, args.action)
    except SetupError as error:
        print(f"停止しました。{error}", file=sys.stderr)
        return 1
    except (OSError, UnicodeError, zipfile.BadZipFile, RuntimeError, EOFError) as error:
        print(f"停止しました。配布物、保存先、権限を確認してください（{type(error).__name__}）。", file=sys.stderr)
        return 1
    print("Folio PDF 配布ZIPの照合に合格しました。")
    if args.action != "verify_only":
        print("展開先の全ファイルが一致しました。dist/Folio.html をブラウザで開けます。")
    return 0


if __name__ == "__main__":
    sys.exit(main())
