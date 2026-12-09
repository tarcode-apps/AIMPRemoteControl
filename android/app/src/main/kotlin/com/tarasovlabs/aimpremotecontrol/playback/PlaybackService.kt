package com.tarasovlabs.aimpremotecontrol.playback

import android.os.Bundle
import android.os.SystemClock
import android.util.Log
import androidx.annotation.OptIn
import androidx.media3.common.util.UnstableApi
import androidx.media3.session.CacheBitmapLoader
import androidx.media3.session.CommandButton
import androidx.media3.session.DefaultMediaNotificationProvider
import androidx.media3.session.MediaSession
import androidx.media3.session.MediaSessionService
import androidx.media3.session.SessionCommand
import androidx.media3.session.SessionError
import androidx.media3.session.SessionResult
import com.google.common.util.concurrent.Futures
import com.google.common.util.concurrent.ListenableFuture
import com.tarasovlabs.aimpremotecontrol.App
import com.tarasovlabs.aimpremotecontrol.R
import com.tarasovlabs.aimpremotecontrol.calls.SoundCalls
import com.tarasovlabs.aimpremotecontrol.launcherIntent
import com.tarasovlabs.aimpremotecontrol.player.PlayerConnection
import java.io.IOException
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.Job
import kotlinx.coroutines.MainScope
import kotlinx.coroutines.cancel
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.combine
import kotlinx.coroutines.flow.distinctUntilChanged
import kotlinx.coroutines.flow.flatMapLatest
import kotlinx.coroutines.flow.flowOf
import kotlinx.coroutines.flow.map
import kotlinx.coroutines.launch

private const val Tag = "PlaybackService"

private val Disconnect = SessionCommand("disconnect", Bundle.EMPTY)
private val ToggleFavorite = SessionCommand("toggleFavorite", Bundle.EMPTY)

/**
 * The media session of the connected player. Media3 builds the notification from it and keeps the service
 * in the foreground while the player plays and for some minutes after: for that long the system leaves the
 * app its network out of sight, and the session follows the player.
 *
 * The service owns neither the player nor its connection: it shows what [App.connected] has, and is there
 * for as long as something is bound to it or it is in the foreground.
 */
@OptIn(UnstableApi::class)
class PlaybackService : MediaSessionService() {
    private val scope = MainScope()
    private lateinit var player: RemotePlayer
    private lateinit var session: MediaSession
    private lateinit var sound: SoundCalls
    private lateinit var disconnect: CommandButton
    private var toggling: Job? = null

    override fun onCreate() {
        super.onCreate()
        val app = application as App
        val connected = app.connected
        val connection = connected.connection
        val noCover = noCoverImage(this)
        player = RemotePlayer(mainLooper, noCover, scope)
        disconnect = CommandButton.Builder(CommandButton.ICON_UNDEFINED)
            .setCustomIconResId(R.drawable.ic_close)
            .setDisplayName(getString(R.string.notification_disconnect))
            .setSessionCommand(Disconnect)
            .build()
        val builder = MediaSession.Builder(this, player)
            .setBitmapLoader(CacheBitmapLoader(CoverLoader(connection, noCover, scope)))
            .setCallback(SessionCallback())
            .setMediaButtonPreferences(listOf(disconnect))
        launcherIntent()?.let(builder::setSessionActivity)
        session = builder.build()
        setMediaNotificationProvider(
            DefaultMediaNotificationProvider.Builder(this).build().apply { setSmallIcon(R.drawable.ic_app_symbol) }
        )
        setListener(object : Listener {
            // The player began to play with the app out of sight and out of the foreground.
            override fun onForegroundServiceStartNotAllowedException() {
                Log.w(Tag, "the system lets the service into the foreground no more")
            }
        })

        // The calls of messengers, which the telephony knows nothing of, are heard while the service is there.
        sound = SoundCalls(this, (application as App).calls)
        sound.start()

        val stopped = getString(R.string.player_stopped)
        scope.launch { connection.nowPlaying(connected.name, stopped).collect { player.told = it } }
        // The heart, while the player is on a track: filled where it is a favorite.
        scope.launch {
            connected.trackIsFavorite(app.playerData).collect { session.setMediaButtonPreferences(buttons(it)) }
        }
        scope.launch {
            connection.collect {
                player.connection = it
                // Media3 starts the service as the player begins to play and never stops it. With no player
                // connected it has nothing to show: it ends, once nothing is bound to it. So does one the
                // system starts anew after it ended the app. The pause Media3 sends on the way goes nowhere:
                // the player the app has left goes on as it was.
                if (it == null) pauseAllPlayersAndStopSelf()
            }
        }
    }

    override fun onGetSession(controllerInfo: MediaSession.ControllerInfo): MediaSession = session

    private fun buttons(favorite: Boolean?): List<CommandButton> = listOfNotNull(
        favorite?.let {
            val name = if (it) R.string.notification_favorite_remove else R.string.notification_favorite_add
            CommandButton.Builder(if (it) CommandButton.ICON_HEART_FILLED else CommandButton.ICON_HEART_UNFILLED)
                .setDisplayName(getString(name))
                .setSessionCommand(ToggleFavorite)
                .build()
        },
        disconnect
    )

    // One at a time: a press while the one before it still asks the player would do the same again, not undo it.
    private fun toggleFavorite() {
        if (toggling?.isActive == true) return
        val app = application as App
        toggling = scope.launch {
            try {
                app.connected.toggleFavorite(app.playerData)
                    ?.let { Log.w(Tag, "the favorites took no change: ${it.word}") }
            } catch (e: IOException) {
                Log.w(Tag, "the favorites were not changed: $e")
            } catch (e: SecurityException) {
                // The local network is behind a permission the user has taken back.
                Log.w(Tag, "the player cannot be reached: $e")
            }
        }
    }

    /**
     * The session's commands of its own: the button that adds the track to the favorites or takes it out, and the one
     * that leaves the player and closes the app.
     */
    private inner class SessionCallback : MediaSession.Callback {
        // For the system's controls and the notification's; another app does not close this one.
        override fun onConnect(
            session: MediaSession,
            controller: MediaSession.ControllerInfo
        ): MediaSession.ConnectionResult {
            val result = MediaSession.ConnectionResult.AcceptedResultBuilder(session, controller)
            if (controller.isTrusted) {
                result.setAvailableSessionCommands(
                    MediaSession.ConnectionResult.DEFAULT_SESSION_COMMANDS.buildUpon()
                        .add(Disconnect)
                        .add(ToggleFavorite)
                        .build()
                )
            }
            return result.build()
        }

        override fun onCustomCommand(
            session: MediaSession,
            controller: MediaSession.ControllerInfo,
            customCommand: SessionCommand,
            args: Bundle
        ): ListenableFuture<SessionResult> {
            when (customCommand) {
                ToggleFavorite -> toggleFavorite()
                // The notification goes with the player, and the service with it.
                Disconnect -> (application as App).close()
                else -> return Futures.immediateFuture(SessionResult(SessionError.ERROR_NOT_SUPPORTED))
            }
            return Futures.immediateFuture(SessionResult(SessionResult.RESULT_SUCCESS))
        }
    }

    override fun onDestroy() {
        sound.stop()
        scope.cancel()
        session.release()
        player.release()
        super.onDestroy()
    }
}

/** What the session shows of the player that is connected, whichever it is; nothing while none is. */
@kotlin.OptIn(ExperimentalCoroutinesApi::class)
private fun StateFlow<PlayerConnection?>.nowPlaying(name: StateFlow<String>, stopped: String): Flow<NowPlaying?> =
    flatMapLatest { connection ->
        if (connection == null) {
            flowOf(null)
        } else {
            // Whether the player is there, and no more of its status: what is shown of a lost player is
            // where it was when it was lost, not where it would be by each later word of the retries.
            val online = connection.status.map { it.online }.distinctUntilChanged()
            combine(connection.state, online, name) { state, online, name ->
                nowPlaying(state, online, name, stopped, SystemClock.elapsedRealtime())
            }
        }
    }
