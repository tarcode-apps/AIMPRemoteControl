package com.tarasovlabs.aimpremotecontrol.ui

import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.material3.Surface
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.lifecycle.viewmodel.compose.viewModel
import com.tarasovlabs.aimpremotecontrol.licenses
import com.tarasovlabs.aimpremotecontrol.playback.PlaybackSession
import com.tarasovlabs.aimpremotecontrol.playerSettings
import com.tarasovlabs.aimpremotecontrol.players.Player

/**
 * The app's first screen. With a player connected the app is that player's: its web client is all there is,
 * until the user disconnects in it. With none connected there is the list of players, from which the settings
 * of one open over it (PlayerEditActivity).
 */
@Composable
fun AppRoot(viewModel: PlayersViewModel = viewModel(factory = PlayersViewModel.Factory)) {
    val context = LocalContext.current
    val players by viewModel.players.collectAsStateWithLifecycle()
    val connectedId by viewModel.connected.collectAsStateWithLifecycle()

    val saved: List<Player> = players ?: run {
        Surface(modifier = Modifier.fillMaxSize()) { }
        return
    }
    val connected = saved.firstOrNull { it.id == connectedId }

    if (connected != null) {
        PlaybackSession()
        PlayerWebView(
            player = connected,
            connection = viewModel.connection,
            shown = viewModel.pageShown,
            onShown = viewModel::shownOnPage,
            onDisconnect = viewModel::disconnect,
            onLeave = { viewModel.leave(connected.id) },
            onRequestAccess = { viewModel.requestAccess(connected.id) },
            onAccessRefused = { viewModel.accessRefused(connected.id) },
            onLoadFailed = { reason -> viewModel.loadFailed(connected.id, reason) }
        )
    } else {
        PlayersScreen(
            viewModel = viewModel,
            onEdit = { context.startActivity(context.playerSettings(it)) },
            onLicenses = { context.startActivity(context.licenses()) }
        )
    }
    // Over the list, or over the page of the player that is asked from there.
    val state by viewModel.uiState.collectAsStateWithLifecycle()
    state.access?.let { wait ->
        AccessDialog(
            player = wait.player,
            step = wait.step,
            onRetry = viewModel::retryAccess,
            onCancel = viewModel::cancelAccess
        )
    }
}
