#include "device.h"

#include <stdexcept>

#include "utf8Prefix.h"

const char *ToText(DeviceKind kind)
{
	switch (kind)
	{
	case DeviceKind::Browser:
		return "browser";
	case DeviceKind::App:
		return "app";
	}
	throw std::invalid_argument("unknown device kind");
}

std::optional<DeviceKind> DeviceKindFromText(const std::string &text)
{
	for (const DeviceKind kind : {DeviceKind::Browser, DeviceKind::App})
		if (text == ToText(kind))
			return kind;
	return std::nullopt;
}

std::string DeviceName(const std::string &name)
{
	return OneLine(name, MaxDeviceNameBytes);
}

namespace
{
	// The soft hyphen, the marks of no width and of direction, the separators of lines and the byte order mark.
	bool ShowsNothing(char32_t c)
	{
		return c == 0xAD || (c >= 0x200B && c <= 0x200F) || (c >= 0x2028 && c <= 0x202E) || (c >= 0x2060 && c <= 0x2069) || c == 0xFEFF;
	}
}

std::string OneLine(const std::string &text, std::size_t maxBytes)
{
	std::string line;
	for (std::size_t i = 0; i < text.size();)
	{
		const auto byte = [&](std::size_t at)
		{ return static_cast<unsigned char>(text[at]); };
		// All that is looked for has two or three bytes; anything else is taken as it is.
		char32_t c = 0x10000;
		std::size_t length = 1;
		if (byte(i) < 0x80)
			c = byte(i);
		else if ((byte(i) & 0xE0) == 0xC0 && i + 1 < text.size())
		{
			c = (byte(i) & 0x1F) << 6 | (byte(i + 1) & 0x3F);
			length = 2;
		}
		else if ((byte(i) & 0xF0) == 0xE0 && i + 2 < text.size())
		{
			c = (byte(i) & 0x0F) << 12 | (byte(i + 1) & 0x3F) << 6 | (byte(i + 2) & 0x3F);
			length = 3;
		}
		// The control characters and the space that does not break are spaces.
		if (c < 0x20 || (c >= 0x7F && c <= 0xA0))
			line += ' ';
		else if (!ShowsNothing(c))
			line.append(text, i, length);
		i += length;
	}
	const std::size_t first = line.find_first_not_of(' ');
	if (first == std::string::npos)
		return {};
	std::string cut = Utf8Prefix(line.substr(first), maxBytes);
	cut.erase(cut.find_last_not_of(' ') + 1);
	return cut;
}
