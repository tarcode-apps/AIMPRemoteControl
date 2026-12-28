#pragma once

#include <optional>
#include <string>

// Whether the file could be deleted right now: it exists and nothing denies the
// deletion, be it the rights, a read-only volume or another process holding it.
bool CanDeleteFile(const std::string &utf8Path);

// A strong HTTP entity tag of the file as it is now, without reading it: its size,
// the time of its last write and that of the last change of its record, which the
// system sets on every write and every change of the file's times. So a file
// written over with as many bytes and its time of writing set back gets another
// tag. Nothing where the file cannot be looked at.
std::optional<std::string> FileEntityTag(const std::string &utf8Path);
