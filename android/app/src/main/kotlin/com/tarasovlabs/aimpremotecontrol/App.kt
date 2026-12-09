package com.tarasovlabs.aimpremotecontrol

import android.app.Application
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import com.tarasovlabs.aimpremotecontrol.calls.Calls
import com.tarasovlabs.aimpremotecontrol.network.LocalNetworks
import com.tarasovlabs.aimpremotecontrol.network.httpCacheDirectory
import com.tarasovlabs.aimpremotecontrol.player.ConnectedPlayer
import com.tarasovlabs.aimpremotecontrol.playerdata.PlayerDataStore
import com.tarasovlabs.aimpremotecontrol.players.PlayersStore
import com.tarasovlabs.aimpremotecontrol.transfers.Transfers
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.MainScope
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableSharedFlow
import kotlinx.coroutines.flow.SharedFlow
import kotlinx.coroutines.flow.asSharedFlow
import kotlinx.coroutines.flow.collectLatest
import kotlinx.coroutines.flow.distinctUntilChanged
import kotlinx.coroutines.flow.flatMapLatest
import kotlinx.coroutines.flow.flowOf
import kotlinx.coroutines.flow.map
import kotlinx.coroutines.launch

private const val ResumeDelayMs = 3000L

/** Opens the app as the launcher does: the task that is there comes forward as it is. */
fun Context.launcherIntent(): PendingIntent? =
    packageManager.getLaunchIntentForPackage(packageName)?.addFlags(Intent.FLAG_ACTIVITY_RESET_TASK_IF_NEEDED)?.let {
        PendingIntent.getActivity(this, 0, it, PendingIntent.FLAG_IMMUTABLE)
    }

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

    private val closes = MutableSharedFlow<Unit>(extraBufferCapacity = 1)

    /** The app's window is to go: the user has closed the app from out of it. */
    val closing: SharedFlow<Unit> = closes.asSharedFlow()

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
    }
}
