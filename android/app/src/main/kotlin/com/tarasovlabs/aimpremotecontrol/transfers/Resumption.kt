package com.tarasovlabs.aimpremotecontrol.transfers

import kotlinx.serialization.Serializable

// A longer tag is none the player sends, and it is kept with the download.
private const val MaxTagLength = 256

private const val HttpOk = 200
private const val HttpPartial = 206
private const val HttpRangeNotSatisfiable = 416

/** The version of a player's file that the bytes of a download are of: its [length], -1 where unknown, and its tag. */
@Serializable
internal data class FileVersion(val length: Long, val tag: String?) {
    companion object {
        val Unknown = FileVersion(-1, null)
    }
}

/**
 * The entity tag of an answer where it is a strong one, the only kind `If-Range` takes, and of the plain characters
 * alone: it goes back to the player in a header, and a request with any other in one cannot be made.
 */
internal fun strongTag(header: String?): String? = header?.takeIf {
    it.length in 2..MaxTagLength && it.startsWith('"') && it.endsWith('"') &&
        it.substring(1, it.length - 1).all { char -> char in '!'..'~' && char != '"' }
}

/** What to do with a player's answer to a download that has bytes of a file already. */
internal sealed interface Resumption {
    /** The body is the file from [start] on, of [version]. */
    data class From(val start: Long, val version: FileVersion) : Resumption

    /** The file is whole already: the run before was stopped as it ended. */
    data object Whole : Resumption

    /** The player's file is another than the one there are bytes of: the download starts over. */
    data object Changed : Resumption

    /** The player refuses the file. */
    data object Refused : Resumption
}

/**
 * What the player's answer of [code] means for a download that has [have] bytes of [version] and asked for the rest.
 * [contentRange], [contentLength] and [tag] are the answer's (the tag a strong one, or null).
 */
internal fun resumption(
    code: Int,
    contentRange: String?,
    contentLength: Long,
    tag: String?,
    have: Long,
    version: FileVersion
): Resumption = when (code) {
    // The whole file: the first answer, or one to a range of a version the player has no more.
    HttpOk -> Resumption.From(0, FileVersion(contentLength, tag))

    HttpPartial -> {
        // bytes <first>-<last>/<length>, the length * where unknown.
        val range = contentRange?.removePrefix("bytes ")
        val start = range?.substringBefore('-')?.toLongOrNull()
        val length = range?.substringAfter('/', "")?.toLongOrNull() ?: -1
        // The rest asked for under a tag comes with it (RFC 9110 15.3.7); without one it is of a file nobody named.
        val other = start != have ||
            (version.length >= 0 && length >= 0 && length != version.length) ||
            (version.tag != null && tag != version.tag)
        val whole = if (length >= 0) length else version.length
        if (other) Resumption.Changed else Resumption.From(have, FileVersion(whole, tag))
    }

    // A range past the end of the file as it is now, which the refusal names by its tag: of the same file there
    // is nothing more to come. Without tags the length alone tells.
    HttpRangeNotSatisfiable -> when {
        have == 0L -> Resumption.Refused
        version.tag != null && tag == version.tag && (version.length < 0 || have == version.length) -> Resumption.Whole
        version.tag == null && have == version.length -> Resumption.Whole
        else -> Resumption.Changed
    }

    else -> Resumption.Refused
}
