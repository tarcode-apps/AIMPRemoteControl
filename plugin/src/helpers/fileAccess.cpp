#include "fileAccess.h"

#ifdef _WIN32
#include <windows.h>
#else
#include <sys/stat.h>
#include <unistd.h>
#endif

#include <cstdint>
#include <cstdio>
#include <filesystem>
#include <system_error>

#include "utf8Path.h"

namespace
{
	std::string EntityTag(std::uint64_t written, std::uint64_t changed, std::uint64_t size)
	{
		char tag[3 * 16 + 5];
		std::snprintf(tag, sizeof tag, "\"%llx-%llx-%llx\"", static_cast<unsigned long long>(written),
					  static_cast<unsigned long long>(changed), static_cast<unsigned long long>(size));
		return tag;
	}
}

bool CanDeleteFile(const std::string &utf8Path)
{
	const std::filesystem::path path = PathFromUtf8(utf8Path);
#ifdef _WIN32
	// A handle with the DELETE right is granted only when a deletion would be: the
	// rights, a write-protected volume and a sharing conflict all deny it.
	const HANDLE handle = CreateFileW(path.c_str(), DELETE, FILE_SHARE_READ | FILE_SHARE_WRITE | FILE_SHARE_DELETE, nullptr,
									  OPEN_EXISTING, FILE_ATTRIBUTE_NORMAL, nullptr);
	if (handle == INVALID_HANDLE_VALUE)
		return false;
	CloseHandle(handle);
	return true;
#else
	std::error_code error;
	return std::filesystem::is_regular_file(path, error) && access(path.parent_path().c_str(), W_OK) == 0;
#endif
}

std::optional<std::string> FileEntityTag(const std::string &utf8Path)
{
	const std::filesystem::path path = PathFromUtf8(utf8Path);
#ifdef _WIN32
	const HANDLE handle = CreateFileW(path.c_str(), FILE_READ_ATTRIBUTES, FILE_SHARE_READ | FILE_SHARE_WRITE | FILE_SHARE_DELETE,
									  nullptr, OPEN_EXISTING, FILE_ATTRIBUTE_NORMAL, nullptr);
	if (handle == INVALID_HANDLE_VALUE)
		return std::nullopt;
	FILE_BASIC_INFO basic{};
	FILE_STANDARD_INFO standard{};
	const bool read = GetFileInformationByHandleEx(handle, FileBasicInfo, &basic, sizeof basic) &&
					  GetFileInformationByHandleEx(handle, FileStandardInfo, &standard, sizeof standard);
	CloseHandle(handle);
	if (!read)
		return std::nullopt;
	return EntityTag(basic.LastWriteTime.QuadPart, basic.ChangeTime.QuadPart, standard.EndOfFile.QuadPart);
#else
	struct stat status{};
	if (stat(path.c_str(), &status) != 0)
		return std::nullopt;
	const auto nanoseconds = [](const timespec &time)
	{ return static_cast<std::uint64_t>(time.tv_sec) * 1'000'000'000u + static_cast<std::uint64_t>(time.tv_nsec); };
	return EntityTag(nanoseconds(status.st_mtim), nanoseconds(status.st_ctim), static_cast<std::uint64_t>(status.st_size));
#endif
}
