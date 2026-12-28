#pragma once

#include <string>

std::string Sha256Hex(const std::string &s);

// HMAC-SHA-256 (RFC 2104) of `message` by `key`, in hex.
std::string HmacSha256Hex(const std::string &key, const std::string &message);
