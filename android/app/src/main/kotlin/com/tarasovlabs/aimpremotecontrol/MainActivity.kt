package com.tarasovlabs.aimpremotecontrol

import android.app.PendingIntent
import android.content.ContentResolver
import android.content.Context
import android.content.Intent
import android.net.Uri
import android.os.Bundle
import android.util.Log
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.activity.enableEdgeToEdge
import androidx.activity.viewModels
import androidx.core.content.IntentCompat
import androidx.lifecycle.lifecycleScope
import com.tarasovlabs.aimpremotecontrol.bridge.MaxPlaylistId
import com.tarasovlabs.aimpremotecontrol.bridge.Shown
import com.tarasovlabs.aimpremotecontrol.ui.AppRoot
import com.tarasovlabs.aimpremotecontrol.ui.PlayersViewModel
import com.tarasovlabs.aimpremotecontrol.ui.theme.AimpRemoteControlTheme
import kotlinx.coroutines.launch

private const val Tag = "MainActivity"

private const val ShowPlaylist = "com.tarasovlabs.aimpremotecontrol.SHOW_PLAYLIST"
private const val ShowRequest = "com.tarasovlabs.aimpremotecontrol.SHOW_REQUEST"
private const val PlayerExtra = "player"
private const val PlaylistExtra = "playlist"
private const val RequestExtra = "request"

// The ids of the requests are the player's, of 16 characters.
private const val MaxRequestId = 64

/**
 * Opens the app on [playlistId] of the player of [playerId], connecting it where another one or none is; one for each
 * [request]. The activity is open to other apps, which do not know the ids of the players: those are the app's own.
 */
internal fun Context.showingPlaylist(playerId: String, playlistId: String, request: Int): PendingIntent {
    val intent = Intent(ShowPlaylist)
        .setClass(this, MainActivity::class.java)
        .putExtra(PlayerExtra, playerId)
        .putExtra(PlaylistExtra, playlistId)
        .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
    return PendingIntent.getActivity(this, request, intent, PendingIntent.FLAG_IMMUTABLE)
}

/**
 * Opens the app on the request of [requestId], of a device that waits to be let in by the player of [playerId],
 * connecting it where another one or none is.
 */
internal fun Context.showingRequest(playerId: String, requestId: String): PendingIntent {
    val intent = Intent(ShowRequest)
        .setClass(this, MainActivity::class.java)
        .putExtra(PlayerExtra, playerId)
        .putExtra(RequestExtra, requestId)
        .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
    // One for each request: the system takes two of one action for the same whatever their extras, unless their
    // request codes differ.
    return PendingIntent.getActivity(
        this,
        requestId.hashCode(),
        intent,
        PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT
    )
}

class MainActivity : ComponentActivity() {
    // The one the screens have: the activity's.
    private val players: PlayersViewModel by viewModels { PlayersViewModel.Factory }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        enableEdgeToEdge()
        setContent {
            AimpRemoteControlTheme {
                AppRoot()
            }
        }
        // Out of sight as well. The app stays among the recent ones, as after Back, and starts anew from there.
        lifecycleScope.launch { (application as App).closing.collect { finish() } }
        // Not again as the activity is made anew from what it kept.
        if (savedInstanceState == null) take(intent)
    }

    // Back past the app's first screen ends here, on every version: the system sends the task to the back by itself
    // only from Android 12 on and only where the launcher started this very activity, which it never does
    // (LauncherActivity). The activity is not finished, so that the page of a connected player, or the list of them
    // as it was, is there when the user comes back.
    override fun finishAfterTransition() {
        moveTaskToBack(true)
    }

    // The one activity of its kind (singleTask) gets what another app shares here, and what a notification opens.
    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        take(intent)
    }

    private fun take(intent: Intent) {
        // Not what the app is opened with once more from among the recent ones: it was done then. Files shared were
        // shared with a screen that is gone, and the grant of them with it.
        if (intent.flags and Intent.FLAG_ACTIVITY_LAUNCHED_FROM_HISTORY != 0) return
        when (intent.action) {
            Intent.ACTION_SEND ->
                share(listOfNotNull(IntentCompat.getParcelableExtra(intent, Intent.EXTRA_STREAM, Uri::class.java)))

            Intent.ACTION_SEND_MULTIPLE ->
                share(IntentCompat.getParcelableArrayListExtra(intent, Intent.EXTRA_STREAM, Uri::class.java).orEmpty())

            ShowPlaylist -> {
                val playerId = intent.getStringExtra(PlayerExtra) ?: return
                val playlistId = intent.getStringExtra(PlaylistExtra)?.takeIf { it.length in 1..MaxPlaylistId } ?: return
                players.show(playerId, Shown.Playlist(playlistId))
            }

            ShowRequest -> {
                val playerId = intent.getStringExtra(PlayerExtra) ?: return
                val requestId = intent.getStringExtra(RequestExtra)?.takeIf { it.length in 1..MaxRequestId } ?: return
                players.show(playerId, Shown.Connections(requestId))
            }
        }
    }

    /** Keeps the files another app shares, for the player's page to ask where they go. */
    private fun share(sent: List<Uri>) {
        val files = sent.filter { it.isOthers() }
        if (files.size < sent.size) Log.w(Tag, "shared files that are not another app's documents: ${sent - files}")
        if (files.isEmpty()) return
        // The grant of them is this activity's, for as long as it is there.
        lifecycleScope.launch { (application as App).transfers.uploads.share(files) }
    }

    // A document of another app: one that names a file of this app's would have the app send its own to the player.
    // The authority may name a user of the device before itself (`10@media`).
    private fun Uri.isOthers(): Boolean = scheme == ContentResolver.SCHEME_CONTENT &&
        authority?.substringAfterLast('@')?.let { packageManager.resolveContentProvider(it, 0)?.packageName } !=
        packageName
}
