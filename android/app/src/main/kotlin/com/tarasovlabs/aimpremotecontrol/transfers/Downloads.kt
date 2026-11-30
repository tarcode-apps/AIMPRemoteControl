package com.tarasovlabs.aimpremotecontrol.transfers

import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.net.Uri
import android.os.ParcelFileDescriptor
import android.system.ErrnoException
import android.system.Os
import android.util.Log
import androidx.core.net.toUri
import com.tarasovlabs.aimpremotecontrol.R
import com.tarasovlabs.aimpremotecontrol.bridge.Saved
import com.tarasovlabs.aimpremotecontrol.bridge.Saving
import com.tarasovlabs.aimpremotecontrol.network.read
import java.io.IOException
import java.nio.ByteBuffer
import java.nio.channels.ClosedChannelException
import java.nio.channels.FileChannel
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.delay
import kotlinx.coroutines.withContext
import kotlinx.serialization.SerialName
import kotlinx.serialization.Serializable
import okhttp3.Response

private const val Tag = "Downloads"

// How many downloads may wait or run at once: a page may ask for more than the user does.
private const val MaxDownloads = 16

// How many times a download starts over, its player's file being another, before it is given up: a file that is
// being written to is another each time it is asked for.
private const val MaxRestarts = 3

private const val BufferSize = 64 * 1024

/**
 * A download: [length] is -1 where the player did not tell it, [fileUri] names the file it is written to, and
 * [tag] is the strong entity tag of the player's file, which names its version as the download began.
 */
@Serializable
@SerialName("download")
internal data class Download(
    override val id: Int,
    override val playerId: String,
    val path: String,
    override val name: String,
    val type: String?,
    val length: Long,
    val fileUri: String,
    val tag: String? = null
) : Transfer {
    val file: Uri get() = fileUri.toUri()
}

/** The player's file is another than the one there are bytes of. */
private class DownloadChanged : Exception()

/**
 * The files the user saves from the players, as [Transfers] runs them. A download whose player is not there keeps
 * what it has, and goes on from there; a day without a byte gives it up. What a download learns of the player's file
 * as it runs is kept apart ([DownloadStates]): a job is run again with what it began with.
 */
class Downloads internal constructor(private val context: Context, private val transfers: Transfers) {
    private val files = DownloadFiles(context)
    private val states = DownloadStates(context)

    /** Begins to save the file [saving] tells of, from the player of [playerId]. */
    suspend fun start(playerId: String, saving: Saving): Saved = withContext(Dispatchers.IO) {
        if (transfers.jobs().count { it is Download } >= MaxDownloads) {
            Log.w(Tag, "too many downloads at once")
            return@withContext Saved.Failed
        }
        val file = try {
            files.create(saving.name)
        } catch (e: IOException) {
            Log.w(Tag, "no file for ${saving.name}: $e")
            return@withContext Saved.Failed
        }
        // A new file is of no version yet, whatever was kept under its name.
        states.remove(file)
        val download = Download(
            transfers.newId(),
            playerId,
            saving.path,
            saving.name,
            saving.contentType,
            saving.length,
            file.toString(),
            saving.tag
        )
        if (transfers.schedule(download)) {
            Saved.Started
        } else {
            files.discard(file)
            Saved.Failed
        }
    }

    /** Takes away the file of [download], which the user cancelled. */
    internal fun dropped(download: Download) {
        files.discard(download.file)
        states.remove(download.file)
    }

    /** Deletes the files of the downloads that are over without a word: but those of [jobs] and of a notification. */
    internal fun discardLeftovers(jobs: List<Download>) {
        val shown = transfers.notifications.activeNotifications.mapNotNull {
            it.notification.extras.getString(FileExtra)?.toUri()
        }
        val kept = jobs.map { it.file }.toSet() + shown
        files.discardLeftovers(kept)
        states.keepOnly(kept)
    }

    /** Saves the file of [download]; true where it waits for its player. */
    internal suspend fun save(download: Download): Boolean {
        val progress = transfers.progressTeller(download)
        val failure = try {
            fetch(download, progress)
            null
        } catch (e: TransferFailed) {
            e
        } catch (e: TransferLost) {
            Log.i(Tag, "${download.name} waits for the player with ${e.done} bytes")
            transfers.tell(download) { transfers.waiting(download, e) }
            return true
        }
        // The file is given its name as that is told, and not before: a job stopped in between runs again, and
        // is to find the file.
        transfers.tell(download) {
            val published = if (failure == null) {
                try {
                    files.publish(download.file, download.name, download.type)
                } catch (e: IOException) {
                    Log.w(Tag, "${download.name} is not shown: $e")
                    null
                }
            } else {
                null
            }
            if (published != null) {
                Log.i(Tag, "saved ${published.name}")
                transfers.finished(download, published.name, published.opened?.let { opening(download, it) })
            } else {
                Log.w(Tag, "not saved ${download.name}: ${failure?.reason}")
                files.discard(download.file)
                transfers.failed(download, failure?.reason)
            }
        }
        states.remove(download.file)
        return false
    }

    /**
     * Writes the player's file of [download] from where the file there is ends; [progress] is told how much there
     * is of how much, -1 where unknown.
     *
     * @throws TransferFailed where the file cannot be had.
     * @throws TransferLost where the player does not answer, and it is to be asked again later.
     */
    private suspend fun fetch(download: Download, progress: (written: Long, length: Long) -> Unit) {
        val (http, client) = transfers.player(download)
        val tries = Tries()
        // Of the bytes there are: as an earlier run left it, or as the download began.
        var state = states[download.file] ?: DownloadState(FileVersion(download.length, download.tag))
        var fromStart = false
        while (true) {
            val file = try {
                files.open(download.file)
            } catch (e: IOException) {
                Log.w(Tag, "${download.name} is gone: $e")
                throw TransferFailed(context.getString(R.string.download_file_gone))
            }
            var whole = false
            try {
                ParcelFileDescriptor.AutoCloseOutputStream(file).channel.use { channel ->
                    if (fromStart) {
                        state = startOver(download, channel, state, FileVersion.Unknown)
                        fromStart = false
                    }
                    val have = toFile(download) { channel.size() }
                    val version = state.version
                    val request = http.request("GET", download.path).newBuilder()
                        .apply {
                            if (have > 0) {
                                header("Range", "bytes=$have-")
                                // The rest of this version alone; of another one, the whole file.
                                version.tag?.let { header("If-Range", it) }
                            }
                        }
                        .build()
                    client.newCall(request).read { response ->
                        val answer = resumption(
                            response.code,
                            response.header("Content-Range"),
                            response.body.contentLength(),
                            strongTag(response.header("ETag")),
                            have,
                            version
                        )
                        if (answer != Resumption.Refused) transfers.answered(download)
                        when (answer) {
                            Resumption.Whole -> whole = true
                            // Asked for all of it, the player cannot have changed it in between.
                            Resumption.Changed -> throw if (have > 0) DownloadChanged() else transfers.failure(response)
                            Resumption.Refused -> throw transfers.failure(response)
                            is Resumption.From -> {
                                if (have > 0 && answer.start == 0L) {
                                    Log.i(Tag, "${download.name} is sent whole: it starts over")
                                    state = startOver(download, channel, state, answer.version)
                                } else if (answer.version != version) {
                                    state = state.copy(version = answer.version).also { states[download.file] = it }
                                }
                                val written = take(response, channel, answer, download) { written ->
                                    // A connection that brings more is tried again as a new one.
                                    tries.brought()
                                    progress(written, answer.version.length)
                                }
                                // The tag is of the file as the answer began: one written to while it was sent came
                                // as a mix of two. So the player is asked for the rest once more, under the tag: of
                                // the same file there is none, and another comes whole. An answer that brought
                                // nothing is not asked after, and neither is a player that names no versions.
                                whole = answer.version.tag == null || written == answer.start
                            }
                        }
                    }
                }
                if (whole) return
            } catch (_: DownloadChanged) {
                // What there is is of a file the player has no more.
                Log.i(Tag, "${download.name} changed on the player: it starts over")
                fromStart = true
            } catch (e: IOException) {
                Log.i(Tag, "${download.name} broke off: $e")
                delay(tries.pause() ?: throw lost(download, state.version.length))
            } catch (e: SecurityException) {
                // The local network is behind a permission the user has taken back.
                Log.i(Tag, "${download.name} is cut off: $e")
                throw transfers.cutOff()
            }
        }
    }

    /**
     * Begins the file of [download] anew, as one of [version] of the player's, and gives what is known of it then.
     * The file is emptied before that is kept: what is kept never names a version the bytes there are are not of.
     *
     * @throws TransferFailed where it started over too often: the player's file keeps changing.
     */
    private fun startOver(
        download: Download,
        channel: FileChannel,
        state: DownloadState,
        version: FileVersion
    ): DownloadState {
        if (state.restarts >= MaxRestarts) throw TransferFailed(context.getString(R.string.download_changing))
        toFile(download) { channel.truncate(0) }
        return DownloadState(version, state.restarts + 1).also { states[download.file] = it }
    }

    /** The player is not there for [download], of a file of [length]: it waits, unless it has waited too long. */
    private fun lost(download: Download, length: Long): Exception {
        val (written, idle) = written(download)
            ?: return TransferFailed(context.getString(R.string.download_file_gone))
        return transfers.lost(written, length, idle)
    }

    /**
     * How many bytes of [download] there are, and how long ago the last was written, in milliseconds: the file
     * knows it, and the download outlives the process. Null where the file is gone.
     */
    internal fun written(download: Download): Pair<Long, Long>? = try {
        files.open(download.file).use { file ->
            val modified = Os.fstat(file.fileDescriptor).st_mtime * 1000
            file.statSize to System.currentTimeMillis() - modified
        }
    } catch (_: IOException) {
        null
    } catch (_: ErrnoException) {
        null
    }

    /** Writes the body of [response] to [channel], the file [from] where the answer says; how much there is then. */
    private fun take(
        response: Response,
        channel: FileChannel,
        from: Resumption.From,
        download: Download,
        progress: (Long) -> Unit
    ): Long {
        toFile(download) { channel.truncate(from.start).position(from.start) }
        val source = response.body.source()
        val buffer = ByteBuffer.allocate(BufferSize)
        var written = from.start
        while (true) {
            buffer.clear()
            val read = source.read(buffer)
            if (read < 0) break
            buffer.flip()
            toFile(download) { while (buffer.hasRemaining()) channel.write(buffer) }
            written += read
            progress(written)
        }
        val length = from.version.length
        if (length >= 0 && written != length) throw IOException("$written bytes of $length")
        return written
    }

    /**
     * What is done to the file of [download] as it is written. A failure of it is the device's and not the
     * player's, so no later try helps: a full disk above all.
     */
    private inline fun <T> toFile(download: Download, act: () -> T): T = try {
        act()
    } catch (e: ClosedChannelException) {
        // The job was stopped, and has closed the file.
        throw e
    } catch (e: IOException) {
        Log.w(Tag, "${download.name} is not written: $e")
        throw TransferFailed(context.getString(R.string.download_not_written))
    }

    private fun opening(download: Download, file: Uri): PendingIntent {
        val intent = Intent(Intent.ACTION_VIEW)
            .setDataAndType(file, download.type)
            .addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION or Intent.FLAG_ACTIVITY_NEW_TASK)
        return PendingIntent.getActivity(context, download.id, intent, PendingIntent.FLAG_IMMUTABLE)
    }
}
