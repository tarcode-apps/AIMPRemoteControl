package com.tarasovlabs.aimpremotecontrol.transfers

import android.app.NotificationManager
import android.app.job.JobParameters
import android.app.job.JobService
import android.os.Build
import com.tarasovlabs.aimpremotecontrol.App
import java.util.concurrent.ConcurrentHashMap
import kotlinx.coroutines.Job
import kotlinx.coroutines.MainScope
import kotlinx.coroutines.cancel
import kotlinx.coroutines.launch

/** The system's job of a transfer ([Transfers]): one run of it, from where the one before stopped. */
class TransferJob : JobService() {
    private val scope = MainScope()
    private val runs = ConcurrentHashMap<Int, Job>()

    override fun onStartJob(params: JobParameters): Boolean {
        val transfers = (application as App).transfers
        val transfer = Transfer.of(params.extras) ?: return false
        val shown = transfers.begun(transfer)
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.UPSIDE_DOWN_CAKE && params.isUserInitiatedJob) {
            // Left as it is once the job is over: it tells then how it went.
            setNotification(params, transfer.id, shown, JOB_END_NOTIFICATION_POLICY_DETACH)
        } else {
            getSystemService(NotificationManager::class.java).notify(transfer.id, shown)
        }
        runs[transfer.id] = scope.launch {
            // One that waits for its player runs again later, as the system's backoff has it.
            val again = transfers.run(transfer)
            runs.remove(transfer.id)
            jobFinished(params, again)
        }
        return true
    }

    override fun onStopJob(params: JobParameters): Boolean {
        runs.remove(params.jobId)?.cancel()
        val transfer = Transfer.of(params.extras) ?: return false
        // From among the running apps, where the system shows a transfer of the user's.
        val (byUser, unconnected) = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
            val reason = params.stopReason
            (reason == JobParameters.STOP_REASON_USER) to (reason == JobParameters.STOP_REASON_CONSTRAINT_CONNECTIVITY)
        } else {
            false to false
        }
        return (application as App).transfers.stopped(transfer, byUser, unconnected)
    }

    // Nothing to do: each socket of a transfer finds its network as it connects (LocalNetworks).
    override fun onNetworkChanged(params: JobParameters) = Unit

    override fun onDestroy() {
        scope.cancel()
        super.onDestroy()
    }
}
