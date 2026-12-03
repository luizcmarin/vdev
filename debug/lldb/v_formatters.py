# VDev data formatters for LLDB (lldb-dap): V strings, arrays and maps as values.
#
# Copyright (C) 2026 Luiz Marin. GPL-3.0-only, part of VDev.
#
# Loaded by VDev with `command script import <this file>`. Fields are read
# by name, never by offset. The C that V generates declares every array as
# `Array` and every map as `map`, without the element type, so elements are
# decoded by their size: a V string when the bytes have the shape of one,
# else an integer of 8, 4, 2 or 1 bytes, else (a struct) 8-byte words or the
# raw bytes.

import lldb

LIMIT_ITEMS = 200
LIMIT_BYTES = 4096


def _unsigned(value, name):
    return value.GetChildMemberWithName(name).GetValueAsUnsigned(0)


def _signed(value, name):
    return value.GetChildMemberWithName(name).GetValueAsSigned(0)


def _read(process, address, count):
    if address == 0 or count <= 0:
        return b""
    error = lldb.SBError()
    data = process.ReadMemory(address, count, error)
    if not error.Success():
        raise MemoryError(error.GetCString())
    return data


def _string_text(value):
    value = value.GetNonSyntheticValue()
    length = _signed(value, "len")
    pointer = _unsigned(value, "str")
    if length <= 0 or pointer == 0:
        return ""
    data = _read(value.GetProcess(), pointer, min(length, LIMIT_BYTES))
    return data.decode("utf-8", "replace") + ("..." if length > LIMIT_BYTES else "")


def string_summary(value, internal_dict):
    try:
        text = _string_text(value)
    except MemoryError:
        return "<unreadable string>"
    return '"' + text.replace("\\", "\\\\").replace('"', '\\"').replace("\n", "\\n") + '"'


def _first_type(target, *names):
    for name in names:
        found = target.FindFirstType(name)
        if found.IsValid():
            return found
    return None


def _element(parent, name, address, size, prefer_string=False):
    target = parent.GetTarget()
    string_type = _first_type(target, "string")
    if string_type is not None and size == string_type.GetByteSize():
        candidate = parent.CreateValueFromAddress(name, address, string_type)
        if prefer_string or _looks_like_string(candidate):
            return candidate
    integer = {
        8: ("i64", "long long"),
        4: ("i32", "int"),
        2: ("i16", "short"),
        1: ("u8", "unsigned char"),
    }.get(size)
    if integer is not None:
        found = _first_type(target, *integer)
        if found is not None and found.GetByteSize() == size:
            return parent.CreateValueFromAddress(name, address, found)
    # A struct: most V fields are 8 bytes wide (int, pointers, f64), so words
    # of 8 bytes show `Point{1, 2}` as {1, 2}; anything else as bytes.
    word = _first_type(target, "i64", "long long")
    if word is not None and size % 8 == 0:
        return parent.CreateValueFromAddress(name, address, word.GetArrayType(size // 8))
    byte = _first_type(target, "u8", "unsigned char")
    return parent.CreateValueFromAddress(name, address, byte.GetArrayType(max(size, 1)))


def _looks_like_string(value):
    length = _signed(value, "len")
    pointer = _unsigned(value, "str")
    if length < 0 or length > (1 << 31):
        return False
    if length == 0:
        return True
    if pointer == 0:
        return False
    try:
        _read(value.GetProcess(), pointer, 1)
        return True
    except MemoryError:
        return False


class ArraySynth:
    def __init__(self, value, internal_dict):
        self.value = value
        self.update()

    def update(self):
        raw = self.value.GetNonSyntheticValue()
        self.length = max(0, min(_signed(raw, "len"), LIMIT_ITEMS))
        self.size = _signed(raw, "element_size")
        self.data = _unsigned(raw, "data")
        if self.data == 0 or self.size <= 0:
            self.length = 0
        return False

    def num_children(self):
        return self.length

    def get_child_index(self, name):
        try:
            return int(name.lstrip("[").rstrip("]"))
        except ValueError:
            return -1

    def get_child_at_index(self, index):
        if index < 0 or index >= self.length:
            return None
        return _element(self.value, "[%d]" % index, self.data + index * self.size, self.size)

    def has_children(self):
        return True


def array_summary(value, internal_dict):
    raw = value.GetNonSyntheticValue()
    return "len=%d cap=%d" % (_signed(raw, "len"), _signed(raw, "cap"))


class MapSynth:
    def __init__(self, value, internal_dict):
        self.value = value
        self.entries = []
        self.update()

    def _data(self):
        raw = self.value.GetNonSyntheticValue()
        data = raw.GetChildMemberWithName("data")
        if data.IsValid() and data.GetType().IsPointerType():
            if data.GetValueAsUnsigned(0) == 0:
                return None
            return data.Dereference()
        return raw

    def update(self):
        self.entries = []
        data = self._data()
        if data is None:
            return False
        dense = data.GetChildMemberWithName("key_values")
        key_bytes = _signed(dense, "key_bytes")
        value_bytes = _signed(dense, "value_bytes")
        keys = _unsigned(dense, "keys")
        values = _unsigned(dense, "values")
        deletes = _unsigned(dense, "deletes")
        deleted = _unsigned(dense, "all_deleted")
        hash_kind = data.GetChildMemberWithName("hash_kind")
        self.string_keys = hash_kind.IsValid() and hash_kind.GetValueAsUnsigned(0) == 1
        process = self.value.GetProcess()
        for index in range(max(0, _signed(dense, "len"))):
            if len(self.entries) >= LIMIT_ITEMS:
                break
            try:
                if deletes > 0 and deleted != 0 and _read(process, deleted + index, 1) != b"\x00":
                    continue
            except MemoryError:
                break
            self.entries.append(
                (keys + index * key_bytes, key_bytes, values + index * value_bytes, value_bytes)
            )
        return False

    def num_children(self):
        return len(self.entries)

    def get_child_index(self, name):
        for index in range(len(self.entries)):
            if self._key_text(index) == name:
                return index
        return -1

    def _key_text(self, index):
        key_address, key_size, _, _ = self.entries[index]
        key = _element(self.value, "key", key_address, key_size, self.string_keys)
        if self.string_keys or key.GetTypeName() == "string":
            return "[%s]" % string_summary(key, None)
        return "[%s]" % key.GetValue()

    def get_child_at_index(self, index):
        if index < 0 or index >= len(self.entries):
            return None
        _, _, value_address, value_size = self.entries[index]
        return _element(self.value, self._key_text(index), value_address, value_size)

    def has_children(self):
        return True


def map_summary(value, internal_dict):
    raw = value.GetNonSyntheticValue()
    data = raw.GetChildMemberWithName("data")
    if data.IsValid() and data.GetType().IsPointerType():
        if data.GetValueAsUnsigned(0) == 0:
            return "len=0"
        data = data.Dereference()
    count = data.GetChildMemberWithName("count")
    if not count.IsValid():
        count = data.GetChildMemberWithName("len")
    return "len=%d" % count.GetValueAsSigned(0)


def __lldb_init_module(debugger, internal_dict):
    module = __name__
    for command in (
        "type summary add --category vdev --python-function %s.string_summary string" % module,
        "type summary add --category vdev --expand --python-function %s.array_summary array Array" % module,
        "type synthetic add --category vdev --python-class %s.ArraySynth array Array" % module,
        "type summary add --category vdev --expand --python-function %s.map_summary map" % module,
        "type synthetic add --category vdev --python-class %s.MapSynth map" % module,
        "type category enable vdev",
    ):
        debugger.HandleCommand(command)
