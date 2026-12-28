package com.tarasovlabs.aimpremotecontrol.ui

import android.content.ActivityNotFoundException
import android.content.Context
import android.content.Intent
import android.net.Uri
import android.provider.Settings
import android.util.Log
import androidx.annotation.DrawableRes
import androidx.compose.animation.animateColorAsState
import androidx.compose.animation.core.animateDpAsState
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.DropdownMenu
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.IconButtonDefaults
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalConfiguration
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.text.LinkAnnotation
import androidx.compose.ui.text.SpanStyle
import androidx.compose.ui.text.TextLinkStyles
import androidx.compose.ui.text.buildAnnotatedString
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextDecoration
import androidx.compose.ui.text.withLink
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.IntOffset
import androidx.compose.ui.unit.dp
import com.tarasovlabs.aimpremotecontrol.R

private const val Tag = "Controls"

/** The corners of a dialog, of a card, and of what is pressed inside a card. */
internal val PanelShape = RoundedCornerShape(12.dp)

/** The app's page of the system settings, where the user gives what the system no longer asks for. */
internal fun openAppSettings(context: Context) {
    val page = Uri.fromParts("package", context.packageName, null)
    context.startActivity(Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, page))
}

/** Opens a link in the browser. Only an address of the web: a page starts nothing else on the device. */
internal fun openOutside(context: Context, link: Uri) {
    if (link.scheme != "http" && link.scheme != "https") return
    try {
        context.startActivity(Intent(Intent.ACTION_VIEW, link).addCategory(Intent.CATEGORY_BROWSABLE))
    } catch (e: ActivityNotFoundException) {
        Log.w(Tag, "nothing on the device opens a link: ${e.message}")
    }
}

/** A link in the text rather than a button: it leaves the app. */
@Composable
internal fun TextLink(text: String, url: String, modifier: Modifier = Modifier) {
    val style = TextLinkStyles(
        style = SpanStyle(color = MaterialTheme.colorScheme.primary, textDecoration = TextDecoration.Underline)
    )
    Text(
        buildAnnotatedString { withLink(LinkAnnotation.Url(url, style)) { append(text) } },
        modifier = modifier,
        style = MaterialTheme.typography.labelLarge
    )
}

@Composable
internal fun BackButton(onClick: () -> Unit) {
    IconButton(onClick = onClick) {
        Icon(painterResource(R.drawable.ic_arrow_back), contentDescription = stringResource(R.string.action_back))
    }
}

internal class MenuAction(val text: String, @param:DrawableRes val icon: Int, val onChoose: () -> Unit)

/** The button of three dots, which [description] names, and the menu it opens. */
@Composable
internal fun MoreMenu(description: String, actions: List<MenuAction>) {
    var open by remember { mutableStateOf(false) }
    val tint = MaterialTheme.colorScheme.onSurfaceVariant

    Box {
        // While its menu is open the button looks hovered, as in the web client.
        IconButton(
            onClick = { open = true },
            colors = IconButtonDefaults.iconButtonColors(
                containerColor = if (open) tint.copy(alpha = 0.08f) else Color.Transparent
            )
        ) {
            Icon(painterResource(R.drawable.ic_more_vert), contentDescription = description, tint = tint)
        }
        DropdownMenu(expanded = open, onDismissRequest = { open = false }) {
            for (action in actions) {
                DropdownMenuItem(
                    text = { Text(action.text) },
                    leadingIcon = { Icon(painterResource(action.icon), contentDescription = null) },
                    onClick = {
                        open = false
                        action.onChoose()
                    }
                )
            }
        }
    }
}

/** A button of text alone, in capitals and the accent colour as the web client has them (`TextButton.module.scss`). */
@Composable
fun CapsButton(
    text: String,
    onClick: () -> Unit,
    modifier: Modifier = Modifier,
    enabled: Boolean = true,
    color: Color = MaterialTheme.colorScheme.primary
) {
    TextButton(
        onClick = onClick,
        modifier = modifier.heightIn(min = 36.dp),
        enabled = enabled,
        shape = RoundedCornerShape(18.dp),
        colors = ButtonDefaults.textButtonColors(contentColor = color)
    ) {
        // By the rules of the language the text is in: capitals differ between languages.
        Text(
            text.uppercase(LocalConfiguration.current.locales[0]),
            fontWeight = FontWeight.SemiBold,
            maxLines = 1
        )
    }
}

/** The measures of a switch: its track, the thumb, and the room around the thumb. */
private class SwitchSize(val width: Dp, val height: Dp, val thumb: Dp) {
    val inset = (height - thumb) / 2
    val travel = width - thumb - inset * 2
}

// The system's size; the web client's, for a row of text as small as a card's.
private val StandardSwitch = SwitchSize(width = 52.dp, height = 32.dp, thumb = 24.dp)
private val CompactSwitch = SwitchSize(width = 36.dp, height = 22.dp, thumb = 16.dp)

/**
 * A switch as the web client draws it (`Switch.module.scss`), of the system's size unless [compact]. It only
 * shows the state: the row it stands in is pressed as a whole, and read out with its text.
 */
@Composable
fun AppSwitch(checked: Boolean, modifier: Modifier = Modifier, compact: Boolean = false) {
    val colors = MaterialTheme.colorScheme
    val measures = if (compact) CompactSwitch else StandardSwitch
    val track by animateColorAsState(if (checked) colors.primaryContainer else colors.outline)
    val shift = animateDpAsState(if (checked) measures.travel else 0.dp)
    Box(
        modifier = modifier
            .size(width = measures.width, height = measures.height)
            .background(track, CircleShape)
            .padding(measures.inset)
    ) {
        Box(
            modifier = Modifier
                // Read while placing: a frame of the move composes nothing.
                .offset { IntOffset(shift.value.roundToPx(), 0) }
                .size(measures.thumb)
                .background(Color.White, CircleShape)
        )
    }
}
