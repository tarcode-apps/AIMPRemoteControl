package com.tarasovlabs.aimpremotecontrol.network

import java.io.IOException
import java.net.HttpURLConnection
import java.net.ProtocolException
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put

/**
 * The device's request to be let in, as the player took it. [name] and [address] are the device as the player sees
 * it, which is what the request is known by to who allows it; [host] is the name the request came through where
 * that is none of the computer's; [hasManagers] tells whether a connected device could allow the request, or the
 * player's computer alone. By [secret], which nobody else knows, the device learns its answer.
 */
@Serializable
data class AccessRequest(
    val secret: String,
    val name: String,
    val address: String,
    val host: String? = null,
    val hasManagers: Boolean = false
)

/** What became of a request. */
sealed interface AccessAnswer {
    /** Nobody has answered yet. */
    data class Pending(val hasManagers: Boolean) : AccessAnswer

    /** The device is let in: the player opened a session for it with this answer, and [token] is its token. */
    data class Allowed(val token: String) : AccessAnswer

    /** The device may ask again at once. */
    data object Declined : AccessAnswer

    /** The player knows of no such request: it waited its ten minutes, or newer ones pushed it out of the list. */
    data object Gone : AccessAnswer
}

/**
 * How a device asks a player to let it in (`docs/web-api.md`, Access). The player answers these requests to
 * anybody: [http] needs no token.
 *
 * Each throws an [IOException] when the player does not answer, an [HttpStatusException] when it answers with an
 * error, and a [ProtocolException] when what it answers is no answer of a player.
 */
class PlayerAccess(private val http: PlayerHttp) {
    /** Asks to be let in as a device of [name], of which the player keeps one line of at most 256 bytes. */
    suspend fun ask(name: String): AccessRequest {
        val body = buildJsonObject {
            put("name", name)
            put("kind", "app")
        }
        return post("$Root/requests", body.toString()) { text ->
            Format.decodeFromString<AccessRequest>(text)
        }
    }

    /** What became of the request of [secret]. An answer other than [AccessAnswer.Pending] is told once. */
    suspend fun answer(secret: String): AccessAnswer =
        http.client.newCall(http.request("POST", "$Root/requests/state", secretBody(secret))).read { response ->
            when (response.code) {
                HttpURLConnection.HTTP_OK -> readAnswer(response.body.string())
                HttpURLConnection.HTTP_NOT_FOUND -> AccessAnswer.Gone
                else -> throw HttpStatusException(response.code)
            }
        }

    /** Takes the request of [secret] back; one that is gone already is taken back as well. */
    suspend fun withdraw(secret: String) = post("$Root/requests/withdraw", secretBody(secret)) { }

    /**
     * Has the player end the session of the token [http] goes with, which lets in no more. One the player has no more
     * is ended already: it answers that token as it answers none.
     */
    suspend fun leave() = http.client.newCall(http.request("DELETE", "$Root/session")).read { response ->
        when (response.code) {
            HttpURLConnection.HTTP_OK, HttpURLConnection.HTTP_UNAUTHORIZED, HttpURLConnection.HTTP_NOT_FOUND -> Unit
            else -> throw HttpStatusException(response.code)
        }
    }

    private suspend fun <T> post(path: String, body: String, read: (String) -> T): T =
        http.client.newCall(http.request("POST", path, body)).read { response ->
            if (response.code != HttpURLConnection.HTTP_OK) throw HttpStatusException(response.code)
            parsed(response.body.string(), read)
        }

    private companion object {
        const val Root = "/api/v1/access"

        val Format = Json { ignoreUnknownKeys = true }

        @Serializable
        class State(val state: String, val hasManagers: Boolean = false, val token: String = "")

        fun secretBody(secret: String) = buildJsonObject { put("secret", secret) }.toString()

        fun <T> parsed(text: String, read: (String) -> T): T = try {
            read(text)
        } catch (e: IllegalArgumentException) {
            throw ProtocolException("not an answer of a player: ${e.message}")
        }

        fun readAnswer(text: String): AccessAnswer {
            val answer = parsed(text) { Format.decodeFromString<State>(it) }
            return when (answer.state) {
                "pending" -> AccessAnswer.Pending(answer.hasManagers)
                "allowed" -> {
                    // The token goes back to the player in a header, where another could not go.
                    if (!isToken(answer.token)) throw ProtocolException("not a token")
                    AccessAnswer.Allowed(answer.token)
                }

                "declined" -> AccessAnswer.Declined
                else -> throw ProtocolException("an unknown state of a request: ${answer.state}")
            }
        }
    }
}
