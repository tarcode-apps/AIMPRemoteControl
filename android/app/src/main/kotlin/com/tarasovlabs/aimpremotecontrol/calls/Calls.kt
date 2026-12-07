package com.tarasovlabs.aimpremotecontrol.calls

import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.os.SystemClock
import android.provider.Settings
import android.util.Log
import androidx.core.app.NotificationCompat
import androidx.datastore.core.DataStoreFactory
import androidx.datastore.core.handlers.ReplaceFileCorruptionHandler
import androidx.datastore.dataStoreFile
import com.tarasovlabs.aimpremotecontrol.R
import com.tarasovlabs.aimpremotecontrol.launcherIntent
import com.tarasovlabs.aimpremotecontrol.network.PlayerHttp
import com.tarasovlabs.aimpremotecontrol.player.Playback
import com.tarasovlabs.aimpremotecontrol.player.PlayerApi
import com.tarasovlabs.aimpremotecontrol.player.PlayerState
import com.tarasovlabs.aimpremotecontrol.players.CallAction
import com.tarasovlabs.aimpremotecontrol.players.JsonSerializer
import com.tarasovlabs.aimpremotecontrol.players.Player
import com.tarasovlabs.aimpremotecontrol.players.PlayersStore
import java.io.IOException
import kotlin.math.roundToInt
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.channels.Channel
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.launch
import kotlinx.coroutines.withTimeoutOrNull
import kotlinx.serialization.serializer

private const val Tag = "Calls"

// How long what is told may take, from its telling on: the system waits a minute for the receiver of a call's
// broadcast, and ten seconds for the one of a notification's button, which is sent ahead of the others.
private const val Patience = 30_000L
private const val ButtonPatience = 7000L

// How long a pause is waited for: the player's fade, of half a second by default, and more.
private const val PauseChecks = 15
private const val PauseCheckMs = 200L

private const val ChannelId = "player_calls"

private const val TagPrefix = "call:"
private const val NotificationId = 1

/**
 * What calls do to the players the user keeps: each saved player that has an action for them and answers,
 * whether the app is connected to it or not. A call changes a player once, however often and by whatever it is
 * told of ([CallSource]), and its end undoes what is still as the app left it.
 *
 * What was changed is kept on disk: after each broadcast the process is a cached one, which the system may end
 * while the call goes on. A restart of the device forgets it. Each player changed has a notification, with the
 * button that undoes the change at once; put away, it forgets the change.
 *
 * What is told is taken one after the other, in the order it was told: a process started for a call may be
 * told of its start and its end at once, and the end taken before the start would leave the start undone.
 */
class Calls(private val context: Context, private val players: PlayersStore) {
    private val notifications = context.getSystemService(NotificationManager::class.java)

    private val record = DataStoreFactory.create(
        JsonSerializer<CallRecord?>(null, serializer()),
        // A record another version of the app wrote in another form: what it tells of is left as it is.
        ReplaceFileCorruptionHandler { e ->
            Log.w(Tag, "what calls changed cannot be read, and is forgotten", e)
            null
        }
    ) {
        context.dataStoreFile("call.json")
    }

    // What tells of a call that goes on, as far as this process heard.
    private var ongoing = emptySet<CallSource>()

    private val work = Channel<Work>(Channel.UNLIMITED)

    init {
        val name = context.getString(R.string.calls_channel)
        // Among the ordinary ones, where the button shows, and silent: a call goes on.
        val channel = NotificationChannel(ChannelId, name, NotificationManager.IMPORTANCE_DEFAULT)
        channel.description = context.getString(R.string.calls_channel_description)
        channel.setSound(null, null)
        channel.enableVibration(false)
        notifications.createNotificationChannel(channel)
        CoroutineScope(Dispatchers.Default).launch { for (item in work) take(item) }
    }

    /**
     * Takes what [source] tells: [call] whether a call rings or goes on. [done] comes once it is taken, or given
     * up as it took too long.
     */
    fun tell(source: CallSource, call: Boolean, done: () -> Unit = {}) {
        work.trySend(Work.Told(source, call, done))
    }

    /** [source] can tell no more, of a call or of its end: what it told is left to the others. */
    fun leave(source: CallSource) {
        work.trySend(Work.Left(source))
    }

    /** The user asks for [playerId] as it was before the call; [done] as [tell] has it. */
    fun restore(playerId: String, done: () -> Unit) {
        work.trySend(Work.Restore(playerId, done))
    }

    /** The user has put away the notification of [playerId]: its change is left as it is. */
    fun forget(playerId: String) {
        work.trySend(Work.Forget(playerId))
    }

    private sealed class Work(val done: () -> Unit, val patience: Long = Patience) {
        val at = SystemClock.elapsedRealtime()

        class Told(val source: CallSource, val call: Boolean, done: () -> Unit) : Work(done) {
            override fun toString() = if (call) "$source: a call" else "$source: no call"
        }

        class Left(val source: CallSource) : Work({}) {
            override fun toString() = "$source: left"
        }

        class Restore(val playerId: String, done: () -> Unit) : Work(done, ButtonPatience) {
            override fun toString() = "restore $playerId"
        }

        class Forget(val playerId: String) : Work({}) {
            override fun toString() = "forget $playerId"
        }
    }

    private suspend fun take(item: Work) {
        try {
            when (item) {
                is Work.Told -> {
                    // Whatever comes of the requests: an end that was given up is an end still.
                    val (after, edge) = told(ongoing, item.source, item.call)
                    ongoing = after
                    when (edge) {
                        CallEdge.Started -> inTime(item) { started() }
                        CallEdge.Ended -> inTime(item) { ended() }
                        null -> Unit
                    }
                }

                is Work.Left -> ongoing -= item.source
                is Work.Restore -> inTime(item) { restored(item.playerId) }
                is Work.Forget -> drop(item.playerId)
            }
        } finally {
            item.done()
        }
    }

    /** The requests to the players for [item], given up once its time is over. */
    private suspend fun inTime(item: Work, ask: suspend () -> Unit) {
        val asked = withTimeoutOrNull(item.at + item.patience - SystemClock.elapsedRealtime()) { ask() }
        val took = SystemClock.elapsedRealtime() - item.at
        if (asked == null) {
            Log.w(Tag, "$item: given up after $took ms")
        } else {
            Log.i(Tag, "$item: $took ms")
        }
    }

    private suspend fun started() {
        val changed = kept().keys
        val acting = players.players.first().filter { it.callAction != CallAction.None && it.id !in changed }
        coroutineScope {
            for (player in acting) {
                launch {
                    val outcome = act(player) { state -> startOfCall(player, state) }
                    if (outcome is Outcome.Taken) {
                        keep(player.id, outcome.value)
                        show(player, outcome.value)
                    }
                }
            }
        }
    }

    private suspend fun ended() {
        undo(kept()) { change, state -> endOfCall(change, state) }
    }

    private suspend fun restored(playerId: String) {
        val change = kept()[playerId]
        if (change == null) {
            // A notification that outlived its change has nothing to undo, and goes.
            drop(playerId)
            return
        }
        undo(mapOf(playerId to change)) { kept, state -> restoreOf(kept, state) }
    }

    /**
     * Undoes [changed] by the step [plan] makes of each; what a player answered is done with, whatever it was,
     * and what one that did not answer stays for the next time.
     */
    private suspend fun undo(changed: Map<String, CallChange>, plan: (CallChange, PlayerState) -> CallStep?) {
        if (changed.isEmpty()) return
        val saved = players.players.first().associateBy { it.id }
        coroutineScope {
            for ((id, change) in changed) {
                // One the user has removed since is left as it is.
                val player = saved[id]
                if (player == null) {
                    drop(id)
                    continue
                }
                launch {
                    val outcome = act(player) { state -> plan(change, state)?.let { it to Unit } }
                    if (outcome != Outcome.Failed) drop(id)
                }
            }
        }
    }

    private sealed interface Outcome<out T> {
        data class Taken<T>(val value: T) : Outcome<T>

        data object Left : Outcome<Nothing>

        data object Failed : Outcome<Nothing>
    }

    /** Asks [player] what it is doing, and takes the step [plan] makes of it, with what [plan] gave. */
    private suspend fun <T> act(player: Player, plan: (PlayerState) -> Pair<CallStep, T>?): Outcome<T> {
        try {
            val api = PlayerApi(PlayerHttp(player.host, player.port, player.login, player.passwordDigest))
            val (step, result) = plan(api.current()) ?: return Outcome.Left
            when (step) {
                is CallStep.SetVolume -> api.setVolume(step.volume, mute = null)

                CallStep.Pause -> {
                    api.pause()
                    // The player fades out before it tells it is paused: the end of a short call would find
                    // it playing still, and take it for resumed by the user.
                    var checks = 0
                    while (checks++ < PauseChecks && api.current().state == Playback.Playing) delay(PauseCheckMs)
                }

                CallStep.Resume -> api.play()
            }
            return Outcome.Taken(result)
        } catch (e: IOException) {
            Log.i(Tag, "${player.address} is not there for the call: $e")
        } catch (e: SecurityException) {
            // The local network is behind a permission the user has taken back.
            Log.i(Tag, "${player.address} is not there for the call: $e")
        }
        return Outcome.Failed
    }

    private suspend fun PlayerApi.current(): PlayerState = state(SystemClock::elapsedRealtime)

    /** What calls changed and was not undone yet, since the device started. */
    private suspend fun kept(): Map<String, CallChange> =
        record.data.first()?.takeIf { it.boot == boot() }?.changes.orEmpty()

    private suspend fun keep(playerId: String, change: CallChange) {
        record.updateData { call ->
            val changes = call?.takeIf { it.boot == boot() }?.changes.orEmpty()
            CallRecord(boot(), changes + (playerId to change))
        }
    }

    private suspend fun drop(playerId: String) {
        record.updateData { call ->
            val changes = call?.changes.orEmpty() - playerId
            if (changes.isEmpty()) null else call?.copy(changes = changes)
        }
        notifications.cancel(TagPrefix + playerId, NotificationId)
    }

    private fun boot(): Int = Settings.Global.getInt(context.contentResolver, Settings.Global.BOOT_COUNT, 0)

    /** The notification of [player], with the button that undoes [change]; nothing where they are refused. */
    private fun show(player: Player, change: CallChange) {
        val lowered = change.volumeSet
        val text = if (lowered != null) {
            context.getString(R.string.call_lowered, (lowered * 100).roundToInt())
        } else {
            context.getString(R.string.call_paused)
        }
        val button = context.getString(if (lowered != null) R.string.call_restore else R.string.call_resume)
        val notification = NotificationCompat.Builder(context, ChannelId)
            .setSmallIcon(R.drawable.ic_app_symbol)
            .setContentTitle(player.title)
            .setContentText(text)
            .setCategory(NotificationCompat.CATEGORY_STATUS)
            .setContentIntent(context.launcherIntent())
            .addAction(0, button, action(CallActionReceiver.Restore, player.id))
            .setDeleteIntent(action(CallActionReceiver.Forget, player.id))
            .build()
        notifications.notify(TagPrefix + player.id, NotificationId, notification)
    }

    private fun action(name: String, playerId: String): PendingIntent {
        // The player in the data, not in the extras: the system tells two by their data, and never by their extras.
        val intent = Intent(name, CallActionReceiver.playerData(playerId), context, CallActionReceiver::class.java)
        // The user waits for the button: ahead of the broadcasts that wait in the background.
        if (name == CallActionReceiver.Restore) intent.addFlags(Intent.FLAG_RECEIVER_FOREGROUND)
        return PendingIntent.getBroadcast(context, 0, intent, PendingIntent.FLAG_IMMUTABLE)
    }
}
