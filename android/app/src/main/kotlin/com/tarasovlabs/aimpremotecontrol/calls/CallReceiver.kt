package com.tarasovlabs.aimpremotecontrol.calls

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.telephony.TelephonyManager
import com.tarasovlabs.aimpremotecontrol.App

/**
 * The calls of the phone, the app closed too: the system wakes the app for each change of the call state,
 * once the user has let it read the phone's state. Ringing and talking are a call alike, outgoing ones too.
 */
class CallReceiver : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent) {
        if (intent.action != TelephonyManager.ACTION_PHONE_STATE_CHANGED) return
        val state = intent.getStringExtra(TelephonyManager.EXTRA_STATE) ?: return
        val call = state != TelephonyManager.EXTRA_STATE_IDLE
        val pending = goAsync()
        (context.applicationContext as App).calls.tell(CallSource.Telephony, call) { pending.finish() }
    }
}
