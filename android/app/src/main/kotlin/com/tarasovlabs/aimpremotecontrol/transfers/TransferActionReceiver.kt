package com.tarasovlabs.aimpremotecontrol.transfers

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.net.Uri
import com.tarasovlabs.aimpremotecontrol.App

/**
 * The buttons of a transfer's notification: the one that cancels it, and the one that runs it again at once; and
 * the putting away of the notification of one that waits, which cancels it too.
 */
class TransferActionReceiver : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent) {
        val transfer = Transfer.decoded(intent.getStringExtra(Transfer.Key)) ?: return
        val transfers = (context.applicationContext as App).transfers
        when (intent.action) {
            Cancel -> transfers.cancel(transfer)
            Resume -> transfers.resume(transfer)
        }
    }

    companion object {
        const val Cancel = "com.tarasovlabs.aimpremotecontrol.transfers.CANCEL"
        const val Resume = "com.tarasovlabs.aimpremotecontrol.transfers.RESUME"
        private const val Scheme = "transfer"

        // The transfer in the data as well: the system tells two buttons by their data, and never by their extras.
        fun transferData(id: Int): Uri = Uri.fromParts(Scheme, id.toString(), null)
    }
}
