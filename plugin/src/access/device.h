#pragma once

#include <cstddef>
#include <optional>
#include <string>

enum class DeviceKind
{
	Browser,
	App
};

// As the API and the stored sessions name them.
const char *ToText(DeviceKind kind);
std::optional<DeviceKind> DeviceKindFromText(const std::string &text);

// A text someone else sent, fit for a row of a list: one line, without spaces around it and at most `maxBytes`
// bytes, cut between characters, and without the characters that show nothing or turn the text around, by which
// a row could look like another. Empty when nothing is left of it.
std::string OneLine(const std::string &text, std::size_t maxBytes);

// A name as a device may call itself: the 64 characters the clients take, of four bytes at most.
constexpr std::size_t MaxDeviceNameBytes = 256;
std::string DeviceName(const std::string &name);

// As long as a name of the DNS gets: one that is shown to be judged by its end is not cut short of it.
constexpr std::size_t MaxHostNameBytes = 253;
