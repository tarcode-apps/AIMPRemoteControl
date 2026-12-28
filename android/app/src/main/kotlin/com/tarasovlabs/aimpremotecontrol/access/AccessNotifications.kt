package com.tarasovlabs.aimpremotecontrol.access

import android.app.Activity
import android.app.Application
import android.app.NotificationChannel
import android.app.NotificationManager
import android.content.Context
import android.os.Bundle
import androidx.core.app.NotificationCompat
import com.tarasovlabs.aimpremotecontrol.R
import com.tarasovlabs.aimpremotecontrol.notificationBuilder
import com.tarasovlabs.aimpremotecontrol.player.PlayerConnection
import com.tarasovlabs.aimpremotecontrol.player.WaitingRequest
import com.tarasovlabs.aimpremotecontrol.showingRequest
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.combine

private const val ChannelId = "access_requests"
private const val TagPrefix = "access:"

// With a tag of its own each, as the notifications of the calls have.
private const val NotificationId = 1

/**
 * The system's notifications of the devices that wait to be let in by the connected player, one for each, for as
 * long as the app is connected to it: the player tells of them only a device that may manage its connections, and
 * nothing while its own setting to tell of them is off. A tap opens the player on the request. A notification
 * goes as its request goes, and all of them as the player is left. Without the user's leave to notify, the system
 * shows none; the requests that wait when the leave is given are told of then.
 */
class AccessNotifications(private val context: Context) {
    private val notifications = context.getSystemService(NotificationManager::class.java)

    // The requests told of, by their ids: a list told again, as the stream opens anew, is no news.
    private val shown = HashSet<String>()

    // The times a screen of the app came back before the user, who may have let the app notify meanwhile: at the
    // system's question, which covers the screen, or in the system's settings.
    private val returns = MutableStateFlow(0)

    init {
        val channel = NotificationChannel(
            ChannelId,
            context.getString(R.string.access_channel),
            NotificationManager.IMPORTANCE_DEFAULT
        )
        channel.description = context.getString(R.string.access_channel_description)
        notifications.createNotificationChannel(channel)
        // Those of a process that the system ended: nothing of this one would take them away.
        for (left in notifications.activeNotifications) {
            if (left.tag?.startsWith(TagPrefix) == true) notifications.cancel(left.tag, left.id)
        }
        (context.applicationContext as Application).registerActivityLifecycleCallbacks(Returns(returns))
    }

    /**
     * Tells of the requests [connection] hears of, the connection to the player of [playerId] whose name the user
     * knows it by is [playerName], until the caller is cancelled. One follow at a time.
     */
    suspend fun follow(playerId: String, playerName: String, connection: PlayerConnection) {
        try {
            combine(connection.waitingRequests, returns) { requests, _ -> requests.orEmpty() }
                .collect { requests -> show(playerId, playerName, requests) }
        } finally {
            for (id in shown) notifications.cancel(TagPrefix + id, NotificationId)
            shown.clear()
        }
    }

    private fun show(playerId: String, playerName: String, requests: List<WaitingRequest>) {
        val waiting = requests.associateBy { it.id }
        for (gone in shown - waiting.keys) notifications.cancel(TagPrefix + gone, NotificationId)
        shown.retainAll(waiting.keys)
        // Not let to notify, the app has told of nothing: a request counted as told of would stay untold for good.
        if (!notifications.areNotificationsEnabled()) return
        for (request in requests) {
            if (!shown.add(request.id)) continue
            val address = if (request.host == null) {
                request.address
            } else {
                context.getString(R.string.access_address_via, request.address, request.host)
            }
            val text = "${request.name} · $address"
            val notification = context.notificationBuilder(ChannelId)
                .setSmallIcon(R.drawable.ic_app_symbol)
                .setContentTitle(context.getString(R.string.access_request_title))
                .setContentText(text)
                .setStyle(NotificationCompat.BigTextStyle().bigText(text))
                .setSubText(playerName)
                .setCategory(NotificationCompat.CATEGORY_STATUS)
                .setContentIntent(context.showingRequest(playerId, request.id))
                .setAutoCancel(true)
                .build()
            notifications.notify(TagPrefix + request.id, NotificationId, notification)
        }
    }
}

private class Returns(private val count: MutableStateFlow<Int>) : Application.ActivityLifecycleCallbacks {
    override fun onActivityResumed(activity: Activity) {
        count.value++
    }

    override fun onActivityCreated(activity: Activity, savedInstanceState: Bundle?) {}
    override fun onActivityStarted(activity: Activity) {}
    override fun onActivityPaused(activity: Activity) {}
    override fun onActivityStopped(activity: Activity) {}
    override fun onActivitySaveInstanceState(activity: Activity, outState: Bundle) {}
    override fun onActivityDestroyed(activity: Activity) {}
}
