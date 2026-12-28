#pragma once

#include <cstddef>
#include <string>

// The text cut to at most `maxBytes` bytes, between characters.
inline std::string Utf8Prefix(const std::string &text, std::size_t maxBytes)
{
	if (text.size() <= maxBytes)
		return text;
	std::size_t end = maxBytes;
	while (end > 0 && (static_cast<unsigned char>(text[end]) & 0xC0) == 0x80)
		--end;
	return text.substr(0, end);
}
