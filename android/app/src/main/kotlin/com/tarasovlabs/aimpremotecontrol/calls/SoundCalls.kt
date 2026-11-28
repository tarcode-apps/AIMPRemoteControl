package com.tarasovlabs.aimpremotecontrol.calls

import android.content.Context
import android.media.AudioAttributes
import android.media.AudioManager
import android.media.AudioPlaybackConfiguration
import android.media.AudioRecordingConfiguration
import android.media.MediaRecorder
import android.os.Build
import android.os.Handler
import android.os.Looper
import android.util.Log

private const val Tag = "SoundCalls"

/** What the phone's sound tells of a call. */
enum class SoundOfCall {
    None,

    /** The mode of a call, and nothing of one heard yet: a messenger's call being placed. */
    Placing,

    /** A ringtone, its mode or the voice of a call: a call that rings, or a messenger's that beeps while placed. */
    Heard,

    /** The microphone of a call: one that is talked in. */
    Talk,

    /** The mode of the phone's own call, which the system alone sets and takes back. */
    Phone
}

/**
 * What the phone's sound is of: [usages] of what plays, [sources] of what records, and the system's [mode]. A
 * messenger's call rings with the usage of a ringtone, with no mode of its own; talking, it has the mode of a
 * call, a voice and the microphone of one (`docs/android-app-plan.md`, Calls).
 */
fun soundOfCall(usages: Collection<Int>, sources: Collection<Int>, mode: Int): SoundOfCall = when {
    mode in PhoneCallModes -> SoundOfCall.Phone
    MediaRecorder.AudioSource.VOICE_COMMUNICATION in sources -> SoundOfCall.Talk
    mode == AudioManager.MODE_RINGTONE || usages.any { it in CallUsages } -> SoundOfCall.Heard
    mode in CommunicationModes -> SoundOfCall.Placing
    else -> SoundOfCall.None
}

private val CallUsages = setOf(
    AudioAttributes.USAGE_NOTIFICATION_RINGTONE,
    AudioAttributes.USAGE_VOICE_COMMUNICATION,
    AudioAttributes.USAGE_VOICE_COMMUNICATION_SIGNALLING
)

// Those of later systems by their values: the system before them never has them.
private const val ModeCallScreening = 4
private const val ModeCallRedirect = 5
private const val ModeCommunicationRedirect = 6
private val PhoneCallModes = setOf(AudioManager.MODE_IN_CALL, ModeCallScreening, ModeCallRedirect)
private val CommunicationModes = setOf(AudioManager.MODE_IN_COMMUNICATION, ModeCommunicationRedirect)

// Before Android 12 nothing tells of the mode, which a messenger sets as it places a call, before anything plays
// (its beeps were not told of on Android 11), and puts back after its last sound has gone: it is asked for.
private val ModeAsked = Build.VERSION.SDK_INT < Build.VERSION_CODES.S
private const val AskModeMs = 1000L

/**
 * How long a call stays after its sound is gone, where [sound] was heard of it; the shortest of a call counts.
 *
 * The phone's own call is over with its mode. A messenger's call that was talked in is over soon too; before
 * that its ringtone gives way to the voice as it is answered, and one being placed beeps with the usage of a
 * voice every 2.4 to 3.3 s (Telegram). From Android 12 on the system takes the mode back from a caller after
 * some seconds without a voice (AOSP), and nothing is heard until the other end answers; Android 11 leaves it
 * the mode while the call is placed (seen on OxygenOS 11).
 */
private fun endAfterMs(sound: SoundOfCall): Long = when (sound) {
    SoundOfCall.Phone -> 500
    SoundOfCall.Talk -> 2000
    SoundOfCall.Heard -> 5000
    SoundOfCall.Placing -> if (ModeAsked) 2000 else 30_000
    SoundOfCall.None -> Long.MAX_VALUE
}

/**
 * Calls as the phone's sound tells of them, a messenger's ones too, which the telephony knows nothing of, and
 * the phone's own with no permission. It hears between [start] and [stop], on the main thread, and tells
 * [calls] whether a call goes on as that changes; the first time as it starts.
 */
class SoundCalls(context: Context, private val calls: Calls) {
    private val audio = context.getSystemService(AudioManager::class.java)
    private val main = Handler(Looper.getMainLooper())

    private var playing: List<AudioPlaybackConfiguration> = emptyList()
    private var recording: List<AudioRecordingConfiguration> = emptyList()
    private var told: Boolean? = null

    // Of the call that goes on: the shortest endAfterMs of what was heard of it.
    private var endAfter = Long.MAX_VALUE
    private var ending = false
    private val end = Runnable {
        ending = false
        look(over = true)
    }
    private val askMode = object : Runnable {
        override fun run() {
            look()
            main.postDelayed(this, AskModeMs)
        }
    }
    private var stopModeWatch: (() -> Unit)? = null

    private val playbackCallback = object : AudioManager.AudioPlaybackCallback() {
        override fun onPlaybackConfigChanged(configs: List<AudioPlaybackConfiguration>) {
            playing = configs
            look()
        }
    }

    private val recordingCallback = object : AudioManager.AudioRecordingCallback() {
        override fun onRecordingConfigChanged(configs: List<AudioRecordingConfiguration>) {
            recording = configs
            look()
        }
    }

    fun start() {
        playing = audio.activePlaybackConfigurations
        recording = audio.activeRecordingConfigurations
        audio.registerAudioPlaybackCallback(playbackCallback, main)
        audio.registerAudioRecordingCallback(recordingCallback, main)
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
            val listener = AudioManager.OnModeChangedListener { look() }
            audio.addOnModeChangedListener({ main.post(it) }, listener)
            stopModeWatch = { audio.removeOnModeChangedListener(listener) }
        }
        look()
        if (ModeAsked) main.postDelayed(askMode, AskModeMs)
    }

    fun stop() {
        audio.unregisterAudioPlaybackCallback(playbackCallback)
        audio.unregisterAudioRecordingCallback(recordingCallback)
        stopModeWatch?.invoke()
        stopModeWatch = null
        main.removeCallbacks(end)
        main.removeCallbacks(askMode)
        ending = false
        calls.leave(CallSource.Sound)
    }

    private fun look(over: Boolean = false) {
        val usages = playing.map { it.audioAttributes.usage }
        val sources = recording.filter { !silenced(it) }.map { it.clientAudioSource }
        val mode = audio.mode
        val sound = soundOfCall(usages, sources, mode)
        if (sound != SoundOfCall.None) {
            main.removeCallbacks(end)
            ending = false
            endAfter = minOf(endAfter, endAfterMs(sound))
            if (told != true) say(true, sound, usages, sources, mode)
        } else if (told != true || over) {
            endAfter = Long.MAX_VALUE
            if (told != false) say(false, sound, usages, sources, mode)
        } else if (!ending) {
            ending = true
            main.postDelayed(end, endAfter)
        }
    }

    private fun say(call: Boolean, sound: SoundOfCall, usages: List<Int>, sources: List<Int>, mode: Int) {
        val heard = "$sound: playing $usages, recording $sources, mode $mode"
        Log.i(Tag, if (call) "a call, $heard" else "no call, $heard")
        told = call
        calls.tell(CallSource.Sound, call)
    }

    private fun silenced(config: AudioRecordingConfiguration): Boolean =
        Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q && config.isClientSilenced
}
