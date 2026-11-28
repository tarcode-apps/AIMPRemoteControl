package com.tarasovlabs.aimpremotecontrol.calls

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.net.Uri
import com.tarasovlabs.aimpremotecontrol.App

/** The buttons of a call's notification of a player, and its putting away. */
class CallActionReceiver : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent) {
        val playerId = intent.data?.takeIf { it.scheme == Scheme }?.schemeSpecificPart ?: return
        val calls = (context.applicationContext as App).calls
        when (intent.action) {
            Restore -> {
                val pending = goAsync()
                calls.restore(playerId) { pending.finish() }
            }

            Forget -> calls.forget(playerId)
        }
    }

    companion object {
        const val Restore = "com.tarasovlabs.aimpremotecontrol.calls.RESTORE"
        const val Forget = "com.tarasovlabs.aimpremotecontrol.calls.FORGET"
        private const val Scheme = "player"

        fun playerData(playerId: String): Uri = Uri.fromParts(Scheme, playerId, null)
    }
}
