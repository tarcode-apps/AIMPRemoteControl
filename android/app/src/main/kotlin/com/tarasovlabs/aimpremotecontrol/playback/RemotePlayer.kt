package com.tarasovlabs.aimpremotecontrol.playback

import android.os.Looper
import android.os.SystemClock
import android.util.Log
import androidx.annotation.OptIn
import androidx.core.net.toUri
import androidx.media3.common.C
import androidx.media3.common.DeviceInfo
import androidx.media3.common.MediaItem
import androidx.media3.common.MediaMetadata
import androidx.media3.common.PlaybackParameters
import androidx.media3.common.Player
import androidx.media3.common.SimpleBasePlayer
import androidx.media3.common.util.UnstableApi
import com.google.common.util.concurrent.Futures
import com.google.common.util.concurrent.ListenableFuture
import com.tarasovlabs.aimpremotecontrol.network.HttpStatusException
import com.tarasovlabs.aimpremotecontrol.player.PlayerApi
import com.tarasovlabs.aimpremotecontrol.player.PlayerConnection
import java.io.IOException
import java.net.HttpURLConnection
import kotlin.math.abs
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Job
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch

private const val Tag = "RemotePlayer"

/**
 * AIMP on another computer as a Media3 player, for the media session: it plays nothing on this device and
 * takes no audio focus. Its state is what the player last told, and its commands are requests to the player.
 *
 * A command is taken at once, with what it is expected to do: the request is answered before the player's
 * event comes, and a state read in between would show the seek bar where it was. What the player tells
 * next stands, whatever was expected, and so does what it told last when the command fails.
 *
 * @param noCover the cover of what has none, as an image file.
 * @param scope where the commands are sent from, on the thread of [looper].
 */
@OptIn(UnstableApi::class)
class RemotePlayer(looper: Looper, private val noCover: ByteArray, private val scope: CoroutineScope) :
    SimpleBasePlayer(looper) {
    /** The connection the commands go through; none while no player is connected. */
    var connection: PlayerConnection? = null

    /** What the player is on, as it last told; null for nothing to show. Set on the player's own thread. */
    var told: NowPlaying? = null
        set(value) {
            field = value
            if (value != null && !value.muted) heardVolume = value.volume
            show(value)
        }

    // What is told, or what a command made of it until the player tells again.
    private var shown: NowPlaying? = null

    // The position moved by more than its telling is late: the session hears of it once.
    private var jumped = false

    // The volume last told of the player unmuted: a muted one tells none, and brings it back as it is unmuted.
    private var heardVolume: Double? = null

    // A change of the volume not sent yet. The changes go one request at a time: the rocker repeats faster
    // than the player answers, and two requests at once may reach it in either order.
    private var volumeAsked: VolumeChange? = null
    private var volumeSending: Job? = null

    // For a while after a change of the volume made here, the volume is shown as it was made: the player's
    // echoes of the steps before would take it back, and the next step would start from there.
    private var volumeHeld: Job? = null

    private fun show(next: NowPlaying?) {
        val before = shown
        val value = if (volumeHeld != null && before != null && next != null) {
            next.copy(volume = before.volume, muted = before.muted)
        } else {
            next
        }
        if (before == value) return
        shown = value
        if (before != null && value != null && before.id == value.id) {
            val now = SystemClock.elapsedRealtime()
            jumped = abs(value.position(now) - before.position(now)) > JumpMs
        }
        invalidateState()
    }

    override fun getState(): State {
        // Remote from the start and always: Media3 gives the platform session its kind, and the rocker with
        // it, only as the device changes.
        val state = State.Builder().setAvailableCommands(Commands).setDeviceInfo(Device)
        val shown = shown ?: return state.build()
        val metadata = MediaMetadata.Builder()
            .setTitle(shown.title)
            .setArtist(shown.artist)
            .setAlbumTitle(shown.album)
        // The session's cover loader asks the player for it.
        if (shown.cover.isEmpty()) {
            metadata.setArtworkData(noCover, MediaMetadata.PICTURE_TYPE_FRONT_COVER)
        } else {
            metadata.setArtworkUri(shown.cover.toUri())
        }
        val item = MediaItemData.Builder(shown.id)
            .setMediaItem(MediaItem.Builder().setMediaId(shown.id).setMediaMetadata(metadata.build()).build())
            .setDurationUs(if (shown.durationMs > 0) shown.durationMs * 1000 else C.TIME_UNSET)
            .setIsSeekable(shown.durationMs > 0)
            .build()
        // Media3 moves the position on by itself while the player plays, at the pace it is told.
        val position = shown.position(SystemClock.elapsedRealtime())
        state
            // A player of one item has no next and no previous, and Media3 drops those commands before they
            // get here: the items around the track stand for the tracks the player itself will choose.
            .setPlaylist(listOf(Before, item, After))
            .setCurrentMediaItemIndex(Current)
            .setPlaybackState(Player.STATE_READY)
            .setPlayWhenReady(shown.playing, Player.PLAY_WHEN_READY_CHANGE_REASON_REMOTE)
            .setContentPositionMs(position)
            .setPlaybackParameters(PlaybackParameters(shown.rate.toFloat()))
            // However far into the track: previous is the track before, see handleSeek.
            .setMaxSeekToPreviousPositionMs(Long.MAX_VALUE)
            .setDeviceVolume(shown.volumeStep)
            .setIsDeviceMuted(shown.muted)
        if (jumped) {
            jumped = false
            state.setPositionDiscontinuity(Player.DISCONTINUITY_REASON_INTERNAL, position)
        }
        return state.build()
    }

    override fun handleSetPlayWhenReady(playWhenReady: Boolean): ListenableFuture<*> {
        val shown = shown ?: return Done
        val now = SystemClock.elapsedRealtime()
        when {
            // The player's play starts a playing track anew, and its pause resumes a paused one.
            playWhenReady == shown.playing -> Unit

            playWhenReady -> {
                // A stopped player starts the track it remembers, which only it knows.
                if (!shown.stopped) expect(shown.resumed(now))
                send { play() }
            }

            else -> {
                expect(shown.paused(now))
                send { pause() }
            }
        }
        return Done
    }

    override fun handleSeek(mediaItemIndex: Int, positionMs: Long, seekCommand: Int): ListenableFuture<*> {
        val shown = shown ?: return Done
        // Previous is the track before, as the player's own button and the web client's have it, and never
        // the start of this one, which Media3 would choose after the first seconds of a track.
        when {
            seekCommand in Previous || mediaItemIndex == Current - 1 -> send { previous() }

            seekCommand in Next || mediaItemIndex == Current + 1 -> send { next() }

            else -> {
                val target = if (positionMs == C.TIME_UNSET) 0 else positionMs
                expect(shown.sought(target, SystemClock.elapsedRealtime()))
                send { seek(target / 1000.0) }
            }
        }
        return Done
    }

    override fun handleSetDeviceVolume(deviceVolume: Int, flags: Int): ListenableFuture<*> {
        val shown = shown ?: return Done
        askVolumeStep(shown, deviceVolume)
        return Done
    }

    override fun handleIncreaseDeviceVolume(flags: Int): ListenableFuture<*> {
        val shown = shown ?: return Done
        // As the phone's own volume: a step up from muted is the volume as it was.
        if (shown.muted) askMute(shown, false) else askVolumeStep(shown, shown.volumeStep + 1)
        return Done
    }

    override fun handleDecreaseDeviceVolume(flags: Int): ListenableFuture<*> {
        val shown = shown ?: return Done
        if (!shown.muted) askVolumeStep(shown, shown.volumeStep - 1)
        return Done
    }

    override fun handleSetDeviceMuted(muted: Boolean, flags: Int): ListenableFuture<*> {
        val shown = shown ?: return Done
        if (muted != shown.muted) askMute(shown, muted)
        return Done
    }

    /** Sets the volume to [step] of [VolumeSteps], which unmutes the player. */
    private fun askVolumeStep(shown: NowPlaying, step: Int) {
        val within = step.coerceIn(0, VolumeSteps)
        if (!shown.muted && within == shown.volumeStep) return
        val volume = within.toDouble() / VolumeSteps
        val change = VolumeChange(volume, mute = if (shown.muted) false else null)
        askVolume(shown.copy(volume = volume, muted = false), change)
    }

    private fun askMute(shown: NowPlaying, muted: Boolean) {
        val expected = if (muted) {
            shown.copy(muted = true)
        } else {
            shown.copy(volume = heardVolume ?: 0.0, muted = false)
        }
        askVolume(expected, VolumeChange(volume = null, mute = muted))
    }

    private fun askVolume(expected: NowPlaying, change: VolumeChange) {
        if (connection == null) return
        expect(expected)
        volumeHeld?.cancel()
        volumeHeld = scope.launch {
            delay(VolumeHeldMs)
            volumeHeld = null
            show(told)
        }
        volumeAsked = volumeAsked?.let(change::after) ?: change
        if (volumeSending != null) return
        volumeSending = scope.launch {
            while (true) {
                val next = volumeAsked ?: break
                volumeAsked = null
                if (!tell { setVolume(next.volume, next.mute) }) break
            }
            volumeSending = null
        }
    }

    /** Shows what a command is to do, where the player is there to do it. Media3 reads the state after the command. */
    private fun expect(value: NowPlaying) {
        if (connection?.status?.value?.online == true) shown = value
    }

    private fun send(command: suspend PlayerApi.() -> Unit) {
        scope.launch { tell(command) }
    }

    /** Sends a command and waits for its answer; whether the player took it. */
    private suspend fun tell(command: suspend PlayerApi.() -> Unit): Boolean {
        val connection = connection ?: return false
        try {
            PlayerApi(connection.http).command()
            return true
        } catch (e: HttpStatusException) {
            if (e.code == HttpURLConnection.HTTP_UNAUTHORIZED) connection.accessRefused()
            undo(e)
        } catch (e: IOException) {
            connection.failed()
            undo(e)
        } catch (e: SecurityException) {
            // The local network is behind a permission the user has taken back.
            connection.failed()
            undo(e)
        }
        return false
    }

    /** A command did not reach the player, or was refused: what the player last told stands. */
    private fun undo(failure: Exception) {
        Log.w(Tag, "a command failed: $failure")
        volumeAsked = null
        volumeHeld?.cancel()
        volumeHeld = null
        show(told)
    }

    /** A change of the volume and the mute; what is null stays as it is. */
    private data class VolumeChange(val volume: Double?, val mute: Boolean?) {
        /** This change made after [earlier], which was not sent yet: the two as one. */
        fun after(earlier: VolumeChange) = VolumeChange(volume ?: earlier.volume, mute ?: earlier.mute)
    }

    private companion object {
        // Both commands of each kind: the system's media card asks for either, and a media key, which is
        // what the buttons of the notification send before Android 13, is taken for the first alone.
        val Next = setOf(Player.COMMAND_SEEK_TO_NEXT, Player.COMMAND_SEEK_TO_NEXT_MEDIA_ITEM)
        val Previous = setOf(Player.COMMAND_SEEK_TO_PREVIOUS, Player.COMMAND_SEEK_TO_PREVIOUS_MEDIA_ITEM)

        // Without the list of items, which would show the stand-ins for the neighbours as a queue.
        val Commands: Player.Commands = Player.Commands.Builder()
            .addAll(
                Player.COMMAND_GET_CURRENT_MEDIA_ITEM,
                Player.COMMAND_GET_METADATA,
                Player.COMMAND_PLAY_PAUSE,
                Player.COMMAND_SEEK_IN_CURRENT_MEDIA_ITEM,
                Player.COMMAND_GET_DEVICE_VOLUME,
                Player.COMMAND_SET_DEVICE_VOLUME_WITH_FLAGS,
                Player.COMMAND_ADJUST_DEVICE_VOLUME_WITH_FLAGS
            )
            .addAll(*(Next + Previous).toIntArray())
            .build()

        val Before: MediaItemData = MediaItemData.Builder("before:").build()
        val After: MediaItemData = MediaItemData.Builder("after:").build()
        const val Current = 1

        // The player plays elsewhere: the rocker sets its volume, not the phone's.
        val Device: DeviceInfo = DeviceInfo.Builder(DeviceInfo.PLAYBACK_TYPE_REMOTE).setMaxVolume(VolumeSteps).build()

        // As long as the web client holds its volume slider after a change.
        const val VolumeHeldMs = 2000L

        // A telling is late by the network and by the player's lull before an event, and no more.
        const val JumpMs = 1500L

        val Done: ListenableFuture<*> = Futures.immediateVoidFuture()
    }
}
