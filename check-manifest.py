#!/usr/bin/env python3
"""Verify files/skyrim-files against files/skyrim-files/manifest.json.

Checks that every declared part exists, that part numbers are contiguous,
and that the assembled byte total matches the entry's "size" field (the
split loader in index.html refuses to serve a file whose reassembled size
does not match, so a wrong partCount fails here first).

Usage:
    python check-manifest.py            # verify
    python check-manifest.py --fix-size # also rewrite wrong "size" values
Exit code is 0 only when everything matches.
"""

import json
import os
import re
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
BASE = os.path.join(HERE, "files", "skyrim-files")
MANIFEST = os.path.join(BASE, "manifest.json")
CHUNK = 20 * 1024 * 1024  # parts are 20 MiB except the last one


def parts_of(entry):
    if entry.get("parts"):
        return list(entry["parts"])
    count = int(entry.get("partCount") or 0)
    digits = int(entry.get("partDigits") if entry.get("partDigits") is not None else 2)
    start = int(entry.get("partStart") or 0)
    pattern = entry.get("partPattern") or ""
    return [pattern.replace("{index}", str(start + i).zfill(digits)) for i in range(count)]


def main():
    fix = "--fix-size" in sys.argv
    if not os.path.isfile(MANIFEST):
        print("FAIL: no manifest at %s" % MANIFEST)
        return 2
    manifest = json.load(open(MANIFEST, encoding="utf-8"))
    files = manifest.get("files")
    if not isinstance(files, dict) or not files:
        print("FAIL: manifest has no files object")
        return 2

    declared_parts = set()
    problems = []
    declared_bytes = 0
    size_fixes = {}

    # index.html turns this manifest into the size map the engine reads
    # (/files/data/manifest.json) using the keys exactly as written, while the
    # engine looks files up as lowercase backslash paths ("data\\skyrim.esm").
    # A key in any other form makes the file look missing and the game hangs
    # on a black screen with no error.
    for key in files:
        want = key.replace("/", "\\").lower()
        if key != want:
            problems.append("manifest key %r is not the normalized engine path %r" % (key, want))

    print("%-38s %6s %14s  %s" % ("game file", "parts", "bytes", "status"))
    print("-" * 76)
    for path in sorted(files):
        entry = files[path]
        parts = parts_of(entry)
        sizes = []
        missing = []
        for part in parts:
            declared_parts.add(part.replace("\\", "/"))
            full = os.path.join(BASE, part.replace("/", os.sep))
            if os.path.isfile(full):
                sizes.append(os.path.getsize(full))
            else:
                sizes.append(None)
                missing.append(part)

        total = sum(s for s in sizes if s is not None)
        declared_bytes += total
        status = "OK"

        if missing:
            status = "MISSING %d part(s): %s" % (len(missing), ", ".join(missing[:3]))
            problems.append(status + "  <- " + path)

        idx = []
        for part in parts:
            m = re.search(r"\.part(\d+)$", part)
            if m:
                idx.append(int(m.group(1)))
        if idx and sorted(idx) != list(range(min(idx), max(idx) + 1)):
            holes = [i for i in range(min(idx), max(idx) + 1) if i not in idx]
            status = "NON-CONTIGUOUS parts, holes: %s" % holes[:6]
            problems.append(status + "  <- " + path)

        # A non-final part must be exactly one chunk; a final part must be <= one chunk.
        for i, s in enumerate(sizes[:-1]):
            if s is not None and s != CHUNK:
                status = "PART %d IS %d BYTES (expected %d) - truncated or wrong chunking" % (i, s, CHUNK)
                problems.append(status + "  <- " + path)
                break
        if sizes and sizes[-1] is not None and sizes[-1] > CHUNK:
            status = "LAST PART LARGER THAN %d BYTES" % CHUNK
            problems.append(status + "  <- " + path)

        size = entry.get("size")
        if size is None:
            status = "no size field"
            problems.append(status + "  <- " + path)
            size_fixes[path] = total
        elif size != total:
            status = "SIZE MISMATCH: manifest %s, disk %s" % (format(size, ","), format(total, ","))
            problems.append(status + "  <- " + path)
            size_fixes[path] = total

        print("%-38s %6d %14s  %s" % (path[:38], len(parts), format(total, ","), status))

    print("-" * 76)
    print("entries: %d   parts: %d   bytes: %s (%.2f GiB)" % (
        len(files), len(declared_parts), format(declared_bytes, ","), declared_bytes / 1024 ** 3))

    # Parts on disk that no entry claims (extra tails, stale chunks).
    on_disk = set()
    for root, _, names in os.walk(BASE):
        rel = os.path.relpath(root, BASE)
        for name in names:
            if re.search(r"\.part\d+$", name):
                key = (name if rel == "." else os.path.join(rel, name)).replace("\\", "/")
                on_disk.add(key)
    stray = sorted(on_disk - declared_parts)
    if stray:
        print("\n%d part file(s) on disk that the manifest does not declare:" % len(stray))
        for s in stray[:20]:
            print("  " + s)
        if len(stray) > 20:
            print("  ... and %d more" % (len(stray) - 20))
        problems.append("%d undeclared part file(s) on disk" % len(stray))

    if problems:
        print("\nFAIL - %d problem(s):" % len(problems))
        for p in problems:
            print("  - " + p)
        if size_fixes and fix:
            for path, total in size_fixes.items():
                files[path]["size"] = total
            with open(MANIFEST, "w", encoding="utf-8") as fh:
                json.dump(manifest, fh, indent=2)
                fh.write("\n")
            print("\n--fix-size: rewrote %d size value(s)." % len(size_fixes))
        elif size_fixes:
            print("\nRun with --fix-size to write the correct size values.")
        return 1

    print("\nPASS - every declared part is present and every size matches.")
    return 0


if __name__ == "__main__":
    sys.exit(main())
