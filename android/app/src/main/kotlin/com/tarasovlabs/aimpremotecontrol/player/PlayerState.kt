package com.tarasovlabs.aimpremotecontrol.player

import java.io.IOException
import kotlinx.serialization.Required
import kotlinx.serialization.SerialName
import kotlinx.serialization.Serializable
import kotlinx.serialization.Transient
import kotlinx.serialization.json.Json

/**
 * What the player is doing, as `GET /api/v1/player` and the `player` event tell it (`docs/web-api.md`); of
 * all they tell, what the app has a use for.
 */
@Serializable
data class PlayerState(
    val state: Playback,
    /** The track the player plays or is paused on; none while it is stopped. */
    val track: Track?,
    /** Where in the track the player was when it told this, in seconds. It tells no more while it merely plays on. */
    @Required val position: Double = 0.0,
    /** The length of the track in seconds; 0 where it has none, as a radio station. */
    @Required val duration: Double = 0.0,
    /** The seconds of the track that pass in one of the clock: the speed by the tempo, 1 as recorded. */
    val rate: Double = 1.0,
    /** 0..1; 0 while muted. The player brings it back as it is unmuted, and a volume set unmutes it. */
    @Required val volume: Double = 0.0,
    @Required val mute: Boolean = false,
    /** When the app heard this, by the clock of whoever read it: the position has moved on since. */
    @Transient val receivedAt: Long = 0
)

@Serializable
enum class Playback {
    @SerialName("playing")
    Playing,

    @SerialName("paused")
    Paused,

    @SerialName("stopped")
    Stopped
}

@Serializable
data class Track(
    /** Where the track is: the same for as long as the player is on it, a radio station through its songs too. */
    val fileUri: String,
    val title: String,
    val artist: String,
    val album: String,
    /** Names the track's cover by its bytes; empty without one. */
    val coverHash: String,
    /** The playlist the track is in: with [playlistRevision] and [index], what names the item to the player. */
    val playlistId: String = "",
    /** The revision of the playlist [index] is valid for: a change of the playlist tells another index. */
    val playlistRevision: Long = 0,
    val index: Int = -1
)

private val Format = Json { ignoreUnknownKeys = true }

/**
 * @param receivedAt when [text] came.
 * @throws IOException when [text] is no state of a player: what sent it is not one.
 */
internal fun readPlayerState(text: String, receivedAt: Long): PlayerState = try {
    val state = Format.decodeFromString<PlayerState>(text)
    // The session is told the pace, and takes none that stands or goes back.
    require(state.rate > 0) { "a rate of ${state.rate}" }
    state.copy(receivedAt = receivedAt)
} catch (e: IllegalArgumentException) {
    throw IOException("not a player's state: ${e.message}")
}
