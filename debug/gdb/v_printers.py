# VDev pretty printers for GDB: V strings, arrays and maps as values.
#
# Copyright (C) 2026 Luiz Marin. GPL-3.0-only, part of VDev.
#
# Loaded by VDev with `-iex "source <this file>"`. Fields are always read by
# name, never by offset, so the printers keep working when V changes the
# width of a field (it moved `len` from int to i64).
#
# The C that V generates declares every array as `Array` and every map as
# `map`, without the element type, so elements are decoded by their size:
# a V string when the bytes have the shape of one, else an integer of 8, 4,
# 2 or 1 bytes, else (a struct) 8-byte words or the raw bytes.

import gdb
import gdb.printing

# Most elements shown for one array or map, and most bytes of one string.
LIMIT_ITEMS = 200
LIMIT_BYTES = 4096


def _lookup(*names):
    for name in names:
        try:
            return gdb.lookup_type(name)
        except gdb.error:
            continue
    return None


def _inferior():
    return gdb.selected_inferior()


def _read_bytes(address, count):
    if address == 0 or count <= 0:
        return b""
    return bytes(_inferior().read_memory(address, count))


def _string_text(value):
    length = int(value["len"])
    pointer = int(value["str"])
    if length <= 0 or pointer == 0:
        return ""
    data = _read_bytes(pointer, min(length, LIMIT_BYTES))
    text = data.decode("utf-8", "replace")
    return text + ("..." if length > LIMIT_BYTES else "")


def _looks_like_string(address, string_type):
    """True when the bytes at `address` read as a sane V string."""
    try:
        value = gdb.Value(address).cast(string_type.pointer()).dereference()
        length = int(value["len"])
        pointer = int(value["str"])
        if length < 0 or length > (1 << 31):
            return False
        if length == 0:
            return True
        if pointer == 0:
            return False
        _read_bytes(pointer, 1)
        return True
    except (gdb.error, gdb.MemoryError, RuntimeError):
        return False


def _element(address, size, prefer_string=False):
    """The element of `size` bytes at `address` as a gdb.Value."""
    string_type = _lookup("string", "struct string")
    if string_type is not None and size == string_type.sizeof:
        if prefer_string or _looks_like_string(address, string_type):
            return gdb.Value(address).cast(string_type.pointer()).dereference()
    integer = {
        8: _lookup("i64", "long long", "long"),
        4: _lookup("i32", "int"),
        2: _lookup("i16", "short"),
        1: _lookup("u8", "unsigned char"),
    }.get(size)
    if integer is not None and integer.sizeof == size:
        return gdb.Value(address).cast(integer.pointer()).dereference()
    # A struct: most V fields are 8 bytes wide (int, pointers, f64), so words
    # of 8 bytes show `Point{1, 2}` as {1, 2}; anything else as bytes.
    word = _lookup("i64", "long long")
    if word is not None and size % 8 == 0:
        return gdb.Value(address).cast(word.array(size // 8 - 1).pointer()).dereference()
    byte = _lookup("u8", "unsigned char")
    return gdb.Value(address).cast(byte.array(max(size, 1) - 1).pointer()).dereference()


class StringPrinter:
    def __init__(self, value):
        self.value = value

    def to_string(self):
        try:
            return _string_text(self.value)
        except (gdb.error, gdb.MemoryError):
            return "<unreadable string>"

    def display_hint(self):
        return "string"


class ArrayPrinter:
    def __init__(self, value):
        self.value = value

    def to_string(self):
        return "len=%d cap=%d" % (int(self.value["len"]), int(self.value["cap"]))

    def children(self):
        length = int(self.value["len"])
        size = int(self.value["element_size"])
        data = int(self.value["data"])
        if data == 0 or size <= 0:
            return
        for index in range(min(length, LIMIT_ITEMS)):
            try:
                yield "[%d]" % index, _element(data + index * size, size)
            except (gdb.error, gdb.MemoryError):
                return

    def display_hint(self):
        return "array"


class MapPrinter:
    def __init__(self, value):
        self.value = value

    def _data(self):
        data = self.value["data"]
        if data.type.strip_typedefs().code == gdb.TYPE_CODE_PTR:
            if int(data) == 0:
                return None
            return data.dereference()
        return data

    def to_string(self):
        data = self._data()
        if data is None:
            return "len=0"
        count = data["count"] if _has_field(data, "count") else data["len"]
        return "len=%d" % int(count)

    def children(self):
        data = self._data()
        if data is None:
            return
        dense = data["key_values"]
        key_bytes = int(dense["key_bytes"])
        value_bytes = int(dense["value_bytes"])
        keys = int(dense["keys"])
        values = int(dense["values"])
        deletes = int(dense["deletes"])
        deleted = int(dense["all_deleted"])
        string_keys = _has_field(data, "hash_kind") and int(data["hash_kind"]) == 1
        shown = 0
        for index in range(int(dense["len"])):
            if shown >= LIMIT_ITEMS:
                return
            try:
                if deletes > 0 and deleted != 0 and _read_bytes(deleted + index, 1) != b"\x00":
                    continue
                key = _element(keys + index * key_bytes, key_bytes, string_keys)
                item = _element(values + index * value_bytes, value_bytes)
            except (gdb.error, gdb.MemoryError):
                return
            yield "[%d]" % (2 * shown), key
            yield "[%d]" % (2 * shown + 1), item
            shown += 1

    def display_hint(self):
        return "map"


def _has_field(value, name):
    return any(field.name == name for field in value.type.strip_typedefs().fields())


def _lookup_printer(value):
    kind = value.type.strip_typedefs()
    if kind.code != gdb.TYPE_CODE_STRUCT:
        return None
    tag = kind.tag or kind.name
    if tag == "string" and _has_field(value, "str") and _has_field(value, "len"):
        return StringPrinter(value)
    if tag == "array" and _has_field(value, "element_size"):
        return ArrayPrinter(value)
    if tag == "map" and (_has_field(value, "data") or _has_field(value, "key_values")):
        return MapPrinter(value)
    return None


gdb.pretty_printers.append(_lookup_printer)
