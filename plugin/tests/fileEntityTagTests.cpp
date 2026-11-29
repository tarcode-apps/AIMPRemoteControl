// FileEntityTag: the version of a track's file that a resumed download names, so
// that a range of another version is not sent.
#include "helpers/fileAccess.h"
#include "helpers/utf8Path.h"

#include <chrono>
#include <filesystem>
#include <fstream>
#include <string>
#include <thread>

#include "check.h"

int main()
{
	const std::filesystem::path path = std::filesystem::temp_directory_path() / u8"fileEntityTagTests Трек.bin";
	const std::string file = PathToUtf8(path);
	const auto write = [&](char byte) { std::ofstream(path, std::ios::binary) << std::string(1000, byte); };
	// The file system's clock steps in milliseconds; a change within one step would look like none.
	const auto later = [] { std::this_thread::sleep_for(std::chrono::milliseconds(50)); };

	write('a');
	const std::optional<std::string> first = FileEntityTag(file);
	Check("a file has a tag", first.has_value());
	Check("the tag is a strong one", first && first->size() > 2 && first->front() == '"' && first->back() == '"');
	Check("the same file keeps its tag", FileEntityTag(file) == first);

	later();
	const std::filesystem::file_time_type written = std::filesystem::last_write_time(path);
	write('b');
	std::filesystem::last_write_time(path, written);
	Check("the time of writing is set back exactly", std::filesystem::last_write_time(path) == written);
	Check("written over with as many bytes, its time of writing set back, it has another tag", FileEntityTag(file) != first);

	std::filesystem::remove(path);
	Check("no file, no tag", !FileEntityTag(file).has_value());
	return Finish();
}
