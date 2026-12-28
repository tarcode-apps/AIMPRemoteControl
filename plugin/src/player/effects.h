#pragma once

#include <optional>
#include <string>
#include <vector>

class IAIMPCore;

namespace player
{
	struct EqualizerBand
	{
		double Frequency = 0; // Hz
		double Gain = 0;	  // dB
	};

	struct EqualizerState
	{
		bool Active = false;
		bool Auto = false; // the player picks a preset by the track's genre
		double Preamp = 0; // dB
		// The preset whose gains the bands hold right now; none for a custom curve.
		std::optional<std::string> Preset;
		std::vector<EqualizerBand> Bands;
	};

	// In the units of the player's properties; how far each goes is PlayerFeatures::Sound.
	struct EffectsState
	{
		float Balance = 0;
		float Speed = 1;
		float Tempo = 1;
		float Pitch = 0;
		float Echo = 0;
		float Reverb = 0;
		float Flanger = 0;
		float Chorus = 0;
		float TrueBass = 0;
		float Enhancer = 1;
		EqualizerState Equalizer;
	};

	EffectsState GetEffects(IAIMPCore *core);
	int EqualizerBandCount(IAIMPCore *core);

	struct BandGain
	{
		int Index = 0;
		double Gain = 0;
	};

	struct EffectsPatch
	{
		std::optional<float> Balance;
		std::optional<float> Speed;
		std::optional<float> Tempo;
		std::optional<float> Pitch;
		std::optional<float> Echo;
		std::optional<float> Reverb;
		std::optional<float> Flanger;
		std::optional<float> Chorus;
		std::optional<float> TrueBass;
		std::optional<float> Enhancer;
		std::optional<bool> EqualizerActive;
		std::optional<bool> EqualizerAuto;
		std::optional<double> Preamp;
		std::vector<BandGain> Bands;
	};

	bool ApplyEffectsPatch(IAIMPCore *core, const EffectsPatch &patch);

	std::vector<std::string> EqualizerPresetNames(IAIMPCore *core);

	enum class PresetResult
	{
		Ok,
		NotFound,
		Exists,
		Failed
	};

	PresetResult ApplyEqualizerPreset(IAIMPCore *core, const std::string &name);
	// Keeps the current gains under the name: a new preset, or the one that has it.
	PresetResult SaveEqualizerPreset(IAIMPCore *core, const std::string &name);
	PresetResult DeleteEqualizerPreset(IAIMPCore *core, const std::string &name);
	// Refused with Exists when another preset has the new name.
	PresetResult RenameEqualizerPreset(IAIMPCore *core, const std::string &name, const std::string &newName);
}
