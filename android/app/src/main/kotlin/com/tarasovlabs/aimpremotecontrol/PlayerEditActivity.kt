package com.tarasovlabs.aimpremotecontrol

import android.content.Context
import android.content.Intent
import android.os.Bundle
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.activity.enableEdgeToEdge
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.material3.Surface
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.produceState
import androidx.compose.runtime.remember
import androidx.compose.ui.Modifier
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.lifecycle.lifecycleScope
import com.tarasovlabs.aimpremotecontrol.network.HostForms
import com.tarasovlabs.aimpremotecontrol.network.hostForms
import com.tarasovlabs.aimpremotecontrol.players.Player
import com.tarasovlabs.aimpremotecontrol.ui.PlayerEditScreen
import com.tarasovlabs.aimpremotecontrol.ui.theme.AimpRemoteControlTheme
import kotlinx.coroutines.NonCancellable
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext

private const val EditedPlayer = "player"

/** Opens the settings of the kept player of [playerId], or of a new one when it is null. */
internal fun Context.playerSettings(playerId: String?): Intent =
    Intent(this, PlayerEditActivity::class.java).putExtra(EditedPlayer, playerId)

/**
 * The settings of a player, over the list of them. An activity of its own, so that the way to it and back is
 * the system's: Back is not taken here, and its gesture shows the list beneath as it is made (predictive back).
 */
class PlayerEditActivity : ComponentActivity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        enableEdgeToEdge()
        val app = application as App
        val store = app.players
        val playerId = intent.getStringExtra(EditedPlayer)
        setContent {
            AimpRemoteControlTheme {
                val players by store.players.collectAsStateWithLifecycle(initialValue = null)
                // A player deleted here is still the one shown as the screen leaves.
                val kept = remember { mutableStateOf<Player?>(null) }
                val saved = players ?: run {
                    Surface(modifier = Modifier.fillMaxSize()) { }
                    return@AimpRemoteControlTheme
                }
                val player = saved.firstOrNull { it.id == playerId }?.also { kept.value = it } ?: kept.value
                // The player was deleted before its settings opened.
                if (playerId != null && player == null) {
                    LaunchedEffect(Unit) { finish() }
                    return@AimpRemoteControlTheme
                }
                // A certificate is for a name: an address of HTTPS has no other form to offer.
                val host = player?.takeIf { !it.https }?.host
                val forms by produceState<HostForms?>(null, host) { value = host?.let { hostForms(it) } }
                PlayerEditScreen(
                    player = player,
                    hostForms = forms,
                    onSave = { leaveAfter { store.save(it) } },
                    onDelete = { leaveAfter { playerId?.let { app.forgetPlayer(it) } } },
                    onClose = ::finish
                )
            }
        }
    }

    // The change is not cut short by the activity that goes.
    private fun leaveAfter(change: suspend () -> Unit) {
        lifecycleScope.launch {
            withContext(NonCancellable) { change() }
            finish()
        }
    }
}
