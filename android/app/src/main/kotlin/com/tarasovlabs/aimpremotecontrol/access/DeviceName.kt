package com.tarasovlabs.aimpremotecontrol.access

import android.content.Context
import android.os.Build
import android.provider.Settings

// As long as a name the web client takes for a device.
private const val MaxLength = 64

/**
 * The name a player lists this device under: the one the user gave it in the system's settings, or its model.
 */
fun deviceName(context: Context): String {
    val given = Settings.Global.getString(context.contentResolver, Settings.Global.DEVICE_NAME)?.trim()
    return (given?.ifEmpty { null } ?: modelName(Build.MANUFACTURER, Build.MODEL)).take(MaxLength)
}

/** A model with its maker before it, where the model does not name the maker itself: "Google Pixel 8". */
internal fun modelName(manufacturer: String, model: String): String =
    if (model.startsWith(manufacturer, ignoreCase = true)) model else "$manufacturer $model".trim()
