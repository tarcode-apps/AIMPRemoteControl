package com.tarasovlabs.aimpremotecontrol.transfers

import android.content.Context
import android.net.Uri
import android.util.Log
import androidx.core.content.edit
import kotlinx.serialization.Serializable
import kotlinx.serialization.SerializationException
import kotlinx.serialization.json.Json

private const val Tag = "DownloadStates"

private const val Name = "downloads"

/**
 * What a download has learnt since it began: the [version] of the player's file that its bytes are of, and how
 * many times it started over ([restarts]), the player's file being another.
 */
@Serializable
internal data class DownloadState(val version: FileVersion, val restarts: Int = 0) {
    fun encoded(): String = Json.encodeToString(serializer(), this)

    companion object {
        fun decoded(text: String?): DownloadState? = text?.let {
            try {
                Json.decodeFromString(serializer(), it)
            } catch (e: SerializationException) {
                Log.w(Tag, "a state of another version of the app: $e")
                null
            }
        }
    }
}

/**
 * The states of the downloads, each under the file it is written to. A job cannot keep its own: the system runs
 * it again with what it was scheduled with, so a download that started over would ask for the rest of the file it
 * began with, and start over each time it ran.
 *
 * Written where a download is between two writes to its file and cannot wait, hence the preferences and not a
 * `DataStore`. A state that is lost costs a download one more start from the beginning, and no more.
 */
internal class DownloadStates(context: Context) {
    private val kept = context.getSharedPreferences(Name, Context.MODE_PRIVATE)

    operator fun get(file: Uri): DownloadState? = DownloadState.decoded(kept.getString(file.toString(), null))

    /** Kept by the time this returns: the bytes written after it are of [state], and nothing else tells. */
    operator fun set(file: Uri, state: DownloadState) {
        val written = kept.edit().putString(file.toString(), state.encoded()).commit()
        if (!written) Log.w(Tag, "the state of $file is not kept")
    }

    fun remove(file: Uri) = kept.edit { remove(file.toString()) }

    /** Forgets every state but those of [files]: of the downloads that are over. */
    fun keepOnly(files: Set<Uri>) {
        val names = files.map { it.toString() }.toSet()
        kept.edit { kept.all.keys.filterNot { it in names }.forEach(::remove) }
    }
}
