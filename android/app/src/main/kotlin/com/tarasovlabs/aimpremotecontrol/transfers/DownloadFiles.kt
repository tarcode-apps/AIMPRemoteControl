package com.tarasovlabs.aimpremotecontrol.transfers

import android.content.ContentResolver
import android.content.ContentUris
import android.content.ContentValues
import android.content.Context
import android.media.MediaScannerConnection
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.os.Environment
import android.os.ParcelFileDescriptor
import android.provider.MediaStore
import android.util.Log
import androidx.annotation.RequiresApi
import java.io.File
import java.io.IOException
import kotlin.coroutines.resume
import kotlinx.coroutines.suspendCancellableCoroutine
import kotlinx.coroutines.withTimeoutOrNull

private const val Tag = "DownloadFiles"

// A file being written before Android 10, hidden in the downloads folder by its dot until it is whole.
private const val PartPrefix = ".aimp-download-"

// A file made this little time ago may have no job yet: it is no leftover.
private const val YoungMs = 60_000L

private const val ScanTimeoutMs = 10_000L

/** A file the user can have: the name it was given, and the URI that opens it, where there is one. */
internal data class Published(val name: String, val opened: Uri?)

/**
 * The files of the downloads, in the device's downloads where the user finds them. From Android 10 on they are
 * the system's own (`MediaStore.Downloads`), hidden from other apps until they are whole, and need no
 * permission; before that a file of the downloads folder, which needs the permission to write to it, written
 * under a hidden name and given its own once it is whole.
 *
 * A file is named by a URI the job keeps between its runs: the system's, or one of the file. Whatever the URI of
 * a download says, nothing is touched but a file of those two kinds.
 */
internal class DownloadFiles(private val context: Context) {
    private val resolver = context.contentResolver

    @Suppress("DEPRECATION")
    private val folder get() = Environment.getExternalStoragePublicDirectory(Environment.DIRECTORY_DOWNLOADS)

    /**
     * A new empty file for one named [name].
     *
     * @throws IOException where the file cannot be made.
     */
    fun create(name: String): Uri =
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) createPending(name) else createPart()

    @RequiresApi(Build.VERSION_CODES.Q)
    private fun createPending(name: String): Uri {
        // No type of the player's: the system takes it from the name, and numbers a name that is taken before its
        // extension only where the two agree ("Track (1).wav", not "Track.wav (1)").
        val values = ContentValues().apply {
            put(MediaStore.Downloads.DISPLAY_NAME, name)
            put(MediaStore.Downloads.IS_PENDING, 1)
        }
        return stored { resolver.insert(collection(), values) }
            ?: throw IOException("the downloads take no file named $name")
    }

    private fun createPart(): Uri {
        val folder = folder
        if (!folder.isDirectory && !folder.mkdirs()) throw IOException("no downloads folder: $folder")
        val file = File(folder, PartPrefix + System.nanoTime())
        if (!file.createNewFile()) throw IOException("no file $file")
        return Uri.fromFile(file)
    }

    @RequiresApi(Build.VERSION_CODES.Q)
    private fun collection() = MediaStore.Downloads.getContentUri(MediaStore.VOLUME_EXTERNAL_PRIMARY)

    /**
     * The part file [file] names; null where it names a file of the system's.
     *
     * @throws IOException where it names neither.
     */
    private fun part(file: Uri): File? {
        if (file.scheme == ContentResolver.SCHEME_CONTENT && file.authority == MediaStore.AUTHORITY) return null
        val part = file.takeIf { it.scheme == ContentResolver.SCHEME_FILE }?.path?.let(::File)
        if (part == null || part.parentFile != folder || !part.name.startsWith(PartPrefix)) {
            throw IOException("not a file of a download: $file")
        }
        return part
    }

    /**
     * What the system's files answer. They refuse with exceptions of many kinds, none of them an [IOException]: a
     * full disk, a volume taken out, a name they cannot number.
     */
    private inline fun <T> stored(ask: () -> T): T = try {
        ask()
    } catch (e: RuntimeException) {
        throw IOException(e)
    }

    /**
     * The file to be written on, from its end.
     *
     * @throws IOException where it is gone: the user may have deleted it meanwhile.
     */
    fun open(file: Uri): ParcelFileDescriptor {
        val part = part(file)
        return if (part != null) {
            ParcelFileDescriptor.open(part, ParcelFileDescriptor.MODE_READ_WRITE)
        } else {
            stored { resolver.openFileDescriptor(file, "rw") } ?: throw IOException("no file at $file")
        }
    }

    /**
     * Shows the whole [file] to the user and to other apps as [name], numbered where it is taken.
     *
     * @throws IOException where the file cannot be given its name.
     */
    suspend fun publish(file: Uri, name: String, type: String?): Published {
        val part = part(file)
        if (part == null) {
            val values = ContentValues().apply { put(MediaStore.Downloads.IS_PENDING, 0) }
            if (stored { resolver.update(file, values, null, null) } == 0) throw IOException("no file at $file")
            // The system numbers a name that is taken as it shows the file.
            return Published(published(file) ?: name, file)
        }
        val whole = synchronized(this) {
            // One at a time: the renaming asks nothing, and would replace the file another download just named so.
            free(name).also { if (!part.renameTo(it)) throw IOException("$part is not renamed to $it") }
        }
        // Before Android 10 the system learns of a file when it is told; it answers with its URI, and is not
        // waited for longer than this: the file is saved without it.
        val opened = withTimeoutOrNull(ScanTimeoutMs) {
            suspendCancellableCoroutine { done ->
                MediaScannerConnection.scanFile(context, arrayOf(whole.path), arrayOf(type)) { _, uri ->
                    done.resume(uri)
                }
            }
        }
        return Published(whole.name, opened)
    }

    private fun published(file: Uri): String? = stored {
        resolver.query(file, arrayOf(MediaStore.Downloads.DISPLAY_NAME), null, null, null)?.use {
            if (it.moveToFirst()) it.getString(0) else null
        }
    }

    /** A file of the downloads folder named [name], or with a number where that is taken. */
    private fun free(name: String): File {
        val stem = name.substringBeforeLast('.')
        val extension = name.substring(stem.length)
        for (number in 0..999) {
            val file = File(folder, if (number == 0) name else "$stem ($number)$extension")
            if (!file.exists()) return file
        }
        throw IOException("every name like $name is taken in $folder")
    }

    /** Deletes what there is of the file; one that is not deleted is left to [discardLeftovers]. */
    fun discard(file: Uri) {
        try {
            val part = part(file)
            if (part != null) part.delete() else stored { resolver.delete(file, null, null) }
        } catch (e: IOException) {
            Log.w(Tag, "$file is left: $e")
        }
    }

    /**
     * Deletes the files this app began and left, but those of [kept]: their downloads were given up with no word,
     * as a restart of the device ends them.
     */
    fun discardLeftovers(kept: Set<Uri>) {
        val young = System.currentTimeMillis() - YoungMs
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
            val pending = Bundle().apply { putInt(MediaStore.QUERY_ARG_MATCH_PENDING, MediaStore.MATCH_ONLY) }
            val columns = arrayOf(MediaStore.Downloads._ID, MediaStore.Downloads.DATE_ADDED)
            val keptIds = kept.map { it.lastPathSegment }
            try {
                // Only this app's own: those of other apps are not shown to it while they are being written.
                stored { resolver.query(collection(), columns, pending, null) }?.use {
                    while (it.moveToNext()) {
                        val id = it.getLong(0)
                        if (it.getLong(1) * 1000 < young && id.toString() !in keptIds) {
                            discard(ContentUris.withAppendedId(collection(), id))
                        }
                    }
                }
            } catch (e: IOException) {
                Log.w(Tag, "the leftovers are not looked for: $e")
            }
        } else if (Build.VERSION.SDK_INT < Build.VERSION_CODES.Q) {
            // Without the permission there is nothing to see, and nothing of the app's either.
            val parts = folder.listFiles { file -> file.name.startsWith(PartPrefix) } ?: return
            for (part in parts) {
                if (part.lastModified() < young && kept.none { it.path == part.path }) part.delete()
            }
        }
        // Android 10 has no way to ask for the pending files alone; the system deletes them after a week.
    }
}
