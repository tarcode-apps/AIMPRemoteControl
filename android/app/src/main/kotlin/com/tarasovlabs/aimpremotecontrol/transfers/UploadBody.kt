package com.tarasovlabs.aimpremotecontrol.transfers

import java.io.IOException
import java.io.InputStream
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.MultipartBody
import okhttp3.RequestBody
import okio.Buffer
import okio.BufferedSink
import okio.source

private const val BufferSize = 64L * 1024
private val OctetStream = "application/octet-stream".toMediaType()

/** A file of an upload: its name in the upload, its length, and what reads it, as often as asked. */
internal class UploadSource(val name: String, val length: Long, val open: () -> InputStream)

/** A file of an upload could not be read as it was told of: it is gone, or of another length now. */
internal class SourceFailed(val source: UploadSource, cause: Exception? = null) : IOException(cause)

/**
 * The upload of [sources] as the player takes it: one multipart body, a part named `file` for each. [progress] is
 * told how many bytes of the files are sent.
 *
 * The body is read as it is sent, never kept, and goes once: OkHttp sends it no more on its own, not even to a
 * player that asks for its login, for a body that broke off may have reached the player whole. A file that is not
 * as it was told of fails the body with [SourceFailed]: the player takes it for broken off, and keeps nothing of
 * the upload.
 */
internal fun uploadBody(sources: List<UploadSource>, progress: (sent: Long) -> Unit): MultipartBody {
    var sent = 0L
    val body = MultipartBody.Builder().setType(MultipartBody.FORM)
    for (source in sources) {
        body.addFormDataPart("file", source.name, object : RequestBody() {
            override fun contentType() = OctetStream

            override fun contentLength() = source.length

            override fun isOneShot() = true

            override fun writeTo(sink: BufferedSink) {
                read(source) { source.open().source() }.use { input ->
                    val buffer = Buffer()
                    var left = source.length
                    while (left > 0) {
                        val read = read(source) { input.read(buffer, minOf(BufferSize, left)) }
                        if (read < 0) throw SourceFailed(source)
                        sink.write(buffer, read)
                        left -= read
                        sent += read
                        progress(sent)
                    }
                    if (read(source) { input.read(buffer, 1) } >= 0) throw SourceFailed(source)
                }
            }
        })
    }
    return body.build()
}

/** What is done to read [source]: its failure is the device's, and not the network's. */
private inline fun <T> read(source: UploadSource, act: () -> T): T = try {
    act()
} catch (e: IOException) {
    throw SourceFailed(source, e)
} catch (e: RuntimeException) {
    // The access to the file is gone, or its provider refuses in a way of its own.
    throw SourceFailed(source, e)
}
