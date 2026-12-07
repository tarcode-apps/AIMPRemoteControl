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
import android.net.NetworkCapabilities
import android.net.NetworkRequest
import android.os.Build
import android.os.Bundle
import android.os.SystemClock
import android.util.Log
import androidx.annotation.DrawableRes
import androidx.annotation.StringRes
import androidx.core.app.NotificationCompat
import com.tarasovlabs.aimpremotecontrol.R
import com.tarasovlabs.aimpremotecontrol.network.PlayerHttp
import com.tarasovlabs.aimpremotecontrol.players.PlayersStore
import java.io.IOException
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
import okhttp3.OkHttpClient
import okhttp3.Response

private const val Tag = "Transfers"

/** Where the notification of a download keeps its file, for what is left of it after a restart of the process. */
internal const val FileExtra = "download.file"

// The jobs and their notifications have the same numbers, from far above those of the app's other ones.
private const val FirstId = 1_000_000

// A player may take its time to open a file of a sleeping disk.
private const val Timeout = 30_000L

// The pauses before the tries of one run again, after the connection broke with nothing more done: a minute in
// all, through a restart of the player or a moment without Wi-Fi. After them the job waits for the system, which
// runs it again when it sees fit: from Android 14 on it holds a job that needs the network for up to half an hour.
private val RetryMs = listOf(2_000L, 4_000L, 8_000L, 15_000L, 30_000L)

// The network a job of the user's needs: any, as NETWORK_TYPE_ANY, but not only one the system has found the internet
// through, which a player's Wi-Fi may have none of.
private val AnyNetwork by lazy {
    NetworkRequest.Builder()
        .removeCapability(NetworkCapabilities.NET_CAPABILITY_INTERNET)
        .removeCapability(NetworkCapabilities.NET_CAPABILITY_NOT_VPN)
        .removeCapability(NetworkCapabilities.NET_CAPABILITY_NOT_RESTRICTED)
        .build()
}

// How long a transfer waits for its player: one that has moved nothing for that long is given up.
private const val MaxWaitMs = 24 * 60 * 60 * 1000L

// How often the notifications tell of the progress, all of them together.
private const val ProgressMs = 500L

// The system drops the updates of an app's notifications that come faster than five a second, whatever they tell
// (NotificationManagerService: "Shedding"). One that comes this long after the app's last is taken, whatever came
// before it.
private const val TellPauseMs = 1000L

private const val MaxErrorLength = 16L * 1024

/** How a kind of transfer looks in its notifications. */
private class TransferLook(
    val channel: String,
    @param:DrawableRes val icon: Int,
    @param:DrawableRes val doneIcon: Int,
    @param:StringRes val running: Int,
    @param:StringRes val waiting: Int,
    @param:StringRes val done: Int,
    @param:StringRes val failed: Int
)

private val DownloadLook = TransferLook(
    "downloads",
    android.R.drawable.stat_sys_download,
    android.R.drawable.stat_sys_download_done,
    R.string.download_running,
    R.string.download_waiting,
    R.string.download_done,
    R.string.download_failed
)

private val UploadLook = TransferLook(
    "uploads",
    android.R.drawable.stat_sys_upload,
    android.R.drawable.stat_sys_upload_done,
    R.string.upload_running,
    R.string.upload_waiting,
    R.string.upload_done,
    R.string.upload_failed
)

/** The pauses between the tries of one run ([RetryMs]); after the last the transfer waits for its player. */
internal class Tries {
    private var failures = 0

    /** A try moved something: the next is tried as the first. */
    fun brought() {
        failures = 0
    }

    /** How long to wait before the next try; null where there is none. */
    fun pause(): Long? = RetryMs.getOrNull(failures++)
}

/**
 * The files the user moves between the device and the players, [downloads] and [uploads]: each is a job of the
 * system's, which runs it with the app closed too, and starts it again when the system stopped it. From Android 14
 * on it is a transfer the user started, which the system lets run as long as it takes and shows among the running
 * apps; before that an ordinary job, which the system stops after ten minutes and starts again soon. Each shows its
 * progress in a notification, with the button that cancels it.
 *
 * A transfer whose player is not there waits: the system runs its job again later, from Android 14 on once there is
 * a network, the app runs it as soon as it finds the player ([resumeWaiting]), and its notification has the button
 * that runs it at once. A day of waiting gives it up.
 *
 * A transfer lives as long as its job or its notification does: a notification put away cancels it, and a restart
 * of the device, which ends both, ends it ([discardLeftovers]). A job the system dropped, as it does where the app
 * does not answer in time as the job starts, goes on from the button of its notification alone.
 *
 * @param onAnswered a player has answered a transfer: the player is there, which the app's connection to it may not
 * know yet, between its own tries.
 */
class Transfers(
    private val context: Context,
    private val players: PlayersStore,
    private val onAnswered: (playerId: String) -> Unit
) {
    private val scheduler = context.getSystemService(JobScheduler::class.java)
    internal val notifications: NotificationManager = context.getSystemService(NotificationManager::class.java)

    // Of the jobs this process runs, changed on the main thread alone, and of those the user cancelled.
    private val running = ConcurrentHashMap.newKeySet<Int>()
    private val cancelled = ConcurrentHashMap.newKeySet<Int>()

    // The notifications are sent one at a time; when the last was.
    private val telling = Mutex()

    @Volatile
    private var toldAt = 0L

    internal val io = CoroutineScope(SupervisorJob() + Dispatchers.IO)

    init {
        channel(DownloadLook.channel, R.string.downloads_channel, R.string.downloads_channel_description)
        channel(UploadLook.channel, R.string.uploads_channel, R.string.uploads_channel_description)
    }

    // Last: they are made with what is above.
    val downloads = Downloads(context, this)
    val uploads = Uploads(context, this)

    private fun channel(id: String, @StringRes name: Int, @StringRes description: Int) {
        val channel = NotificationChannel(id, context.getString(name), NotificationManager.IMPORTANCE_LOW)
        channel.description = context.getString(description)
        notifications.createNotificationChannel(channel)
    }

    internal fun newId(): Int {
        while (true) {
            val id = Random.nextInt(FirstId, Int.MAX_VALUE)
            if (scheduler.getPendingJob(id) == null) return id
        }
    }

    /** The transfers that have a job, running or waiting. */
    internal fun jobs(): List<Transfer> = scheduler.allPendingJobs
        .filter { it.service.className == TransferJob::class.java.name }
        .mapNotNull { Transfer.of(it.extras) }

    /**
     * Gives [transfer] a job, or another in place of the one it has. The job of an upload holds the grant of its
     * files: the app must hold it as this is called, by the screen the system gave it to, or by the job before.
     */
    internal fun schedule(transfer: Transfer): Boolean = try {
        scheduleJob(transfer)
    } catch (e: SecurityException) {
        Log.w(Tag, "${transfer.name} has no grant of its files: $e")
        false
    }

    private fun scheduleJob(transfer: Transfer): Boolean {
        fun job() = JobInfo.Builder(transfer.id, ComponentName(context, TransferJob::class.java))
            .setExtras(transfer.extras())
            .apply { if (transfer is Upload) setClipData(transfer.grant(), transfer.grantFlags) }
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.UPSIDE_DOWN_CAKE) {
            val user = job()
                .setUserInitiated(true)
                .setRequiredNetwork(AnyNetwork)
                .apply { if (transfer is Download && transfer.length > 0) setEstimatedNetworkBytes(transfer.length, 0) }
                .build()
            // Refused where the app is out of sight: the user left as the player was asked, or continues the transfer
            // from its notification.
            try {
                if (scheduler.schedule(user) == JobScheduler.RESULT_SUCCESS) return true
            } catch (e: IllegalArgumentException) {
                Log.w(Tag, "no transfer of the user's: $e")
            }
        }
        val ordinary = job()
            // At once: a job needs a condition, and the user has just asked for it.
            .setOverrideDeadline(0)
            .build()
        return scheduler.schedule(ordinary) == JobScheduler.RESULT_SUCCESS
    }

    /** The user cancels [transfer], running or waiting. */
    internal fun cancel(transfer: Transfer) {
        val id = transfer.id
        // A job that runs is stopped by this, and drops what it has as it is ([stopped]).
        cancelled += id
        val runs = id in running
        scheduler.cancel(id)
        if (runs) return
        cancelled -= id
        drop(transfer)
    }

    /** Takes away what is left of [transfer], which is over by the user's will: its notification and the rest. */
    private fun drop(transfer: Transfer) {
        io.launch {
            // After the notification that is being sent, so that none of the transfer's comes once it is gone.
            telling.withLock { notifications.cancel(transfer.id) }
            when (transfer) {
                is Download -> downloads.dropped(transfer)
                is Upload -> uploads.dropped(transfer)
            }
        }
    }

    /** The user asks for [transfer] at once, which waits for its player, or whose job the system dropped. */
    internal fun resume(transfer: Transfer) {
        if (transfer.id in running) return
        io.launch { if (!schedule(transfer)) Log.w(Tag, "${transfer.name} is not run again") }
    }

    /**
     * Runs at once the transfers with the player of [playerId] that wait: the app has found the player again. The
     * system would run them later, when it sees fit (half an hour and more was seen).
     */
    suspend fun resumeWaiting(playerId: String) = withContext(Dispatchers.IO) {
        for (transfer in jobs()) {
            if (transfer.playerId != playerId || transfer.id in running) continue
            Log.i(Tag, "${transfer.name} goes on: the player is there")
            if (!schedule(transfer)) Log.w(Tag, "${transfer.name} is not run again")
        }
    }

    /** Takes away what the transfers that are over without a word left: those with no job and no notification. */
    fun discardLeftovers() {
        io.launch { downloads.discardLeftovers(jobs().filterIsInstance<Download>()) }
    }

    /** The notification of [transfer] as its job begins to run; the job shows it. */
    internal fun begun(transfer: Transfer): Notification {
        running += transfer.id
        toldAt = SystemClock.elapsedRealtime()
        return progress(transfer, done = 0, length(transfer))
    }

    /**
     * The system stops the job of [transfer], or the user from among the running apps ([byUser]): true where it
     * is to run again, from where it stopped. [unconnected] where the network is gone. An upload whose files have
     * all gone out is left to its run, which tells what became of them.
     */
    internal fun stopped(transfer: Transfer, byUser: Boolean, unconnected: Boolean): Boolean {
        running -= transfer.id
        if (transfer is Upload && uploads.settled(transfer)) {
            cancelled -= transfer.id
            return false
        }
        if (byUser || cancelled.remove(transfer.id)) {
            drop(transfer)
            return false
        }
        if (transfer is Upload) uploads.interrupted(transfer)
        if (unconnected) {
            io.launch {
                val done = if (transfer is Download) downloads.written(transfer)?.first ?: 0 else 0
                tell(transfer) {
                    // Not where it runs again by now, or was cancelled.
                    val waits = transfer.id !in running && scheduler.getPendingJob(transfer.id) != null
                    if (waits) waiting(transfer, done, length(transfer)) else null
                }
            }
        }
        return true
    }

    /**
     * Moves the file of [transfer], from where an earlier run stopped, and tells how it went: true where it waits
     * for its player, and the job is to run again.
     */
    internal suspend fun run(transfer: Transfer): Boolean = try {
        withContext(Dispatchers.IO) {
            when (transfer) {
                is Download -> downloads.save(transfer)
                is Upload -> uploads.send(transfer)
            }
        }
    } finally {
        // Where the job is started and stopped, so that [cancel] finds a transfer either running or not.
        running -= transfer.id
    }

    /**
     * Shows what became of [transfer]: after a pause ([TellPauseMs]), and after the other transfers that wait to
     * show theirs. [what] is asked only then, and may show nothing.
     */
    internal suspend fun tell(transfer: Transfer, what: suspend () -> Notification?) {
        telling.withLock {
            while (true) {
                val pause = toldAt + TellPauseMs - SystemClock.elapsedRealtime()
                if (pause <= 0) break
                delay(pause)
            }
            // Not of a job stopped meanwhile: its notification is gone, or is to go.
            currentCoroutineContext().ensureActive()
            val notification = what() ?: return
            notifications.notify(transfer.id, notification)
            toldAt = SystemClock.elapsedRealtime()
        }
    }

    /**
     * What tells how far [transfer] is, as it is given the bytes moved and how many there are in all: each
     * transfer in its turn, the more of them the less often. [told] hears what was told.
     */
    internal fun progressTeller(
        transfer: Transfer,
        told: (done: Long, length: Long) -> Unit = { _, _ -> }
    ): (done: Long, length: Long) -> Unit {
        var at = 0L
        return { done, length ->
            val now = SystemClock.elapsedRealtime()
            if (now - at >= ProgressMs * running.size && tellProgress(transfer, done, length)) {
                at = now
                told(done, length)
            }
        }
    }

    /**
     * Shows how far [transfer] is, unless a notification that tells more waits to be sent: the system may drop
     * this one, and the next makes up for it. False where it was not sent.
     */
    private fun tellProgress(transfer: Transfer, done: Long, length: Long): Boolean {
        if (!telling.tryLock()) return false
        try {
            // Not once the job is stopped: its notification may be gone already.
            if (transfer.id !in running) return false
            notifications.notify(transfer.id, progress(transfer, done, length))
            toldAt = SystemClock.elapsedRealtime()
            return true
        } finally {
            telling.unlock()
        }
    }

    /**
     * The player of [transfer], and a client that waits for it as long as a player may take.
     *
     * @throws TransferFailed where the player is no longer in the app.
     */
    internal suspend fun player(transfer: Transfer): Pair<PlayerHttp, OkHttpClient> {
        val player = players.players.first().find { it.id == transfer.playerId }
            ?: throw TransferFailed(context.getString(R.string.transfer_no_player))
        val http = PlayerHttp(player.host, player.port, player.login, player.passwordDigest)
        val client = http.client.newBuilder()
            .readTimeout(Timeout, TimeUnit.MILLISECONDS)
            .writeTimeout(Timeout, TimeUnit.MILLISECONDS)
            .build()
        return http to client
    }

    /** The player of [transfer] has answered it. */
    internal fun answered(transfer: Transfer) = onAnswered(transfer.playerId)

    /**
     * The player is not there for [transfer], [done] bytes of [length] moved and nothing for [idleMs]: it waits,
     * unless it has waited too long.
     */
    internal fun lost(done: Long, length: Long, idleMs: Long): Exception =
        if (idleMs > MaxWaitMs) cutOff() else TransferLost(done, length)

    /** The player does not answer, and will not be waited for. */
    internal fun cutOff() = TransferFailed(context.getString(R.string.transfer_no_answer))

    /** The player's refusal, in its own words where it has them. */
    internal fun failure(response: Response): TransferFailed {
        val body = try {
            val source = response.body.source()
            if (source.request(MaxErrorLength + 1)) null else source.readUtf8()
        } catch (_: IOException) {
            null
        }
        val message = body?.let(::errorMessage) ?: context.getString(R.string.transfer_refused, response.code)
        return TransferFailed(message, Refusal(response.code, response.header("Content-Type"), body ?: ""))
    }

    private fun look(transfer: Transfer) = when (transfer) {
        is Download -> DownloadLook
        is Upload -> UploadLook
    }

    private fun length(transfer: Transfer) = when (transfer) {
        is Download -> transfer.length
        is Upload -> -1
    }

    private fun title(transfer: Transfer) = when (transfer) {
        is Download -> transfer.name
        is Upload -> transfer.title(context)
    }

    private fun progress(transfer: Transfer, done: Long, length: Long): Notification {
        val look = look(transfer)
        return NotificationCompat.Builder(context, look.channel)
            .setSmallIcon(look.icon)
            .setContentTitle(title(transfer))
            .setContentText(context.getString(look.running))
            .setProgress(100, percent(done, length), length <= 0)
            .setOngoing(true)
            .setOnlyAlertOnce(true)
            .setCategory(NotificationCompat.CATEGORY_PROGRESS)
            .addExtras(kept(transfer))
            .addAction(0, context.getString(R.string.action_cancel), action(TransferActionReceiver.Cancel, transfer))
            .build()
    }

    private fun waiting(transfer: Transfer, done: Long, length: Long): Notification {
        val look = look(transfer)
        val text = context.getString(look.waiting)
        return NotificationCompat.Builder(context, look.channel)
            .setSmallIcon(android.R.drawable.stat_sys_warning)
            .setContentTitle(title(transfer))
            .setContentText(text)
            .setStyle(NotificationCompat.BigTextStyle().bigText(text))
            .apply { if (length > 0) setProgress(100, percent(done, length), false) }
            .setOnlyAlertOnce(true)
            .addExtras(kept(transfer))
            .addAction(0, context.getString(R.string.transfer_resume), action(TransferActionReceiver.Resume, transfer))
            .addAction(0, context.getString(R.string.action_cancel), action(TransferActionReceiver.Cancel, transfer))
            // Put away, the transfer is over.
            .setDeleteIntent(action(TransferActionReceiver.Cancel, transfer))
            .build()
    }

    /** The notification of [transfer] waiting for its player, [done] bytes of [length] moved. */
    internal fun waiting(transfer: Transfer, lost: TransferLost) = waiting(transfer, lost.done, lost.length)

    // Of a file whose length may have changed since the transfer began.
    private fun percent(done: Long, length: Long): Int =
        if (length > 0) (done * 100 / length).coerceIn(0, 100).toInt() else 0

    /** The notification of [transfer] done, titled [title]; [opened] opens its file. */
    internal fun finished(transfer: Transfer, title: String, opened: PendingIntent? = null): Notification {
        val look = look(transfer)
        return NotificationCompat.Builder(context, look.channel)
            .setSmallIcon(look.doneIcon)
            .setContentTitle(title)
            .setContentText(context.getString(look.done))
            .setAutoCancel(true)
            .apply { opened?.let { setContentIntent(it) } }
            .build()
    }

    internal fun failed(transfer: Transfer, reason: String?): Notification {
        val look = look(transfer)
        val text = reason ?: context.getString(look.failed)
        return NotificationCompat.Builder(context, look.channel)
            .setSmallIcon(android.R.drawable.stat_notify_error)
            .setContentTitle(title(transfer))
            .setContentText(text)
            .setStyle(NotificationCompat.BigTextStyle().bigText(text))
            .setAutoCancel(true)
            .build()
    }

    private fun kept(transfer: Transfer) = Bundle().apply {
        if (transfer is Download) putString(FileExtra, transfer.fileUri)
    }

    // The transfer with the button: its job may be gone by the time the button is pressed.
    private fun action(name: String, transfer: Transfer): PendingIntent {
        val intent = Intent(name, TransferActionReceiver.transferData(transfer.id))
            .setClass(context, TransferActionReceiver::class.java)
            .putExtra(Transfer.Key, transfer.encoded())
        return PendingIntent.getBroadcast(context, 0, intent, PendingIntent.FLAG_IMMUTABLE)
    }
}
