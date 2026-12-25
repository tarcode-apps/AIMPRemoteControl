package com.tarasovlabs.aimpremotecontrol

import android.app.Application
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.util.Log
import androidx.core.app.NotificationCompat
import com.tarasovlabs.aimpremotecontrol.access.AccessNotifications
import com.tarasovlabs.aimpremotecontrol.calls.Calls
import com.tarasovlabs.aimpremotecontrol.network.LocalNetworks
import com.tarasovlabs.aimpremotecontrol.network.PlayerAccess
import com.tarasovlabs.aimpremotecontrol.network.httpCacheDirectory
import com.tarasovlabs.aimpremotecontrol.player.ConnectedPlayer
import com.tarasovlabs.aimpremotecontrol.playerdata.PlayerDataStore
import com.tarasovlabs.aimpremotecontrol.players.PlayersStore
import com.tarasovlabs.aimpremotecontrol.transfers.Transfers
import java.io.IOException
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.MainScope
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableSharedFlow
import kotlinx.coroutines.flow.SharedFlow
import kotlinx.coroutines.flow.asSharedFlow
import kotlinx.coroutines.flow.collectLatest
import kotlinx.coroutines.flow.combine
import kotlinx.coroutines.flow.distinctUntilChanged
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.flow.flatMapLatest
import kotlinx.coroutines.flow.flowOf
import kotlinx.coroutines.flow.map
import kotlinx.coroutines.launch

private const val ResumeDelayMs = 3000L
private const val Tag = "App"

/** Opens the app as the launcher does: the task that is there comes forward as it is. */
fun Context.launcherIntent(): PendingIntent? =
    packageManager.getLaunchIntentForPackage(packageName)?.addFlags(Intent.FLAG_ACTIVITY_RESET_TASK_IF_NEEDED)?.let {
        PendingIntent.getActivity(this, 0, it, PendingIntent.FLAG_IMMUTABLE)
    }

/** A notification of [channel] in the app's colour. */
fun Context.notificationBuilder(channel: String): NotificationCompat.Builder =
    NotificationCompat.Builder(this, channel).setColor(getColor(R.color.notification_accent))

/** Holds what the whole app shares. */
class App : Application() {
    /** What the app keeps of each player for its web client. */
    val playerData by lazy { PlayerDataStore(this) }

    val players by lazy { PlayersStore(this, playerData) }

    val calls by lazy { Calls(this, players) }

    val transfers by lazy {
        // The connection, between its tries, learns from a transfer that its player is back.
        Transfers(this, players) { playerId ->
            val connection = connected.connection.value
            if (connected.id.value == playerId && connection?.status?.value?.online == false) connection.retry()
        }
    }

    val connected = ConnectedPlayer()

    // Made as the app starts, which takes away the notifications a process before this one left.
    private lateinit var accessNotifications: AccessNotifications

    private val closes = MutableSharedFlow<Unit>(extraBufferCapacity = 1)

    /** The app's window is to go: the user has closed the app from out of it. */
    val closing: SharedFlow<Unit> = closes.asSharedFlow()

    // What outlives the screen that started it.
    private val background = MainScope()

    /**
     * Forgets the player of [id]. Its session is ended first where the player answers: left behind, it would stay in the
     * player's list of devices until somebody there revoked it. The player is forgotten whatever it answers, and at
     * once: the user deleted it, and one that is off or gone answers nothing.
     */
    suspend fun forgetPlayer(id: String) {
        val player = players.players.first().firstOrNull { it.id == id }
        players.remove(id)
        if (player == null || player.token.isEmpty()) return
        background.launch {
            try {
                PlayerAccess(player.http()).leave()
            } catch (e: IOException) {
                Log.i(Tag, "the session of a deleted player was not ended: $e")
            } catch (e: SecurityException) {
                // The local network is behind a permission the user has not given.
                Log.i(Tag, "the session of a deleted player was not ended: $e")
            }
        }
    }

    /** Leaves the connected player and closes the app's window, wherever the user is. */
    fun close() {
        connected.disconnect()
        closes.tryEmit(Unit)
    }

    @OptIn(ExperimentalCoroutinesApi::class)
    override fun onCreate() {
        super.onCreate()
        httpCacheDirectory = cacheDir.resolve("http")
        LocalNetworks.watch(this)
        // The transfers that a restart of the device ended leave files behind.
        transfers.discardLeftovers()
        // The transfers that wait for the connected player go on as the app finds it again: after the screen has
        // settled, for the system drops a job whose app is too busy to answer as it starts it.
        MainScope().launch {
            connected.connection.flatMapLatest { it?.status?.map { status -> status.online } ?: flowOf(false) }
                .distinctUntilChanged()
                .collectLatest { online ->
                    if (!online) return@collectLatest
                    delay(ResumeDelayMs)
                    connected.id.value?.let { transfers.resumeWaiting(it) }
                }
        }
        // The devices that wait to be let in by the connected player.
        accessNotifications = AccessNotifications(this)
        MainScope().launch {
            combine(connected.id, connected.connection, ::Pair)
                .distinctUntilChanged()
                .collectLatest { (id, connection) ->
                    if (id != null && connection != null) accessNotifications.follow(id, connected.name.value, connection)
                }
        }
    }
}
