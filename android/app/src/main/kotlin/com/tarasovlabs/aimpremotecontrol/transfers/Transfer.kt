package com.tarasovlabs.aimpremotecontrol.transfers

import android.os.PersistableBundle
import android.util.Log
import kotlinx.serialization.Serializable
import kotlinx.serialization.SerializationException
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive

private const val Tag = "Transfers"

// A download has a field of its own named `type`, the type of its file.
private val TransferJson = Json { classDiscriminator = "kind" }

/**
 * A file the app moves between the device and a player, as its job keeps it between its runs and its notification
 * for its buttons: a [Download] or an [Upload]. [id] is that of its job and its notification, and [name] what the
 * notification is titled with.
 */
@Serializable
internal sealed interface Transfer {
    val id: Int
    val playerId: String
    val name: String

    fun encoded(): String = TransferJson.encodeToString(Transfer.serializer(), this)

    fun extras() = PersistableBundle().apply { putString(Key, encoded()) }

    companion object {
        /** Where a transfer is kept: in a job's extras and an intent's. */
        const val Key = "transfer"

        fun of(extras: PersistableBundle): Transfer? = decoded(extras.getString(Key))

        fun decoded(text: String?): Transfer? = text?.let {
            try {
                TransferJson.decodeFromString(Transfer.serializer(), it)
            } catch (e: SerializationException) {
                Log.w(Tag, "a transfer of another version of the app: $e")
                null
            }
        }
    }
}

/** The player's refusal as it came: for the page, which tells it in the words of its own language. */
data class Refusal(val status: Int, val contentType: String?, val body: String)

/**
 * Why a transfer is given up, in the words of the notification, null where nothing more is known; [refusal] where
 * the player refused it.
 */
internal class TransferFailed(val reason: String?, val refusal: Refusal? = null) : Exception(reason)

/** The player is not there: the transfer waits for it, [done] bytes of [length] (-1 where unknown) moved. */
internal class TransferLost(val done: Long, val length: Long) : Exception()

/** The message of the API's error in [text] (`{"error":{"code":…,"message":…}}`); null where there is none. */
internal fun errorMessage(text: String): String? = try {
    Json.parseToJsonElement(text).jsonObject["error"]?.jsonObject?.get("message")?.jsonPrimitive?.content
} catch (_: SerializationException) {
    null
} catch (_: IllegalArgumentException) {
    null
}
