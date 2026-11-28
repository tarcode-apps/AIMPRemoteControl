package com.tarasovlabs.aimpremotecontrol.player

import com.tarasovlabs.aimpremotecontrol.network.HttpStatusException
import com.tarasovlabs.aimpremotecontrol.network.PlayerHttp
import com.tarasovlabs.aimpremotecontrol.network.read
import java.io.IOException
import java.net.HttpURLConnection
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put

/**
 * The app's commands to a player, and the reading of its state (`docs/web-api.md`); the only place they are
 * made. For any player, with or without a connection to it: a command is a request of its own.
 *
 * A command returns once the player has taken it; what it did comes with the player's events, not here. It
 * throws an [IOException] when the player does not answer, and an [HttpStatusException] when it answers with
 * an error.
 */
class PlayerApi(private val http: PlayerHttp) {
    /**
     * What the player is doing; [now] tells when its answer came, by the caller's clock.
     *
     * @throws IOException also when it answers with no state: what answered is not a player.
     */
    suspend fun state(now: () -> Long): PlayerState = http.get(Root) { response ->
        if (response.code != HttpURLConnection.HTTP_OK) throw HttpStatusException(response.code)
        readPlayerState(response.body.string(), now())
    }

    /**
     * As the player's own play button: resumes a paused track, starts the last one of a stopped player, and
     * starts a playing one anew.
     */
    suspend fun play() = post("play")

    /** As the player's own pause button, which is a toggle: it resumes a paused track. */
    suspend fun pause() = post("pause")

    suspend fun next() = post("next")

    suspend fun previous() = post("previous")

    /** Moves the playing or paused track to [seconds] from its start. */
    suspend fun seek(seconds: Double) = send("PATCH", Root, buildJsonObject { put("position", seconds) }.toString())

    /** Sets the [volume], 0..1, the [mute] or both; what is null stays as it is, and one of them is not null. */
    suspend fun setVolume(volume: Double?, mute: Boolean?) {
        require(volume != null || mute != null) { "the player refuses a change of nothing" }
        val body = buildJsonObject {
            volume?.let { put("volume", it) }
            mute?.let { put("mute", it) }
        }
        send("PATCH", Root, body.toString())
    }

    private suspend fun post(command: String) = send("POST", "$Root/$command", body = null)

    private suspend fun send(method: String, path: String, body: String?) {
        http.client.newCall(http.request(method, path, body)).read { response ->
            if (response.code != HttpURLConnection.HTTP_OK) throw HttpStatusException(response.code)
        }
    }

    private companion object {
        const val Root = "/api/v1/player"
    }
}
