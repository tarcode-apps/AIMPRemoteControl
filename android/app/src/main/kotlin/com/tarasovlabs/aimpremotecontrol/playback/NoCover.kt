package com.tarasovlabs.aimpremotecontrol.playback

import android.content.Context
import android.graphics.Bitmap
import android.graphics.Canvas
import android.graphics.Color
import androidx.core.content.ContextCompat
import androidx.core.graphics.createBitmap
import androidx.core.graphics.drawable.DrawableCompat
import com.tarasovlabs.aimpremotecontrol.R
import java.io.ByteArrayOutputStream

private const val Size = 512

// The web client's secondary text, in its dark theme.
private const val Sign = 0xFF9E9EA0.toInt()

// Of the side of the cover.
private const val SignShare = 0.4f

/**
 * The cover of a track that has none, and of a player that plays nothing: the app's sign on black, as an image
 * file. Black, as the player's own mobile app has it: the system's media card is dark, and a lock screen that
 * takes the cover for its background stays dark under the clock.
 */
fun noCoverImage(context: Context): ByteArray {
    val sign = checkNotNull(ContextCompat.getDrawable(context, R.drawable.ic_app_symbol)).mutate()
    DrawableCompat.setTint(sign, Sign)
    val bitmap = createBitmap(Size, Size)
    val canvas = Canvas(bitmap)
    canvas.drawColor(Color.BLACK)
    val side = (Size * SignShare).toInt()
    val inset = (Size - side) / 2
    sign.setBounds(inset, inset, inset + side, inset + side)
    sign.draw(canvas)
    return ByteArrayOutputStream().use { out ->
        bitmap.compress(Bitmap.CompressFormat.PNG, 100, out)
        bitmap.recycle()
        out.toByteArray()
    }
}
