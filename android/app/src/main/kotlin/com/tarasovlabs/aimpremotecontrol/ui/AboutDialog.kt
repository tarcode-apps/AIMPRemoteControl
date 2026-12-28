package com.tarasovlabs.aimpremotecontrol.ui

import androidx.annotation.DrawableRes
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.unit.dp
import androidx.core.net.toUri
import com.tarasovlabs.aimpremotecontrol.R

private const val SourcePage = "https://github.com/tarcode-apps/AIMPRemoteControl"

/** The app's version, and where its source and the licenses of what it is made of are. */
@Composable
fun AboutDialog(onLicenses: () -> Unit, onClose: () -> Unit) {
    val context = LocalContext.current
    val version = remember { context.packageManager.getPackageInfo(context.packageName, 0).versionName }
    AppDialog(
        title = stringResource(R.string.app_name),
        onDismiss = onClose,
        actions = { CapsButton(stringResource(R.string.action_close), onClick = onClose) }
    ) {
        Row(modifier = RowSize, verticalAlignment = Alignment.CenterVertically) {
            Text(stringResource(R.string.about_version), modifier = Modifier.weight(1f))
            Text(version.orEmpty(), color = MaterialTheme.colorScheme.onSurfaceVariant)
        }
        LinkRow(stringResource(R.string.about_source), R.drawable.ic_open_in_new) {
            openOutside(context, SourcePage.toUri())
        }
        LinkRow(stringResource(R.string.about_licenses), R.drawable.ic_chevron_right, onLicenses)
    }
}

private val RowSize = Modifier
    .fillMaxWidth()
    .heightIn(min = 48.dp)

@Composable
private fun LinkRow(text: String, @DrawableRes icon: Int, onClick: () -> Unit) {
    Row(
        // What is pressed shows around the text, which stays in line with the rest.
        modifier = Modifier
            .bleed(RowBleed)
            .clip(PanelShape)
            .clickable(role = Role.Button, onClick = onClick)
            .padding(horizontal = RowBleed)
            .then(RowSize),
        verticalAlignment = Alignment.CenterVertically
    ) {
        Text(text, modifier = Modifier.weight(1f))
        Icon(
            painterResource(icon),
            contentDescription = null,
            modifier = Modifier.size(20.dp),
            tint = MaterialTheme.colorScheme.onSurfaceVariant
        )
    }
}

private val RowBleed = 8.dp
