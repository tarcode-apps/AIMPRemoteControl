package com.tarasovlabs.aimpremotecontrol.transfers

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.job.JobInfo
import android.app.job.JobScheduler
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.os.ParcelFileDescriptor
import android.os.PersistableBundle
import android.os.SystemClock
import android.system.ErrnoException
import android.system.Os
import android.util.Log
import androidx.core.app.NotificationCompat
import androidx.core.net.toUri
import com.tarasovlabs.aimpremotecontrol.R
import com.tarasovlabs.aimpremotecontrol.bridge.Saved
import com.tarasovlabs.aimpremotecontrol.bridge.Saving
import com.tarasovlabs.aimpremotecontrol.network.PlayerHttp
import com.tarasovlabs.aimpremotecontrol.network.read
import com.tarasovlabs.aimpremotecontrol.players.PlayersStore
import java.io.IOException
import java.nio.ByteBuffer
import java.nio.channels.ClosedChannelException
import java.nio.channels.FileChannel
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.TimeUnit
import kotlin.random.Random
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.currentCoroutineContext
import kotlinx.coroutines.delay
import kotlinx.coroutines.ensureActive
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.launch
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import kotlinx.coroutines.withContext
import kotlinx.serialization.Serializable
import kotlinx.serialization.SerializationException
import kotlinx.serialization.serializer
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import okhttp3.Response

private const val Tag = "Downloads"

private const val ChannelId = "downloads"

// Where the notification of a download keeps its file, for what is left of it after a restart of the process.
private const val FileExtra = "download.file"

// The jobs and their notifications have the same numbers, from far above those of the app's other ones.
private const val FirstId = 1_000_000

// How many downloads may wait or run at once: a page may ask for more than the user does.
private const val MaxDownloads = 16

// A player may take its time to open a file of a sleeping disk.
private const val ReadTimeout = 30_000L

// The pauses before the tries of one run again, after the connection broke with nothing more written: a minute in
// all, through a restart of the player or a moment without Wi-Fi. After them the job waits for the system, which
// runs it again when it sees fit: from Android 14 on it holds a job that needs the network for up to half an hour.
private val RetryMs = listOf(2_000L, 4_000L, 8_000L, 15_000L, 30_000L)

// How long a download waits for its player: as long as its file was last written to that long ago, it is kept.
private const val MaxWaitMs = 24 * 60 * 60 * 1000L

// How often the notifications tell of the progress, all of them together.
private const val ProgressMs = 500L

// The system drops the updates of an app's notifications that come faster than five a second, whatever they tell
// (NotificationManagerService: "Shedding"). One that comes this long after the app's last is taken, whatever came
// before it.
private const val TellPauseMs = 1000L

// How many times a download starts over, its player's file being another, before it is given up: a file that is
// being written to is another each time it is asked for.
private const val MaxRestarts = 3

private const val BufferSize = 64 * 1024
private const val MaxErrorLength = 16L * 1024

/**
 * A download, as its job keeps it between its runs and its notification for its buttons; [length] is -1 where the
 * player did not tell it, [fileUri] names the file it is written to, and [tag] is the strong entity tag of the
 * player's file, which names its version as the download began.
 */
@Serializable
internal data class Download(
    val id: Int,
    val playerId: String,
    val path: String,
    val name: String,
    val type: String?,
    val length: Long,
    val fileUri: String,
    val tag: String? = null
) {
    val file: Uri get() = fileUri.toUri()

    fun encoded(): String = Json.encodeToString(serializer(), this)

    fun extras() = PersistableBundle().apply { putString(Key, encoded()) }

    companion object {
        /** Where a download is kept: in a job's extras and an intent's. */
        const val Key = "download"

        fun of(extras: PersistableBundle): Download? = decoded(extras.getString(Key))

        fun decoded(text: String?): Download? = text?.let {
            try {
                Json.decodeFromString(serializer(), it)
            } catch (e: SerializationException) {
                Log.w(Tag, "a download of another version of the app: $e")
                null
            }
        }
    }
}

/** Why a download is given up, in the words of the notification; null where nothing more is known. */
internal class DownloadFailed(val reason: String?) : Exception(reason)

/** The player is not there: the download waits for it with the [written] bytes it has. */
internal class DownloadLost(val written: Long, val length: Long) : Exception()

/** The player's file is another than the one there are bytes of. */
private class DownloadChanged : Exception()

/**
 * The files the user saves from the players: each is a job of the system's, which runs it with the app closed
 * too, and starts it again where it stopped when the system stopped it. From Android 14 on it is a transfer the
 * user started, which the system lets run as long as it takes and shows among the running apps; before that an
 * ordinary job, which the system stops after ten minutes and starts again soon. Each shows its progress in a
 * notification, with the button that cancels it.
 *
 * A download whose player is not there keeps what it has and waits: the system runs its job again later, from
 * Android 14 on once there is a network, the app runs it as soon as it finds the player ([resumeWaiting]), and its
 * notification has the button that runs it at once. A day without a byte gives it up.
 *
 * A download lives as long as its job or its notification does: a notification put away cancels it, and a restart
 * of the device, which ends both, ends it ([discardLeftovers]). A job the system dropped, as it does where the app
 * does not answer in time as the job starts, goes on from the button of its notification alone. What a download
 * learns of the player's file as it runs is kept apart ([DownloadStates]): a job is run again with what it began with.
 *
 * @param onAnswered a player has sent a download its file: the player is there, which the app's connection to it
 * may not know yet, between its own tries.
 */
class Downloads(
    private val context: Context,
    private val players: PlayersStore,
    private val onAnswered: (playerId: String) -> Unit
) {
    private val scheduler = context.getSystemService(JobScheduler::class.java)
    private val notifications = context.getSystemService(NotificationManager::class.java)
    private val files = DownloadFiles(context)
    private val states = DownloadStates(context)

    // Of the jobs this process runs, changed on the main thread alone, and of those the user cancelled.
    private val running = ConcurrentHashMap.newKeySet<Int>()
    private val cancelled = ConcurrentHashMap.newKeySet<Int>()

    // The notifications are sent one at a time; when the last was.
    private val telling = Mutex()

    @Volatile
    private var toldAt = 0L

    private val io = CoroutineScope(SupervisorJob() + Dispatchers.IO)

    init {
        val channel = NotificationChannel(
            ChannelId,
            context.getString(R.string.downloads_channel),
            NotificationManager.IMPORTANCE_LOW
        )
        channel.description = context.getString(R.string.downloads_channel_description)
        notifications.createNotificationChannel(channel)
    }

    /** Begins to save the file [saving] tells of, from the player of [playerId]. */
    suspend fun start(playerId: String, saving: Saving): Saved = withContext(Dispatchers.IO) {
        if (jobs().size >= MaxDownloads) {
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
            newId(),
            playerId,
            saving.path,
            saving.name,
            saving.contentType,
            saving.length,
            file.toString(),
            saving.tag
        )
        if (schedule(download)) {
            Saved.Started
        } else {
            files.discard(file)
            Saved.Failed
        }
    }

    private fun newId(): Int {
        while (true) {
            val id = Random.nextInt(FirstId, Int.MAX_VALUE)
            if (scheduler.getPendingJob(id) == null) return id
        }
    }

    /** The downloads that have a job, running or waiting. */
    private fun jobs(): List<Download> = scheduler.allPendingJobs
        .filter { it.service.className == DownloadJob::class.java.name }
        .mapNotNull { Download.of(it.extras) }

    private fun schedule(download: Download): Boolean {
        val job = ComponentName(context, DownloadJob::class.java)
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.UPSIDE_DOWN_CAKE) {
            val transfer = JobInfo.Builder(download.id, job)
                .setExtras(download.extras())
                .setUserInitiated(true)
                .setRequiredNetworkType(JobInfo.NETWORK_TYPE_ANY)
                .apply { if (download.length > 0) setEstimatedNetworkBytes(download.length, 0) }
                .build()
            // Refused where the app is out of sight: the user left as the player was asked, or continues the download
            // from its notification.
            try {
                if (scheduler.schedule(transfer) == JobScheduler.RESULT_SUCCESS) return true
            } catch (e: IllegalArgumentException) {
                Log.w(Tag, "no transfer of the user's: $e")
            }
        }
        val ordinary = JobInfo.Builder(download.id, job)
            .setExtras(download.extras())
            // At once: a job needs a condition, and the player has just answered.
            .setOverrideDeadline(0)
            .build()
        return scheduler.schedule(ordinary) == JobScheduler.RESULT_SUCCESS
    }

    /** The user cancels [download], running or waiting, from its notification or by putting that away. */
    internal fun cancel(download: Download) {
        val id = download.id
        // A job that runs is stopped by this, and drops what it has as it is ([stopped]).
        cancelled += id
        val runs = id in running
        scheduler.cancel(id)
        if (runs) return
        cancelled -= id
        drop(download)
    }

    /** Takes away what is left of [download], which is over by the user's will: its notification and its file. */
    private fun drop(download: Download) {
        io.launch {
            // After the notification that is being sent, so that none of the download's comes once it is gone.
            telling.withLock { notifications.cancel(download.id) }
            files.discard(download.file)
            states.remove(download.file)
        }
    }

    /** The user asks for [download] at once, which waits for its player, or whose job the system dropped. */
    internal fun resume(download: Download) {
        if (download.id in running) return
        io.launch { if (!schedule(download)) Log.w(Tag, "${download.name} is not run again") }
    }

    /**
     * Runs at once the downloads from the player of [playerId] that wait: the app has found the player again. The
     * system would run them later, when it sees fit (half an hour and more was seen).
     */
    suspend fun resumeWaiting(playerId: String) = withContext(Dispatchers.IO) {
        for (download in jobs()) {
            if (download.playerId != playerId || download.id in running) continue
            Log.i(Tag, "${download.name} goes on: the player is there")
            if (!schedule(download)) Log.w(Tag, "${download.name} is not run again")
        }
    }

    /** Deletes the files of the downloads that are over without a word: those with no job and no notification. */
    fun discardLeftovers() {
        io.launch {
            val shown = notifications.activeNotifications.mapNotNull {
                it.notification.extras.getString(FileExtra)?.toUri()
            }
            val kept = jobs().map { it.file }.toSet() + shown
            files.discardLeftovers(kept)
            states.keepOnly(kept)
        }
    }

    /** The notification of [download] as its job begins to run; the job shows it. */
    internal fun begun(download: Download): Notification {
        running += download.id
        toldAt = SystemClock.elapsedRealtime()
        return progress(download, written = 0, download.length)
    }

    /**
     * The system stops the job of [download], or the user from among the running apps ([byUser]): true
     * where it is to run again, from where it stopped. [unconnected] where the network is gone.
     */
    internal fun stopped(download: Download, byUser: Boolean, unconnected: Boolean): Boolean {
        running -= download.id
        if (byUser || cancelled.remove(download.id)) {
            drop(download)
            return false
        }
        if (unconnected) {
            io.launch {
                val written = written(download)?.first ?: 0
                tell(download) {
                    // Not where it runs again by now, or was cancelled.
                    val waits = download.id !in running && scheduler.getPendingJob(download.id) != null
                    if (waits) waiting(download, written) else null
                }
            }
        }
        return true
    }

    /**
     * Shows what became of [download]: after a pause ([TellPauseMs]), and after the other downloads that wait to
     * show theirs. [what] is asked only then, and may show nothing.
     */
    private suspend fun tell(download: Download, what: suspend () -> Notification?) {
        telling.withLock {
            while (true) {
                val pause = toldAt + TellPauseMs - SystemClock.elapsedRealtime()
                if (pause <= 0) break
                delay(pause)
            }
            // Not of a job stopped meanwhile: its notification is gone, or is to go.
            currentCoroutineContext().ensureActive()
            val notification = what() ?: return
            notifications.notify(download.id, notification)
            toldAt = SystemClock.elapsedRealtime()
        }
    }

    /**
     * Shows how far [download] is, unless a notification that tells more waits to be sent: the system may drop
     * this one, and the next makes up for it. False where it was not sent.
     */
    private fun tellProgress(download: Download, written: Long, length: Long): Boolean {
        if (!telling.tryLock()) return false
        try {
            // Not once the job is stopped: its notification may be gone already.
            if (download.id !in running) return false
            notifications.notify(download.id, progress(download, written, length))
            toldAt = SystemClock.elapsedRealtime()
            return true
        } finally {
            telling.unlock()
        }
    }

    /**
     * Saves the file of [download], from where an earlier run stopped, and tells how it went: true where it waits
     * for its player, and the job is to run again.
     */
    internal suspend fun run(download: Download): Boolean = try {
        withContext(Dispatchers.IO) { save(download) }
    } finally {
        // Where the job is started and stopped, so that [cancel] finds a download either running or not.
        running -= download.id
    }

    private suspend fun save(download: Download): Boolean {
        var told = 0L
        val failure = try {
            fetch(download) { written, length ->
                val now = SystemClock.elapsedRealtime()
                // Each in its turn, the more of them the less often.
                if (now - told >= ProgressMs * running.size && tellProgress(download, written, length)) told = now
            }
            null
        } catch (e: DownloadFailed) {
            e
        } catch (e: DownloadLost) {
            Log.i(Tag, "${download.name} waits for the player with ${e.written} bytes")
            tell(download) { waiting(download, e.written, e.length) }
            return true
        }
        // The file is given its name as that is told, and not before: a job stopped in between runs again, and
        // is to find the file.
        tell(download) {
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
                finished(download, published)
            } else {
                Log.w(Tag, "not saved ${download.name}: ${failure?.reason}")
                files.discard(download.file)
                failed(download, failure?.reason)
            }
        }
        states.remove(download.file)
        return false
    }

    /**
     * Writes the player's file of [download] from where the file there is ends; [progress] is told how much there
     * is of how much, -1 where unknown.
     *
     * @throws DownloadFailed where the file cannot be had.
     * @throws DownloadLost where the player does not answer, and it is to be asked again later.
     */
    private suspend fun fetch(download: Download, progress: (written: Long, length: Long) -> Unit) {
        val player = players.players.first().find { it.id == download.playerId }
            ?: throw DownloadFailed(context.getString(R.string.download_no_player))
        val http = PlayerHttp(player.host, player.port, player.login, player.password)
        val client = http.client.newBuilder().readTimeout(ReadTimeout, TimeUnit.MILLISECONDS).build()
        var failures = 0
        // Of the bytes there are: as an earlier run left it, or as the download began.
        var state = states[download.file] ?: DownloadState(FileVersion(download.length, download.tag))
        var fromStart = false
        while (true) {
            val file = try {
                files.open(download.file)
            } catch (e: IOException) {
                Log.w(Tag, "${download.name} is gone: $e")
                throw DownloadFailed(context.getString(R.string.download_file_gone))
            }
            // Whether this connection brought anything: how much there is tells nothing of it once a file starts over.
            var brought = false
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
                        if (answer != Resumption.Refused) onAnswered(download.playerId)
                        when (answer) {
                            Resumption.Whole -> whole = true
                            // Asked for all of it, the player cannot have changed it in between.
                            Resumption.Changed -> throw if (have > 0) DownloadChanged() else failure(response)
                            Resumption.Refused -> throw failure(response)
                            is Resumption.From -> {
                                if (have > 0 && answer.start == 0L) {
                                    Log.i(Tag, "${download.name} is sent whole: it starts over")
                                    state = startOver(download, channel, state, answer.version)
                                } else if (answer.version != version) {
                                    state = state.copy(version = answer.version).also { states[download.file] = it }
                                }
                                val written = take(response, channel, answer, download) { written ->
                                    brought = true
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
                // A connection that brought more is tried again as a new one.
                if (brought) failures = 0
                val pause = RetryMs.getOrNull(failures++) ?: throw lost(download, state.version.length)
                delay(pause)
            } catch (e: SecurityException) {
                // The local network is behind a permission the user has taken back.
                Log.i(Tag, "${download.name} is cut off: $e")
                throw DownloadFailed(context.getString(R.string.download_no_answer))
            }
        }
    }

    /**
     * Begins the file of [download] anew, as one of [version] of the player's, and gives what is known of it then.
     * The file is emptied before that is kept: what is kept never names a version the bytes there are are not of.
     *
     * @throws DownloadFailed where it started over too often: the player's file keeps changing.
     */
    private fun startOver(
        download: Download,
        channel: FileChannel,
        state: DownloadState,
        version: FileVersion
    ): DownloadState {
        if (state.restarts >= MaxRestarts) throw DownloadFailed(context.getString(R.string.download_changing))
        toFile(download) { channel.truncate(0) }
        return DownloadState(version, state.restarts + 1).also { states[download.file] = it }
    }

    /** The player is not there for [download], of a file of [length]: it waits, unless it has waited too long. */
    private fun lost(download: Download, length: Long): Exception {
        val (written, idle) = written(download)
            ?: return DownloadFailed(context.getString(R.string.download_file_gone))
        if (idle > MaxWaitMs) return DownloadFailed(context.getString(R.string.download_no_answer))
        return DownloadLost(written, length)
    }

    /**
     * How many bytes of [download] there are, and how long ago the last was written, in milliseconds: the file
     * knows it, and the download outlives the process. Null where the file is gone.
     */
    private fun written(download: Download): Pair<Long, Long>? = try {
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
        throw DownloadFailed(context.getString(R.string.download_not_written))
    }

    /** The player's refusal, in its own words where it has them. */
    private fun failure(response: Response): DownloadFailed {
        val message = try {
            val source = response.body.source()
            if (source.request(MaxErrorLength + 1)) null else source.readUtf8()
        } catch (_: IOException) {
            null
        }?.let(::errorMessage)
        return DownloadFailed(message ?: context.getString(R.string.download_refused, response.code))
    }

    private fun progress(download: Download, written: Long, length: Long): Notification =
        NotificationCompat.Builder(context, ChannelId)
            .setSmallIcon(android.R.drawable.stat_sys_download)
            .setContentTitle(download.name)
            .setContentText(context.getString(R.string.download_running))
            .setProgress(100, percent(written, length), length <= 0)
            .setOngoing(true)
            .setOnlyAlertOnce(true)
            .setCategory(NotificationCompat.CATEGORY_PROGRESS)
            .addExtras(kept(download))
            .addAction(0, context.getString(R.string.action_cancel), action(DownloadActionReceiver.Cancel, download))
            .build()

    private fun waiting(download: Download, written: Long, length: Long = download.length): Notification =
        NotificationCompat.Builder(context, ChannelId)
            .setSmallIcon(android.R.drawable.stat_sys_warning)
            .setContentTitle(download.name)
            .setContentText(context.getString(R.string.download_waiting))
            .setStyle(NotificationCompat.BigTextStyle().bigText(context.getString(R.string.download_waiting)))
            .apply { if (length > 0) setProgress(100, percent(written, length), false) }
            .setOnlyAlertOnce(true)
            .addExtras(kept(download))
            .addAction(0, context.getString(R.string.download_resume), action(DownloadActionReceiver.Resume, download))
            .addAction(0, context.getString(R.string.action_cancel), action(DownloadActionReceiver.Cancel, download))
            // Put away, the download is over.
            .setDeleteIntent(action(DownloadActionReceiver.Cancel, download))
            .build()

    // Of a file whose length may have changed since the download began.
    private fun percent(written: Long, length: Long): Int =
        if (length > 0) (written * 100 / length).coerceIn(0, 100).toInt() else 0

    private fun finished(download: Download, published: Published): Notification =
        NotificationCompat.Builder(context, ChannelId)
            .setSmallIcon(android.R.drawable.stat_sys_download_done)
            .setContentTitle(published.name)
            .setContentText(context.getString(R.string.download_done))
            .setAutoCancel(true)
            .apply { published.opened?.let { setContentIntent(opening(download, it)) } }
            .build()

    private fun failed(download: Download, reason: String?): Notification =
        NotificationCompat.Builder(context, ChannelId)
            .setSmallIcon(android.R.drawable.stat_notify_error)
            .setContentTitle(download.name)
            .setContentText(reason ?: context.getString(R.string.download_failed))
            .setAutoCancel(true)
            .build()

    private fun kept(download: Download) = Bundle().apply { putString(FileExtra, download.fileUri) }

    // The download with the button: its job may be gone by the time the button is pressed.
    private fun action(name: String, download: Download): PendingIntent {
        val intent = Intent(name, DownloadActionReceiver.downloadData(download.id))
            .setClass(context, DownloadActionReceiver::class.java)
            .putExtra(Download.Key, download.encoded())
        return PendingIntent.getBroadcast(context, 0, intent, PendingIntent.FLAG_IMMUTABLE)
    }

    private fun opening(download: Download, file: Uri): PendingIntent {
        val intent = Intent(Intent.ACTION_VIEW)
            .setDataAndType(file, download.type)
            .addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION or Intent.FLAG_ACTIVITY_NEW_TASK)
        return PendingIntent.getActivity(context, download.id, intent, PendingIntent.FLAG_IMMUTABLE)
    }

}

/** The message of the API's error in [text] (`{"error":{"code":…,"message":…}}`); null where there is none. */
private fun errorMessage(text: String): String? = try {
    Json.parseToJsonElement(text).jsonObject["error"]?.jsonObject?.get("message")?.jsonPrimitive?.content
} catch (_: SerializationException) {
    null
} catch (_: IllegalArgumentException) {
    null
}
