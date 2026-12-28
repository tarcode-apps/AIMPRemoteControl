package com.tarasovlabs.aimpremotecontrol.ui

import androidx.annotation.DrawableRes
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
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
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.core.net.toUri
import com.tarasovlabs.aimpremotecontrol.R

private const val SourcePage = "https://github.com/tarcode-apps/AIMPRemoteControl"

/**
 * The app's version, and where its source and the licenses of what it is made of are, laid out as the web client
 * tells of a player (`PlayerCard.tsx`).
 */
@Composable
fun AboutDialog(onLicenses: () -> Unit, onClose: () -> Unit) {
    val context = LocalContext.current
    val version = remember { context.packageManager.getPackageInfo(context.packageName, 0).versionName }
    AppDialog(
        title = stringResource(R.string.app_name),
        icon = R.drawable.ic_app_symbol,
        onDismiss = onClose,
        actions = { CapsButton(stringResource(R.string.action_close), onClick = onClose) }
    ) {
        Fact(R.drawable.ic_info, stringResource(R.string.about_version), version.orEmpty())
        LinkFact(R.drawable.ic_code, stringResource(R.string.about_source), "GitHub", R.drawable.ic_open_in_new) {
            openOutside(context, SourcePage.toUri())
        }
        LinkFact(
            R.drawable.ic_license,
            stringResource(R.string.about_licenses),
            stringResource(R.string.about_libraries),
            R.drawable.ic_chevron_right,
            onLicenses
        )
    }
}

/** A row of the dialog: an icon, and a [term] over its [value]. */
@Composable
private fun Fact(
    @DrawableRes icon: Int,
    term: String,
    value: String,
    modifier: Modifier = Modifier,
    end: @Composable () -> Unit = {}
) {
    Row(
        modifier = modifier
            .fillMaxWidth()
            .semantics(mergeDescendants = true) {}
            .padding(vertical = 8.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(DialogIconGap)
    ) {
        // Under the middle of the title's icon, so that the text starts where the title does.
        Box(modifier = Modifier.width(DialogIconSize), contentAlignment = Alignment.Center) {
            FactIcon(icon)
        }
        Column(modifier = Modifier.weight(1f)) {
            Text(
                term,
                color = MaterialTheme.colorScheme.onSurfaceVariant,
                fontSize = 13.sp,
                lineHeight = 18.sp
            )
            Text(value, style = MaterialTheme.typography.bodyLarge)
        }
        end()
    }
}

/** A [Fact] that opens what it tells of; [endIcon] shows where. */
@Composable
private fun LinkFact(
    @DrawableRes icon: Int,
    term: String,
    value: String,
    @DrawableRes endIcon: Int,
    onClick: () -> Unit
) {
    Fact(
        icon,
        term,
        value,
        // What is pressed shows around the row, whose text stays in line with the rest.
        modifier = Modifier
            .bleed(RowBleed)
            .clip(PanelShape)
            .clickable(role = Role.Button, onClick = onClick)
            .padding(horizontal = RowBleed)
    ) {
        FactIcon(endIcon)
    }
}

@Composable
private fun FactIcon(@DrawableRes icon: Int) {
    Icon(
        painterResource(icon),
        contentDescription = null,
        modifier = Modifier.size(24.dp),
        tint = MaterialTheme.colorScheme.onSurfaceVariant
    )
}

private val RowBleed = 8.dp
