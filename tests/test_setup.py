"""Use only temporary fixtures and the portable ZIP, never a working installation."""
import hashlib
import io
import os
import shutil
import tempfile
import unittest
import zipfile
from pathlib import Path

from setup_folio import FILES, ROOT, SetupError, run


class PortableTests(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.base = Path(tmp.name)
        self.release = self.base / "release"
        self.release.mkdir()
        self.zip = self.release / "Folio-PDF.zip"
        self.dest = self.base / "dist"

    def fixture(self, names=FILES):
        data = io.BytesIO()
        with zipfile.ZipFile(data, "w", compression=zipfile.ZIP_DEFLATED) as archive:
            for name in names:
                entry = zipfile.ZipInfo(name)
                entry.external_attr = 0o100644 << 16
                archive.writestr(entry, name, compress_type=zipfile.ZIP_DEFLATED)
        self.zip.write_bytes(data.getvalue())
        checksum = hashlib.sha256(data.getvalue()).hexdigest()
        (self.release / "SHA256SUMS").write_bytes(f"{checksum}  Folio-PDF.zip\n".encode())

    def test_official_bundle(self):
        for name in ("SHA256SUMS", "Folio-PDF.zip"):
            shutil.copyfile(ROOT / "release" / name, self.release / name)
        run(self.base, "verify_only")
        self.assertFalse(self.dest.exists())
        run(self.base, "install")
        run(self.base, "check")
        self.assertEqual((self.dest / "sample.pdf").read_bytes(), (ROOT / "assets/sample.pdf").read_bytes())
        if os.name != "nt":
            self.assertTrue(os.access(self.dest / "Folio-Codex.command", os.X_OK))

    def test_corrupt_zip(self):
        self.fixture()
        with self.zip.open("ab") as f:
            f.write(b"changed")
        with self.assertRaises(SetupError):
            run(self.base, "install")
        self.assertFalse(self.dest.exists())

    def test_unexpected_path_with_matching_checksum(self):
        self.fixture((*FILES, "../elsewhere"))
        with self.assertRaises(SetupError):
            run(self.base, "install")
        self.assertFalse(self.dest.exists())
        self.assertFalse((self.base / "elsewhere").exists())

    def test_existing_or_edited_installation(self):
        self.fixture()
        run(self.base, "install")
        original = self.dest / "Folio.html"
        original.write_bytes(b"0" * original.stat().st_size)
        for mode in ["install", "check"]:
            with self.assertRaises(SetupError):
                run(self.base, mode)
        self.assertEqual(original.read_bytes(), b"0" * len(original.name))

    def test_extra_user_document(self):
        self.fixture()
        run(self.base, "install")
        doc = self.dest / "unrelated.pdf"
        doc.write_bytes(b"untouched")
        with self.assertRaises(SetupError):
            run(self.base, "check")
        self.assertEqual(doc.read_bytes(), b"untouched")

    @unittest.skipIf(os.name == "nt", "Symbolic links may need an elevated Windows account.")
    def test_redirected_destination(self):
        self.fixture()
        other = self.base / "outside"
        other.mkdir()
        self.dest.symlink_to(other, target_is_directory=True)
        for mode in ["check", "install"]:
            with self.assertRaises(SetupError):
                run(self.base, mode)
        self.assertEqual(list(other.iterdir()), [])
