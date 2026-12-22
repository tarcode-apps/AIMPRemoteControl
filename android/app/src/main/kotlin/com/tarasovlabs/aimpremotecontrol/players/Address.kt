package com.tarasovlabs.aimpremotecontrol.players

/**
 * What an address stands for; [port] is null where the text names none, and [https] says that it is a link of
 * that scheme.
 */
data class ParsedAddress(val host: String, val port: Int?, val https: Boolean = false)

private val Scheme = Regex("^[A-Za-z][A-Za-z0-9+.-]*://")
private const val Https = "https://"
private const val Http = "http://"

/** The port of HTTPS, which a link of that scheme without a port is at. */
const val HttpsPort = 443

/**
 * Reads a host, or a link to a player as it is copied from a browser or from the plugin's settings:
 * `192.168.0.5:3333`, `http://pc.local:3333/`, `[fe80::1]:3333`, `https://music.example.com/`. Null when the
 * text is neither.
 */
fun parseAddress(text: String): ParsedAddress? {
    val trimmed = text.trim()
    val https = trimmed.startsWith(Https, ignoreCase = true)
    val authority = trimmed.replace(Scheme, "").substringBefore('/').substringBefore('?').substringBefore('#')
    val host: String
    val port: String?
    if (authority.startsWith('[')) {
        // An IPv6 address is in brackets wherever a port may follow it.
        val end = authority.indexOf(']')
        if (end < 0) return null
        host = authority.substring(1, end)
        val rest = authority.substring(end + 1)
        port = if (rest.isEmpty()) null else if (rest.startsWith(':')) rest.substring(1) else return null
    } else if (authority.count { it == ':' } == 1) {
        host = authority.substringBefore(':')
        port = authority.substringAfter(':')
    } else {
        host = authority
        port = null
    }
    if (!isHost(host)) return null
    if (port == null) return ParsedAddress(host, null, https)
    val number = port.takeIf { it.all(Char::isDigit) }?.toIntOrNull()?.takeIf { it in Player.Ports } ?: return null
    return ParsedAddress(host, number, https)
}

/** A host as the field of an address has it: [https] where `https://` stands before it. */
data class TypedHost(val host: String, val https: Boolean)

/**
 * Reads the field of an address: a host, with `https://` before it for a player that is reached through a proxy
 * that encrypts, or `http://`, which changes nothing. Null when the text is not that.
 */
fun readTypedHost(text: String): TypedHost? {
    val https = text.startsWith(Https, ignoreCase = true)
    val host = when {
        https -> text.substring(Https.length)
        text.startsWith(Http, ignoreCase = true) -> text.substring(Http.length)
        else -> text
    }
    return if (isHost(host)) TypedHost(host, https) else null
}

/** The text of the field of an address that [readTypedHost] reads as [host] and [https]. */
fun typedHost(host: String, https: Boolean): String = if (https) "$Https$host" else host

/** Whether the text is a host as [Player.host] keeps it: a name or an address, and nothing around it. */
fun isHost(text: String): Boolean = when {
    text.isEmpty() -> false
    // An IPv6 address has two colons at the least; one is a port after a host.
    ':' in text -> text.count { it == ':' } > 1 && text.all { it in "0123456789abcdefABCDEF:." }
    else -> text.all { it.isLetterOrDigit() || it in "-._" }
}

/** The host with the port after it, an IPv6 address in brackets. */
fun hostAndPort(host: String, port: Int): String = if (':' in host) "[$host]:$port" else "$host:$port"

/**
 * A player's address as the user reads it: the host and the port, and for HTTPS the scheme before them and no port
 * where it is that of the scheme.
 */
fun shownAddress(host: String, port: Int, https: Boolean): String = when {
    !https -> hostAndPort(host, port)
    port == HttpsPort -> Https + if (':' in host) "[$host]" else host
    else -> Https + hostAndPort(host, port)
}

/** Whether the host is an IP address, which needs no name server, and not a name. */
fun isIpAddress(host: String): Boolean = if (':' in host) isHost(host) else ipv4Bytes(host) != null

/** The four numbers of an IPv4 address written with dots; null for anything else. */
fun ipv4Bytes(host: String): ByteArray? {
    val parts = host.split('.')
    if (parts.size != 4) return null
    return ByteArray(4) { index ->
        val part = parts[index]
        // The digits of ASCII alone: the others are no address to the system, which would look such a name up.
        if (part.length !in 1..3 || !part.all { it in '0'..'9' }) return null
        part.toInt().takeIf { it <= 255 }?.toByte() ?: return null
    }
}

/**
 * Whether a field's text was changed by more than a key: [after] is neither [before] with one character
 * added nor [before] with a part taken away. This is how a paste looks.
 */
fun isPasted(before: CharSequence, after: CharSequence): Boolean {
    var prefix = 0
    while (prefix < before.length && prefix < after.length && before[prefix] == after[prefix]) prefix++
    var suffix = 0
    while (
        suffix < before.length - prefix && suffix < after.length - prefix &&
        before[before.length - 1 - suffix] == after[after.length - 1 - suffix]
    ) {
        suffix++
    }
    return after.length - prefix - suffix > 1
}
