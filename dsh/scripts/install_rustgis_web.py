"""Install a checksum-pinned official static build; no Rust compiler needed."""
import argparse
import hashlib
import shutil
import subprocess
import tempfile
import urllib.request
import zipfile
from pathlib import Path

VERSION = "0.6.0"
NAME = f"RustGIS-{VERSION}-web.zip"
SHA256 = "302bbf07f3fd4025fcb1c37e37df819f318a2ec8668b1cbabeb4037cdc07d152"
URL = f"https://github.com/opengeos/RustGIS/releases/download/v{VERSION}/{NAME}"


def install(destination, archive=None):
    destination = Path(destination).resolve()
    marker = destination / ".release-sha256"
    if marker.is_file() and marker.read_text().strip() == SHA256 and (destination / "index.html").is_file():
        return
    destination.parent.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory(dir=destination.parent) as work:
        work = Path(work)
        package = Path(archive) if archive else work / NAME
        if not archive:
            try:
                with urllib.request.urlopen(URL, timeout=60) as response, package.open('wb') as target:
                    shutil.copyfileobj(response, target)
            except OSError:
                if not shutil.which('gh'):
                    raise
                subprocess.run(['gh', 'release', 'download', f'v{VERSION}', '--repo', 'opengeos/RustGIS',
                                '--pattern', NAME, '--dir', str(work), '--clobber'], check=True, timeout=1200)
        if hashlib.sha256(package.read_bytes()).hexdigest() != SHA256:
            raise ValueError("RustGIS archive SHA-256 mismatch")
        extracted = work / 'web'
        with zipfile.ZipFile(package) as bundle:
            for item in bundle.infolist():
                if not (extracted / item.filename).resolve().is_relative_to(extracted):
                    raise ValueError("Invalid archive path")
            bundle.extractall(extracted)
        if not (extracted / 'index.html').is_file():
            raise ValueError("Missing RustGIS index.html")
        (extracted / '.release-sha256').write_text(SHA256)
        if destination.exists():
            raise ValueError("Destination exists with another version; use a new directory")
        extracted.rename(destination)
    print(f"RustGIS {VERSION} static build installed and verified")


if __name__ == '__main__':
    parser = argparse.ArgumentParser()
    parser.add_argument('--destination', default=Path(__file__).resolve().parents[1] / '.data/rustgis-native/web')
    parser.add_argument('--archive')
    args = parser.parse_args()
    install(args.destination, args.archive)
