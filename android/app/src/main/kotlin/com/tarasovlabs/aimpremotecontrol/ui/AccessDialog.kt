package com.tarasovlabs.aimpremotecontrol.ui

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.material3.LinearProgressIndicator
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import com.tarasovlabs.aimpremotecontrol.R
import com.tarasovlabs.aimpremotecontrol.players.Player

/**
 * The device's request to be let in by [player], from when it is sent until it is answered: who allows it finds it
 * by the name and the address shown here. [onCancel] takes the request back, [onRetry] makes another after one
 * that came to nothing.
 */
@Composable
fun AccessDialog(player: Player, step: AccessStep, onRetry: () -> Unit, onCancel: () -> Unit) {
    val asked = step is AccessStep.Sending || step is AccessStep.Waiting
    AppDialog(
        title = stringResource(R.string.access_title),
        onDismiss = onCancel,
        // A touch beside the dialog is no wish to take the request back: the device is in a hand on its way to the
        // player's computer.
        dismissOnClickOutside = false,
        actions = {
            if (asked) {
                CapsButton(stringResource(R.string.access_cancel_request), onClick = onCancel)
            } else {
                CapsButton(stringResource(R.string.action_cancel), onClick = onCancel)
                CapsButton(stringResource(R.string.action_retry), onClick = onRetry)
            }
        }
    ) {
        Column(modifier = Modifier.padding(top = 8.dp), verticalArrangement = Arrangement.spacedBy(16.dp)) {
            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(14.dp)) {
                IconTile(player.icon.drawable, size = 44.dp, active = false)
                Column {
                    Text(
                        player.title,
                        style = MaterialTheme.typography.titleMedium,
                        maxLines = 1,
                        overflow = TextOverflow.Ellipsis
                    )
                    Text(
                        player.address,
                        style = MaterialTheme.typography.bodyMedium,
                        color = MaterialTheme.colorScheme.onSurfaceVariant,
                        maxLines = 1,
                        overflow = TextOverflow.Ellipsis
                    )
                }
            }
            // The line is there at every step, so that the dialog keeps its height as the steps change.
            Box(modifier = Modifier.fillMaxWidth().height(2.dp)) {
                if (asked) LinearProgressIndicator(modifier = Modifier.fillMaxWidth())
            }
            Text(
                stringResource(
                    when (step) {
                        AccessStep.Sending -> R.string.access_sending
                        is AccessStep.Waiting ->
                            if (step.hasManagers) R.string.access_allow_at_player_or_device else R.string.access_allow_at_player

                        AccessStep.Declined -> R.string.access_declined
                        AccessStep.Expired -> R.string.access_expired
                        AccessStep.Failed -> R.string.player_unreachable
                    }
                ),
                modifier = Modifier.semantics { liveRegion = LiveRegionMode.Polite }
            )
            if (step is AccessStep.Waiting) {
                Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                    Fact(stringResource(R.string.access_device_name), step.name)
                    Fact(
                        stringResource(R.string.access_device_address),
                        if (step.host == null) {
                            step.address
                        } else {
                            stringResource(R.string.access_address_via, step.address, step.host)
                        }
                    )
                }
            }
        }
    }
}

@Composable
private fun Fact(name: String, value: String) {
    Column {
        Text(name, style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
        Text(value, style = MaterialTheme.typography.bodyLarge)
    }
}
