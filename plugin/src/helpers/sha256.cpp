#include "sha256.h"

#include <algorithm/sha2.hpp>

#ifdef _WIN32
#include <stdexcept>

#include <windows.h>
#include <bcrypt.h>
#else
#include <array>
#endif

std::string Sha256Hex(const std::string &s)
{
	return digestpp::sha256().absorb(s).hexdigest();
}

#ifdef _WIN32
std::string HmacSha256Hex(const std::string &key, const std::string &message)
{
	const auto bytes = [](const std::string &text)
	{ return reinterpret_cast<PUCHAR>(const_cast<char *>(text.data())); };
	BCRYPT_ALG_HANDLE algorithm = nullptr;
	if (!BCRYPT_SUCCESS(BCryptOpenAlgorithmProvider(&algorithm, BCRYPT_SHA256_ALGORITHM, nullptr, BCRYPT_ALG_HANDLE_HMAC_FLAG)))
		throw std::runtime_error("BCryptOpenAlgorithmProvider failed");
	unsigned char digest[32];
	const NTSTATUS status = BCryptHash(algorithm, bytes(key), static_cast<ULONG>(key.size()), bytes(message),
									   static_cast<ULONG>(message.size()), digest, sizeof(digest));
	BCryptCloseAlgorithmProvider(algorithm, 0);
	if (!BCRYPT_SUCCESS(status))
		throw std::runtime_error("BCryptHash failed");
	static constexpr char Digits[] = "0123456789abcdef";
	std::string hex;
	hex.reserve(sizeof(digest) * 2);
	for (const unsigned char byte : digest)
	{
		hex += Digits[byte >> 4];
		hex += Digits[byte & 0x0f];
	}
	return hex;
}
#else
// Linux has no HMAC of its own without one more library to load: made of the hash, as the RFC says.
std::string HmacSha256Hex(const std::string &key, const std::string &message)
{
	constexpr std::size_t BlockSize = 64;
	std::array<unsigned char, BlockSize> block{};
	if (key.size() > BlockSize)
		digestpp::sha256().absorb(key).digest(block.data(), 32);
	else
		std::copy(key.begin(), key.end(), block.begin());
	std::array<unsigned char, BlockSize> inner, outer;
	for (std::size_t i = 0; i < BlockSize; ++i)
	{
		inner[i] = block[i] ^ 0x36;
		outer[i] = block[i] ^ 0x5c;
	}
	std::array<unsigned char, 32> digest;
	digestpp::sha256().absorb(inner.data(), inner.size()).absorb(message).digest(digest.data(), digest.size());
	return digestpp::sha256().absorb(outer.data(), outer.size()).absorb(digest.data(), digest.size()).hexdigest();
}
#endif
