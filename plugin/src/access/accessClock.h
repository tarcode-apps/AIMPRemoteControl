#pragma once

#include <chrono>
#include <cstdint>
#include <functional>

// The clock the lists of access keep their times by, which the tests set.
using AccessClock = std::function<std::chrono::system_clock::time_point()>;

// Milliseconds since 1970 by the clock.
inline std::int64_t MillisecondsNow(const AccessClock &clock)
{
	return std::chrono::duration_cast<std::chrono::milliseconds>(clock().time_since_epoch()).count();
}
