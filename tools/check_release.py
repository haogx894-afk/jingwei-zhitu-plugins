"""Check the Git snapshot or a TGZ before distribution. Never print matched values."""
import argparse
import re
import subprocess
import tarfile
from pathlib import Path, PurePosixPath

# Scan raw bytes as Rust diagnostics may include paths even in a release WASM.
SIGNATURES = {
    "home-directory": rb"(?i)(?:/(?:Users|home)/[^/\s\x00]+/|[a-z]:[\\/]+Users[\\/]+[^\\/\s\x00]+[\\/])",
    "private-key": rb"-----BEGIN (?:RSA |DSA |EC |OPENSSH |ENCRYPTED )?PRIVATE KEY-----",
    "credential": rb"(?:cpk_|github_pat_|gh[pousr]_|sk-(?:proj-)?)[A-Za-z0-9_-]{20,}|AKIA[A-Z0-9]{16}",
    "private-chat": rb"(?i:codex:\/\/threads\/|chatgpt\.com/share/)|01[0-9a-f]{6}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}",
    "private-contact": rb"(?i:wxid_[a-z0-9]{6,}|qq-qr\.jpg)",
}
PATTERNS = {label: re.compile(pattern) for label, pattern in SIGNATURES.items()}
BLOCKED_DIRS = {'.git', '.data', '.ssh', 'node_modules', '__MACOSX'}
BLOCKED_SUFFIXES = {'.pem', '.p12', '.pfx', '.key', '.log', '.sqlite', '.sqlite3', '.rgis', '.zip', '.tgz', '.gz'}


def violations(name, data):
    path = PurePosixPath(name)
    tags = {label for label, pattern in PATTERNS.items()
            if pattern.search(data) or pattern.search(name.encode())}
    if (path.is_absolute() or '..' in path.parts or BLOCKED_DIRS.intersection(path.parts)
            or path.suffix.lower() in BLOCKED_SUFFIXES or path.name == '.DS_Store'
            or (path.name.startswith('.env') and path.name != '.env.example')):
        tags.add('private-or-uninspected-file')
    return tags


def git(*args):
    return subprocess.check_output(['git', *args])


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--package', type=Path, help='check one plugin TGZ instead of Git HEAD')
    args = parser.parse_args()
    hits = set()
    count = 0
    if args.package:
        with tarfile.open(args.package, 'r:gz') as archive:
            for item in archive:
                hits.update(violations(item.name, b''))
                for key, value in item.pax_headers.items():
                    if key not in {'mtime', 'atime', 'ctime', 'path', 'size'}:
                        hits.add('review-archive-metadata')
                    hits.update(label for label, pattern in PATTERNS.items()
                                if pattern.search(value.encode()))
                if item.uid or item.gid:
                    hits.add('archive-owner')
                if any(owner not in {'', 'root', 'wheel', 'staff', 'nobody', 'nogroup'}
                       for owner in (item.uname, item.gname)):
                    hits.add('archive-owner')
                if item.isdir():
                    continue
                if not item.isfile():
                    hits.add('non-regular-archive-member')
                    continue
                count += 1
                with archive.extractfile(item) as stream:
                    hits.update(violations(item.name, stream.read()))
    else:
        revisions = git('rev-list', 'HEAD').splitlines()
        entries = set()
        for revision in revisions:
            entries.update(git('ls-tree', '-rz', revision.decode()).split(b'\0'))
            message = git('log', '-1', '--format=%B', revision.decode())
            hits.update(label for label, pattern in PATTERNS.items() if pattern.search(message))
        for entry in entries:
            if not entry:
                continue
            header, name = entry.split(b'\t', 1)
            mode, _, oid = header.split()
            if mode not in {b'100644', b'100755'}:
                hits.add('non-regular-git-entry')
                continue
            count += 1
            hits.update(violations(name.decode(), git('cat-file', 'blob', oid.decode())))
        identities = git('log', 'HEAD', '--format=%an <%ae>%n%cn <%ce>').splitlines()
        if any(value != b'Jingwei Zhitu Release <release@jingwei-zhitu.invalid>' for value in identities):
            hits.add('review-commit-identity')
    print(f'{count} files checked. ' + (', '.join(sorted(hits)) if hits else 'No matches.'))
    return int(bool(hits))


if __name__ == '__main__':
    raise SystemExit(main())
