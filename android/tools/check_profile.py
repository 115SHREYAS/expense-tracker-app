"""Verify the app methods in AGP's packaged ART 010 profile and 002 metadata."""
import struct
import sys
import zlib
from zipfile import ZIP_STORED, ZipFile

PREFIX = "Ldev/expense/tracker/"
TARGETS = {
    ("MainActivity", "onCreate"), ("ui/OverviewKt", "Overview"),
    ("ui/ActivityKt", "ActivityPage"), ("ui/ActivityKt", "Inbox"),
    ("ui/TransactionFormKt", "TransactionForm"), ("ui/VoiceEntryKt", "VoiceEntry"),
}


def unpack(apk, name, magic, header):
    path = "assets/dexopt/" + name
    if apk.getinfo(path).compress_type != ZIP_STORED:
        raise ValueError(f"{name} must be uncompressed")
    data = apk.read(path)
    count, raw_size, compressed_size = struct.unpack_from(header, data, 8)
    body = data[8 + struct.calcsize(header):]
    if data[:8] != magic or len(body) != compressed_size:
        raise ValueError(f"Invalid {name} header")
    decoded = zlib.decompress(body)
    if len(decoded) != raw_size:
        raise ValueError(f"Invalid {name} length")
    return count, decoded


def method_names(dex, count, flags):
    strings = struct.unpack_from("<I", dex, 60)[0]
    types = struct.unpack_from("<I", dex, 68)[0]
    methods, offset = struct.unpack_from("<II", dex, 88)
    if methods != count:
        raise ValueError("DEX method count mismatch")

    def string(index):
        pos = struct.unpack_from("<I", dex, strings + 4 * index)[0]
        while dex[pos] & 128:  # Skip the ULEB128 UTF-16 length.
            pos += 1
        return dex[pos + 1:dex.index(b"\0", pos + 1)].decode("utf8", errors="replace")

    for i in range(count):
        # The first bitmap covers startup, the second covers post-startup.
        if not any(flags[j // 8] & (1 << (j % 8)) for j in (i, count + i)):
            continue
        owner, _, name = struct.unpack_from("<HHI", dex, offset + 8 * i)
        descriptor = string(struct.unpack_from("<I", dex, types + owner * 4)[0])
        if descriptor.startswith(PREFIX):
            yield descriptor[len(PREFIX):-1], string(name).split("-")[0]


def check(apk):
    count, profile = unpack(apk, "baseline.prof", b"pro\0" b"010\0", "<BII")
    n, metadata = unpack(apk, "baseline.profm", b"prm\0" b"002\0", "<HII")
    if count != n:
        raise ValueError("Metadata count mismatch")
    pos = meta = 0
    headers = []
    for index in range(count):
        size, classes, hot, checksum, methods = struct.unpack_from("<HHIII", profile, pos)
        pos += 16
        key = profile[pos:pos + size]
        pos += size
        name = key.decode("ascii")
        if apk.getinfo(name).CRC != checksum:
            raise ValueError(f"{name} checksum mismatch")
        idx, length = struct.unpack_from("<HH", metadata, meta)
        meta += 4
        if idx != index or metadata[meta:meta + length] != key:
            raise ValueError("Profile metadata key mismatch")
        meta += length
        types, entries = struct.unpack_from("<IH", metadata, meta)
        meta += 6 + 2 * entries
        headers.append((name, classes, hot, methods, types))
    found = set()
    for name, classes, hot, methods, types in headers:
        dex = apk.read(name)
        if struct.unpack_from("<I", dex, 64)[0] != types:
            raise ValueError(f"{name} type count mismatch")
        pos += hot + classes * 2
        size = (methods * 2 + 7) // 8
        found.update(method_names(dex, methods, profile[pos:pos + size]))
        pos += size
    if pos != len(profile) or meta != len(metadata):
        raise ValueError("Profile size mismatch")
    if TARGETS - found:
        raise ValueError(f"Missing startup or post-startup methods {sorted(TARGETS - found)}")
    print(f"Verified {count} DEX profiles and metadata, including {sorted(TARGETS)}")


if __name__ == "__main__":
    with ZipFile(sys.argv[1]) as archive:
        check(archive)
