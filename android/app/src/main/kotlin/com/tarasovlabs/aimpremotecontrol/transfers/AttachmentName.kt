package com.tarasovlabs.aimpremotecontrol.transfers

import androidx.webkit.URLUtilCompat

/** The name of a file the player sends to be saved and names none. */
internal const val UnnamedFile = "sound"

// The longest name a file system of the device takes, in bytes of UTF-8.
private const val MaxNameBytes = 255

/**
 * The name of the file a player sends to be saved, by its `Content-Disposition`, fit for a file of the device;
 * null where the answer is no file to save. The name in UTF-8 (`filename*`) goes before the one in ASCII.
 */
internal fun attachmentName(disposition: String?): String? {
    // Only an attachment: RFC 6266 takes a type it does not know for one, and so does URLUtilCompat.
    if (disposition?.substringBefore(';')?.trim()?.equals("attachment", ignoreCase = true) != true) return null
    return URLUtilCompat.getFilenameFromContentDisposition(disposition)?.let(::fileName) ?: UnnamedFile
}

/**
 * [name] as the name of a file in a folder of the device: no folders in it, nor characters a file system
 * refuses, and no longer than it takes; null where nothing is left of it.
 */
internal fun fileName(name: String): String? {
    val safe = name.map { if (it < ' ' || it == '\u007f' || it in "/\\:*?\"<>|") '_' else it }.joinToString("")
        .trim { it == ' ' || it == '.' }
    if (safe.isEmpty()) return null
    if (safe.encodeToByteArray().size <= MaxNameBytes) return safe
    // Shortened before its extension, which says what the file is.
    val extension = safe.substringAfterLast('.', "").let { if (it.length in 1..16) ".$it" else "" }
    var stem = safe.removeSuffix(extension)
    while ((stem + extension).encodeToByteArray().size > MaxNameBytes) {
        stem = stem.dropLast(if (stem.last().isLowSurrogate()) 2 else 1)
    }
    return stem.trimEnd { it == ' ' || it == '.' } + extension
}
