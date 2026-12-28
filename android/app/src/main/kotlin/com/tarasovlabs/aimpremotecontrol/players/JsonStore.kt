package com.tarasovlabs.aimpremotecontrol.players

import android.util.Log
import androidx.datastore.core.CorruptionException
import androidx.datastore.core.DataStore
import androidx.datastore.core.DataStoreFactory
import androidx.datastore.core.Serializer
import androidx.datastore.core.handlers.ReplaceFileCorruptionHandler
import java.io.File
import java.io.InputStream
import java.io.OutputStream
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.serialization.KSerializer
import kotlinx.serialization.SerializationException
import kotlinx.serialization.json.Json

/**
 * A file of the app as JSON, which opens whatever is in it: a backup, another version of the app or a broken write
 * may have left there what the app cannot read. A file that is not what [serializer] reads is replaced by [empty],
 * and of one that is, [withoutUnreadable] leaves out what the app would make nothing of. Either is told to [log].
 */
internal fun <T> jsonStore(
    empty: T,
    serializer: KSerializer<T>,
    scope: CoroutineScope = CoroutineScope(Dispatchers.IO + SupervisorJob()),
    withoutUnreadable: (T) -> T = { it },
    log: (String, Throwable?) -> Unit = { message, e -> Log.w(Tag, message, e) },
    file: () -> File
): DataStore<T> = DataStoreFactory.create(
    JsonSerializer(empty, serializer) { read ->
        withoutUnreadable(read).also { if (it != read) log("${file().name}: what cannot be read is left out", null) }
    },
    ReplaceFileCorruptionHandler { e ->
        log("${file().name} cannot be read, and is forgotten", e)
        empty
    },
    scope = scope,
    produceFile = file
)

/** A file of DataStore as JSON; [readable] makes of what was read what the app takes. */
internal class JsonSerializer<T>(
    override val defaultValue: T,
    private val serializer: KSerializer<T>,
    private val readable: (T) -> T = { it }
) : Serializer<T> {
    override suspend fun readFrom(input: InputStream): T =
        try {
            readable(Format.decodeFromString(serializer, input.readBytes().decodeToString()))
        } catch (e: SerializationException) {
            throw CorruptionException("The file cannot be read", e)
        }

    override suspend fun writeTo(t: T, output: OutputStream) {
        output.write(Format.encodeToString(serializer, t).encodeToByteArray())
    }
}

// A newer version of the app may have written what this one does not know: a key is skipped, and a value takes
// the field's own where it has one.
private val Format = Json {
    ignoreUnknownKeys = true
    coerceInputValues = true
}

private const val Tag = "JsonStore"
