package com.tarasovlabs.aimpremotecontrol.calls

import android.media.AudioAttributes
import android.media.AudioManager
import android.media.MediaRecorder
import com.tarasovlabs.aimpremotecontrol.calls.CallSource.Sound
import com.tarasovlabs.aimpremotecontrol.calls.CallSource.Telephony
import org.junit.Assert.assertEquals
import org.junit.Test

class CallSourcesTest {
    @Test
    fun beginsACallWithTheFirstSourceAndEndsItWithTheLast() {
        assertEquals(setOf(Sound) to CallEdge.Started, told(emptySet(), Sound, call = true))
        // A messenger's call the phone's own comes into goes on after it.
        assertEquals(setOf(Sound, Telephony) to null, told(setOf(Sound), Telephony, call = true))
        assertEquals(setOf(Sound) to null, told(setOf(Sound, Telephony), Telephony, call = false))
        assertEquals(emptySet<CallSource>() to CallEdge.Ended, told(setOf(Sound), Sound, call = false))
    }

    @Test
    fun takesTheSoundThatBeginsDuringThePhonesCallForItsOwn() {
        // The call ends as the telephony tells, while its sound lingers; the sound's own end then changes nothing.
        assertEquals(setOf(Telephony) to null, told(setOf(Telephony), Sound, call = true))
        assertEquals(emptySet<CallSource>() to CallEdge.Ended, told(setOf(Telephony), Telephony, call = false))
        assertEquals(setOf(Telephony) to null, told(setOf(Telephony), Sound, call = false))
    }

    @Test
    fun takesASourceThatTellsOfTheSameCallAgainForNothingNew() {
        // Ringing, then talking.
        assertEquals(setOf(Telephony) to null, told(setOf(Telephony), Telephony, call = true))
    }

    @Test
    fun takesAnEndWithNothingKnownOfTheCallForAnEnd() {
        // A process started for the end of a call an earlier one heard begin.
        assertEquals(emptySet<CallSource>() to CallEdge.Ended, told(emptySet(), Telephony, call = false))
    }

    private val ringtone = AudioAttributes.USAGE_NOTIFICATION_RINGTONE
    private val voice = AudioAttributes.USAGE_VOICE_COMMUNICATION
    private val music = AudioAttributes.USAGE_MEDIA
    private val notification = AudioAttributes.USAGE_NOTIFICATION
    private val microphone = MediaRecorder.AudioSource.VOICE_COMMUNICATION

    @Test
    fun hearsAMessengersCallFromItsRingingOn() {
        // As Telegram on Android 11: ringing with no mode of its own, then the mode, the voice and the microphone.
        assertEquals(SoundOfCall.Heard, soundOfCall(listOf(ringtone, music), emptyList(), AudioManager.MODE_NORMAL))
        assertEquals(
            SoundOfCall.Talk,
            soundOfCall(listOf(voice), listOf(microphone), AudioManager.MODE_IN_COMMUNICATION)
        )
        assertEquals(SoundOfCall.Talk, soundOfCall(emptyList(), listOf(microphone), AudioManager.MODE_NORMAL))
    }

    @Test
    fun hearsTheBeepsOfACallBeingPlacedAsItsVoice() {
        assertEquals(SoundOfCall.Heard, soundOfCall(listOf(voice), emptyList(), AudioManager.MODE_IN_COMMUNICATION))
        assertEquals(SoundOfCall.Heard, soundOfCall(listOf(voice), emptyList(), AudioManager.MODE_NORMAL))
    }

    @Test
    fun takesTheModeAloneForACallBeingPlaced() {
        assertEquals(SoundOfCall.Placing, soundOfCall(emptyList(), emptyList(), AudioManager.MODE_IN_COMMUNICATION))
    }

    @Test
    fun hearsThePhonesOwnCallByTheModeWhateverElseSounds() {
        assertEquals(SoundOfCall.Phone, soundOfCall(emptyList(), emptyList(), AudioManager.MODE_IN_CALL))
        assertEquals(SoundOfCall.Phone, soundOfCall(listOf(voice), listOf(microphone), AudioManager.MODE_IN_CALL))
    }

    @Test
    fun hearsTheModeOfARingtoneAsOne() {
        // Any app may set it: a messenger's call that rings is not the phone's own.
        assertEquals(SoundOfCall.Heard, soundOfCall(emptyList(), emptyList(), AudioManager.MODE_RINGTONE))
    }

    @Test
    fun takesMusicNotificationsAndOtherRecordingsForNoCall() {
        assertEquals(
            SoundOfCall.None,
            soundOfCall(listOf(music, notification), listOf(MediaRecorder.AudioSource.MIC), AudioManager.MODE_NORMAL)
        )
    }
}
