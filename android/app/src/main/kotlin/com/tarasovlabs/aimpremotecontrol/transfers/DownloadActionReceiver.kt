package com.tarasovlabs.aimpremotecontrol.transfers

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.net.Uri
import com.tarasovlabs.aimpremotecontrol.App

/**
 * The buttons of a download's notification: the one that cancels it, and the one that runs it again at once; and
 * the putting away of the notification of one that waits, which cancels it too.
 */
class DownloadActionReceiver : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent) {
        val download = Download.decoded(intent.getStringExtra(Download.Key)) ?: return
        val downloads = (context.applicationContext as App).downloads
        when (intent.action) {
            Cancel -> downloads.cancel(download)
            Resume -> downloads.resume(download)
        }
    }

    companion object {
        const val Cancel = "com.tarasovlabs.aimpremotecontrol.transfers.CANCEL"
        const val Resume = "com.tarasovlabs.aimpremotecontrol.transfers.RESUME"
        private const val Scheme = "download"

        // The download in the data as well: the system tells two buttons by their data, and never by their extras.
        fun downloadData(id: Int): Uri = Uri.fromParts(Scheme, id.toString(), null)
    }
}
