#!/usr/bin/env python3
"""Extract .NET assemblies from Stardew Valley Android's libassemblies.arm64-v8a.blob.so (XABA v2 + XALZ)."""

import os
import struct
import sys


def lz4_block_decompress(src: bytes, expected_size: int) -> bytes:
    out = bytearray()
    i = 0
    n = len(src)
    while i < n:
        token = src[i]
        i += 1

        lit_len = token >> 4
        if lit_len == 15:
            while i < n:
                b = src[i]
                i += 1
                lit_len += b
                if b != 255:
                    break
        out.extend(src[i : i + lit_len])
        i += lit_len

        if i >= n:
            break

        offset = src[i] | (src[i + 1] << 8)
        i += 2
        if offset == 0 or offset > len(out):
            raise ValueError(f"Invalid LZ4 match offset {offset} at out_len={len(out)}")

        match_len = (token & 0x0F) + 4
        if match_len == 19:
            while i < n:
                b = src[i]
                i += 1
                match_len += b
                if b != 255:
                    break

        for _ in range(match_len):
            out.append(out[-offset])

    if len(out) != expected_size:
        raise ValueError(f"Decompressed size mismatch: got {len(out)}, expected {expected_size}")
    return bytes(out)


def extract_blob(blob_path: str, out_dir: str) -> list[str]:
    with open(blob_path, "rb") as f:
        data = f.read()

    off = data.find(b"XABA")
    if off < 0:
        raise RuntimeError(f"XABA magic not found in {blob_path}")

    magic, version, local_count, global_count, index_size = struct.unpack_from("<4sIIII", data, off)
    if magic != b"XABA":
        raise RuntimeError(f"Unexpected magic: {magic!r}")

    print(f"Found XABA store version=0x{version:08x} local={local_count} global={global_count}")

    desc_off = off + 20 + index_size
    descriptors = []
    for i in range(local_count):
        mapping_idx, data_off, data_size, _dbg_off, _dbg_size, _cfg_off, _cfg_size = struct.unpack_from(
            "<7I", data, desc_off + i * 28
        )
        descriptors.append((mapping_idx, data_off, data_size))

    name_off = desc_off + local_count * 28
    names = []
    cur = name_off
    for _ in range(local_count):
        (name_len,) = struct.unpack_from("<I", data, cur)
        cur += 4
        name = data[cur : cur + name_len].decode("utf-8")
        cur += name_len
        names.append(name)

    os.makedirs(out_dir, exist_ok=True)
    extracted: list[str] = []

    for i, (mapping_idx, data_off, data_size) in enumerate(descriptors):
        name = names[i]
        raw = data[off + data_off : off + data_off + data_size]
        if raw[:4] == b"XALZ":
            _desc_idx, uncompressed_size = struct.unpack_from("<II", raw, 4)
            assembly_bytes = lz4_block_decompress(raw[12:], uncompressed_size)
        else:
            assembly_bytes = raw

        filename = name if name.endswith(".dll") else f"{name}.dll"
        out_path = os.path.join(out_dir, filename)
        with open(out_path, "wb") as out_f:
            out_f.write(assembly_bytes)
        extracted.append(filename)

    return extracted


def main() -> None:
    blob_path = sys.argv[1] if len(sys.argv) > 1 else "refs/libassemblies.arm64-v8a.blob.so"
    out_dir = sys.argv[2] if len(sys.argv) > 2 else "refs/extracted"
    files = extract_blob(blob_path, out_dir)
    print(f"Extracted {len(files)} assemblies to {out_dir}")
    for name in sorted(files):
        if any(k in name.lower() for k in ("stardew", "monogame", "xtile")):
            print(f"  - {name}")


if __name__ == "__main__":
    main()
