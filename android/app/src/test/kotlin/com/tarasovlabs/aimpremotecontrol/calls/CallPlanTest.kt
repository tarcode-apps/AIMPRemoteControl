package com.tarasovlabs.aimpremotecontrol.calls

import com.tarasovlabs.aimpremotecontrol.player.Playback
import com.tarasovlabs.aimpremotecontrol.player.PlayerState
import com.tarasovlabs.aimpremotecontrol.player.Track
import com.tarasovlabs.aimpremotecontrol.players.CallAction
import com.tarasovlabs.aimpremotecontrol.players.Player
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

class CallPlanTest {
    private val track = Track("C:\\Music\\One.mp3", "Track One", "Artist A", "Album X", coverHash = "")
    private val other = track.copy(fileUri = "C:\\Music\\Two.mp3")
    private val lowering = Player("1", "10.0.0.5", callAction = CallAction.LowerVolume, callVolume = 20)
    private val pausing = lowering.copy(callAction = CallAction.Pause)

    private fun state(playback: Playback, volume: Double = 0.75, mute: Boolean = false, track: Track? = this.track) =
        PlayerState(playback, if (playback == Playback.Stopped) null else track, volume = volume, mute = mute)

    @Test
    fun lowersThePlayersVolumeAndRemembersWhatItWas() {
        assertEquals(
            CallStep.SetVolume(0.2) to CallChange(volumeBefore = 0.75, volumeSet = 0.2),
            startOfCall(lowering, state(Playback.Playing))
        )
    }

    @Test
    fun neverRaisesTheVolumeNorTouchesAMutedPlayer() {
        assertNull(startOfCall(lowering, state(Playback.Playing, volume = 0.2)))
        assertNull(startOfCall(lowering, state(Playback.Playing, volume = 0.1)))
        assertNull(startOfCall(lowering, state(Playback.Playing, volume = 0.0, mute = true)))
    }

    @Test
    fun pausesThePlayerAndRemembersTheTrack() {
        assertEquals(
            CallStep.Pause to CallChange(pausedTrack = track.fileUri),
            startOfCall(pausing, state(Playback.Playing))
        )
    }

    @Test
    fun leavesAPlayerThatDoesNotPlayAndOneWithNoAction() {
        for (player in listOf(lowering, pausing)) {
            assertNull(startOfCall(player, state(Playback.Paused)))
            assertNull(startOfCall(player, state(Playback.Stopped)))
        }
        assertNull(startOfCall(lowering.copy(callAction = CallAction.None), state(Playback.Playing)))
    }

    @Test
    fun bringsTheVolumeBackWhereTheUserLeftItAlone() {
        val change = CallChange(volumeBefore = 0.75, volumeSet = 0.2)

        assertEquals(CallStep.SetVolume(0.75), endOfCall(change, state(Playback.Playing, volume = 0.2)))
        // The player keeps the volume as a float; and what it plays is no matter.
        assertEquals(CallStep.SetVolume(0.75), endOfCall(change, state(Playback.Paused, volume = 0.200000003)))
        assertEquals(CallStep.SetVolume(0.75), endOfCall(change, state(Playback.Playing, volume = 0.2, track = other)))
    }

    @Test
    fun leavesAVolumeTheUserChangedDuringTheCall() {
        val change = CallChange(volumeBefore = 0.75, volumeSet = 0.2)

        assertNull(endOfCall(change, state(Playback.Playing, volume = 0.35)))
        assertNull(endOfCall(change, state(Playback.Playing, volume = 0.0, mute = true)))
    }

    @Test
    fun resumesThePausedTrackWhereTheUserLeftItAlone() {
        val change = CallChange(pausedTrack = track.fileUri)

        assertEquals(CallStep.Resume, endOfCall(change, state(Playback.Paused)))
        // Resumed, stopped or moved on to another track by the user: theirs to keep.
        assertNull(endOfCall(change, state(Playback.Playing)))
        assertNull(endOfCall(change, state(Playback.Stopped)))
        assertNull(endOfCall(change, state(Playback.Paused, track = other)))
    }

    @Test
    fun restoresTheVolumeWhenAskedWhateverItIsNow() {
        val change = CallChange(volumeBefore = 0.75, volumeSet = 0.2)

        assertEquals(CallStep.SetVolume(0.75), restoreOf(change, state(Playback.Playing, volume = 0.2)))
        assertEquals(CallStep.SetVolume(0.75), restoreOf(change, state(Playback.Playing, volume = 0.35)))
        assertEquals(CallStep.SetVolume(0.75), restoreOf(change, state(Playback.Stopped, volume = 0.0, mute = true)))
    }

    @Test
    fun resumesAPausedPlayerWhenAskedAndLeavesAPlayingOne() {
        val change = CallChange(pausedTrack = track.fileUri)

        assertEquals(CallStep.Resume, restoreOf(change, state(Playback.Paused)))
        assertEquals(CallStep.Resume, restoreOf(change, state(Playback.Paused, track = other)))
        // The player's play would start a playing track anew.
        assertNull(restoreOf(change, state(Playback.Playing)))
    }
}
