package com.tarasovlabs.aimpremotecontrol.ui

import android.app.Activity
import android.content.Context
import android.content.pm.PackageManager
import android.os.Build
import androidx.activity.compose.LocalActivity
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.ActivityResultLauncher
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.runtime.Composable
import androidx.compose.runtime.Stable
import androidx.compose.runtime.mutableStateMapOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.snapshotFlow
import androidx.compose.ui.platform.LocalContext
import androidx.core.content.ContextCompat
import androidx.core.content.PermissionChecker
import androidx.lifecycle.compose.LifecycleResumeEffect
import kotlinx.coroutines.flow.first

/**
 * What the app asks the user for while it runs. A system before [since] has no such permission, and gives it; so
 * does one after [until], which asks for none.
 */
enum class AppPermission(val permission: String, val since: Int, val until: Int = Int.MAX_VALUE) {
    /** The players, which are in the local network. */
    LocalNetwork("android.permission.ACCESS_LOCAL_NETWORK", 37),

    /** The phone's calls, for the players' actions during one. */
    PhoneState("android.permission.READ_PHONE_STATE", Build.VERSION_CODES.BASE),

    /**
     * The app's own notifications: of the players a call changed, with the button that undoes the change, of the
     * transfers, and of the devices that wait to be let in by the connected player.
     */
    Notifications("android.permission.POST_NOTIFICATIONS", Build.VERSION_CODES.TIRAMISU),

    /** The downloads folder, before Android 10 gave each app its own downloads. */
    Storage("android.permission.WRITE_EXTERNAL_STORAGE", Build.VERSION_CODES.BASE, Build.VERSION_CODES.P);

    internal val exists: Boolean get() = Build.VERSION.SDK_INT in since..until
}

// One for the whole app: a card under a sheet tells what the sheet tells, and nothing tells of a refusal while
// the system asks. A permission is missing until a screen has looked.
private val allowedNow = mutableStateMapOf<AppPermission, Boolean>()
private val askingNow = mutableStateOf(emptySet<AppPermission>())

/** The permissions of the app as they are now, and the asking for them. */
@Stable
class Permissions internal constructor(
    private val context: Context,
    private val activity: Activity?,
    private val launcher: ActivityResultLauncher<Array<String>>
) {
    fun allowed(permission: AppPermission): Boolean = allowedNow[permission] ?: granted(context, permission)

    /** Not given, and the system is not asking for it: known only once the user has answered. */
    fun refused(permission: AppPermission): Boolean =
        allowedNow[permission] == false && permission !in askingNow.value

    /** The system asks the user for those of [permissions] that are not given yet, where it can. */
    fun ask(vararg permissions: AppPermission) {
        val asked = permissions.filter { it.exists && !granted(context, it) && !opRefused(it) }
        if (asked.isEmpty()) return
        askingNow.value += asked
        launcher.launch(asked.map { it.permission }.toTypedArray())
    }

    /** Waits until the system no longer asks the user for any permission. */
    suspend fun answered() {
        snapshotFlow { askingNow.value.isEmpty() }.first { it }
    }

    /** From a notice of its refusal: asks again, or opens the settings where the system cannot ask. */
    fun request(permission: AppPermission) {
        // Refused for good, the system no longer asks: the way is through its settings.
        val canAsk = activity?.shouldShowRequestPermissionRationale(permission.permission) == true
        if (canAsk && !opRefused(permission)) ask(permission) else openAppSettings(context)
    }

    // Granted with its app op refused, the system answers a request with "granted" and asks nothing.
    private fun opRefused(permission: AppPermission): Boolean =
        ContextCompat.checkSelfPermission(context, permission.permission) == PackageManager.PERMISSION_GRANTED &&
            !granted(context, permission)
}

/** The permissions, looked at again as the screen comes back: the settings may have changed them meanwhile. */
@Composable
fun rememberPermissions(): Permissions {
    val context = LocalContext.current
    val activity = LocalActivity.current
    // What the system answers is not taken for the permissions: see granted.
    val launcher = rememberLauncherForActivityResult(ActivityResultContracts.RequestMultiplePermissions()) {
        look(context)
        askingNow.value = emptySet()
    }
    LifecycleResumeEffect(Unit) {
        look(context)
        onPauseOrDispose { }
    }
    return remember(launcher) { Permissions(context, activity, launcher) }
}

private fun look(context: Context) {
    for (permission in AppPermission.entries) allowedNow[permission] = granted(context, permission)
}

// The permission and its app op both: OxygenOS 11 takes a permission back by the app op alone, and leaves it
// granted.
private fun granted(context: Context, permission: AppPermission): Boolean =
    !permission.exists ||
        PermissionChecker.checkSelfPermission(context, permission.permission) == PermissionChecker.PERMISSION_GRANTED
