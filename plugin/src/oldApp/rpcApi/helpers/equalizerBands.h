#pragma once

#include <cmath>

#include "player/playerFeatures.h"

constexpr int EqualizerBandCount = 18;

// The app's percents of a band, over the player's range of its gain.
inline int EqualizerDbToPercent(float db, const player::ValueRange &range)
{
	const float min = static_cast<float>(range.Min), max = static_cast<float>(range.Max);
	return static_cast<int>(std::floor((db - min) / (max - min) * 100.0f));
}

inline float EqualizerPercentToDb(int percent, const player::ValueRange &range)
{
	const float min = static_cast<float>(range.Min), max = static_cast<float>(range.Max);
	return min + (max - min) * static_cast<float>(percent) / 100.0f;
}
