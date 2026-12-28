package com.tarasovlabs.aimpremotecontrol.player

import java.io.IOException
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.Json

/**
 * A device that waits to be let in by the player, as the `accessRequests` event tells it (`docs/web-api.md`):
 * [id] names its row, [name] and [address] are what who allows it knows it by, and [host] is the name the request
 * came through where that is none of the computer's.
 */
@Serializable
data class WaitingRequest(val id: String, val name: String, val address: String, val host: String? = null)

@Serializable
private class WaitingRequests(val requests: List<WaitingRequest>)

private val Format = Json { ignoreUnknownKeys = true }

/** @throws IOException when [text] is no list of requests: what sent it is not a player. */
internal fun readWaitingRequests(text: String): List<WaitingRequest> = try {
    Format.decodeFromString<WaitingRequests>(text).requests
} catch (e: IllegalArgumentException) {
    throw IOException("not the requests for access: ${e.message}")
}
