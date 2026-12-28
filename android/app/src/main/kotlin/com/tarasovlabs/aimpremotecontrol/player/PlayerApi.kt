package com.tarasovlabs.aimpremotecontrol.player

import com.tarasovlabs.aimpremotecontrol.network.HttpStatusException
import com.tarasovlabs.aimpremotecontrol.network.PlayerHttp
import com.tarasovlabs.aimpremotecontrol.network.read
import com.tarasovlabs.aimpremotecontrol.playerdata.asFavoriteRecord
import java.io.IOException
import java.net.HttpURLConnection
import kotlinx.serialization.SerializationException
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.add
import kotlinx.serialization.json.addJsonObject
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put
import kotlinx.serialization.json.putJsonArray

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

    /**
     * The record of the [track] among the favorites, as the web client makes one (`toRecord` of its `Favorites.ts`):
     * fields of its item's details, and the name of its playlist.
     *
     * @throws IOException also when the player answers with no such details, or with what the app would not keep: what
     * answered is not a player.
     */
    suspend fun favoriteRecord(track: Track): JsonObject {
        val selection = buildJsonObject {
            putJsonArray("playlists") {
                addJsonObject {
                    put("playlistId", track.playlistId)
                    put("revision", track.playlistRevision)
                    putJsonArray("indexes") { add(track.index) }
                }
            }
        }
        val details = json("POST", "/api/v1/items/details", selection.toString()) as? JsonObject
        val item = (details?.get("items") as? JsonArray)?.singleOrNull() as? JsonObject
        if ((item?.get("fileUri") as? JsonPrimitive)?.isString != true) throw IOException("not the details of an item")
        val playlists = json("GET", "/api/v1/playlists", body = null) as? JsonArray
            ?: throw IOException("not a list of playlists")
        val playlist = playlists.firstOrNull { (it as? JsonObject)?.get("id") == JsonPrimitive(track.playlistId) }
        val record = buildJsonObject {
            for (field in FavoriteFields) item[field]?.let { put(field, it) }
            put("playlistId", track.playlistId)
            put("playlistName", ((playlist as JsonObject?)?.get("name") as? JsonPrimitive)?.content.orEmpty())
        }
        return record.asFavoriteRecord() ?: throw IOException("not the details of an item")
    }

    private suspend fun json(method: String, path: String, body: String?): JsonElement =
        http.client.newCall(http.request(method, path, body)).read { response ->
            if (response.code != HttpURLConnection.HTTP_OK) throw HttpStatusException(response.code)
            try {
                Json.parseToJsonElement(response.body.string())
            } catch (e: SerializationException) {
                throw IOException("not JSON: ${e.message}")
            }
        }

    private suspend fun post(command: String) = send("POST", "$Root/$command", body = null)

    private suspend fun send(method: String, path: String, body: String?) {
        http.client.newCall(http.request(method, path, body)).read { response ->
            if (response.code != HttpURLConnection.HTTP_OK) throw HttpStatusException(response.code)
        }
    }

    private companion object {
        const val Root = "/api/v1/player"

        // Of an item's details, what a favorite keeps.
        val FavoriteFields = listOf(
            "fileUri", "displayText", "secondLine", "duration", "size", "isUrl", "artist", "album", "genre", "year",
            "folder"
        )
    }
}
