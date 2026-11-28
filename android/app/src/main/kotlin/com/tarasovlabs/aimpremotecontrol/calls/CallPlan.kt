package com.tarasovlabs.aimpremotecontrol.calls

import com.tarasovlabs.aimpremotecontrol.player.Playback
import com.tarasovlabs.aimpremotecontrol.player.PlayerState
import com.tarasovlabs.aimpremotecontrol.players.CallAction
import com.tarasovlabs.aimpremotecontrol.players.Player
import kotlin.math.abs
import kotlinx.serialization.Serializable

/** What the app does to a player for a call, and after it. */
sealed interface CallStep {
    data class SetVolume(val volume: Double) : CallStep

    data object Pause : CallStep

    data object Resume : CallStep
}

/** What the app did to a player for a call: what it is to undo once the call is over. */
@Serializable
data class CallChange(
    /** The volume the player had before the app lowered it, and the one the app set; or null for neither. */
    val volumeBefore: Double? = null,
    val volumeSet: Double? = null,
    /** The track the app paused; null where it paused none. */
    val pausedTrack: String? = null
)

/**
 * What calls changed, as the app keeps it on disk: the process may be gone before the call ends.
 *
 * @param boot the device's boot the changes were made in: they are forgotten after a restart, of which no end of
 * a call is told, and with which their notifications are gone.
 * @param changes by the id of the player.
 */
@Serializable
data class CallRecord(val boot: Int, val changes: Map<String, CallChange>)

/**
 * What a call that begins does to [player] in [state], and what to undo after it; null for nothing. Only a
 * playing player is in the way of a call, and a volume is only ever lowered.
 */
fun startOfCall(player: Player, state: PlayerState): Pair<CallStep, CallChange>? {
    if (state.state != Playback.Playing) return null
    return when (player.callAction) {
        CallAction.None -> null

        CallAction.LowerVolume -> {
            val volume = player.callVolume / 100.0
            if (state.mute || state.volume <= volume) return null
            CallStep.SetVolume(volume) to CallChange(volumeBefore = state.volume, volumeSet = volume)
        }

        CallAction.Pause -> CallStep.Pause to CallChange(pausedTrack = state.track?.fileUri)
    }
}

/** What undoes [change] after the call, with the player in [state]; null where the user changed it meanwhile. */
fun endOfCall(change: CallChange, state: PlayerState): CallStep? {
    val before = change.volumeBefore
    val set = change.volumeSet
    if (before != null && set != null) {
        return if (!state.mute && abs(state.volume - set) < VolumeTolerance) CallStep.SetVolume(before) else null
    }
    val paused = change.pausedTrack ?: return null
    return if (state.state == Playback.Paused && state.track?.fileUri == paused) CallStep.Resume else null
}

/**
 * What undoes [change] when the user asks for it, with the player in [state]: the volume as it was, whatever it
 * is now, or the paused track resumed; null where the player plays already.
 */
fun restoreOf(change: CallChange, state: PlayerState): CallStep? {
    change.volumeBefore?.let { return CallStep.SetVolume(it) }
    return if (state.state == Playback.Paused) CallStep.Resume else null
}

// The player keeps its volume as a float.
private const val VolumeTolerance = 0.005

/** What tells of a call. */
enum class CallSource {
    /** The phone's calls, with the app closed too. */
    Telephony,

    /** The sound of a call, a messenger's too, while the media session service runs. */
    Sound
}

enum class CallEdge { Started, Ended }

/**
 * The sources that tell of a call after [source] told [call], and what that makes of the call: it begins with
 * the first of them and ends with the last. An end told with none left is an end whatever was known before:
 * the process may be new, and what an earlier one changed is still to undo.
 *
 * The sound that begins while the telephony tells of a call is the sound of that call, and counts for nothing:
 * the telephony tells of the end at once, and the sound lingers after it for as long as the system plays its
 * tones. A messenger's call that began before goes on after the phone's.
 */
fun told(ongoing: Set<CallSource>, source: CallSource, call: Boolean): Pair<Set<CallSource>, CallEdge?> {
    val after = when {
        !call -> ongoing - source
        source == CallSource.Sound && CallSource.Telephony in ongoing -> ongoing
        else -> ongoing + source
    }
    val edge = when {
        call && ongoing.isEmpty() -> CallEdge.Started
        !call && after.isEmpty() -> CallEdge.Ended
        else -> null
    }
    return after to edge
}
