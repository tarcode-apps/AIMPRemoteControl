package com.tarasovlabs.aimpremotecontrol.network

import android.util.Log
import com.tarasovlabs.aimpremotecontrol.players.ipv4Bytes
import com.tarasovlabs.aimpremotecontrol.players.isIpAddress
import java.io.IOException
import java.net.HttpURLConnection
import java.net.Inet4Address
import java.net.InetAddress
import java.net.UnknownHostException
import java.security.cert.CertPathValidatorException
import java.security.cert.CertificateException
import javax.net.ssl.SSLHandshakeException
import javax.net.ssl.SSLPeerUnverifiedException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.async
import kotlinx.coroutines.withTimeoutOrNull
import okhttp3.HttpUrl
import okhttp3.Response

/** How a player answered a request that only a device it lets in may make. */
sealed interface PlayerAnswer {
    data object Ok : PlayerAnswer

    /**
     * The player lets in the devices it has allowed, and this is none of them: the request had no token, or one
     * the player does not know, which it answers as none.
     */
    data object AccessNeeded : PlayerAnswer

    /** The player's plugin is older than the app works with; whether it would let in is not looked at. */
    data object Outdated : PlayerAnswer

    /**
     * What answers at an address of HTTPS has a certificate the system does not trust, or one of another name: the
     * app goes no further, as a browser would not.
     */
    data class Untrusted(val reason: String) : PlayerAnswer

    /**
     * The player answers only by the computer's names and addresses, while it lets anyone in, and the name it was
     * asked by is none of them: a page of another site could point its name at the player.
     */
    data object ForeignName : PlayerAnswer
    data class Unreachable(val reason: String) : PlayerAnswer

    /** There is a player at the address, whether it lets in or not. */
    val reached: Boolean get() = this !is Unreachable
}

private const val ProbePath = "/api/v1/settings"
private const val Tag = "PlayerCheck"

/**
 * Asks the player for something it gives only to whom it lets in, as the device of [token] or, without one, as
 * anybody: the answer tells whether a player is there, whether its plugin is one the app works with, and whether
 * it lets in. Another player at the address is not told the token ([PlayerHttp]), and answers as it does anybody.
 */
suspend fun askPlayer(root: HttpUrl, token: String, timeout: Long): PlayerAnswer {
    val answer = ask(root, token, timeout)
    when (answer) {
        is PlayerAnswer.Unreachable -> Log.i(Tag, "$root: ${answer.reason}")
        is PlayerAnswer.Untrusted -> Log.i(Tag, "$root: ${answer.reason}")
        else -> {}
    }
    return answer
}

internal suspend fun ask(root: HttpUrl, token: String, timeout: Long): PlayerAnswer {
    val http = try {
        PlayerHttp(root, token)
    } catch (e: IllegalArgumentException) {
        return PlayerAnswer.Unreachable("cannot be asked: ${e.message}")
    }
    return try {
        withTimeoutOrNull(timeout) { http.get(ProbePath, ::answer) }
            ?: PlayerAnswer.Unreachable("no answer in $timeout ms")
    } catch (e: IOException) {
        val certificate = e.certificateFailure()
        if (certificate != null) {
            PlayerAnswer.Untrusted("${certificate.javaClass.simpleName}: ${certificate.message}")
        } else {
            PlayerAnswer.Unreachable("${e.javaClass.simpleName}: ${e.message}")
        }
    } catch (e: SecurityException) {
        // The local network is behind a permission the user has not given.
        PlayerAnswer.Unreachable("${e.javaClass.simpleName}: ${e.message}")
    }
}

/**
 * The refusal of a certificate that ended a request, where one did: one of a name the certificate is not for, or a
 * handshake the certificate failed; not a handshake that broke off, as with plain HTTP at an address of HTTPS.
 * OkHttp tries each address of a name in turn and throws the failure of the first, with those of the others
 * suppressed in its cause: the certificate may have been refused at the second, after the first did not answer.
 */
private fun Throwable.certificateFailure(seen: MutableSet<Throwable> = HashSet()): Throwable? {
    if (!seen.add(this)) return null
    if (this is SSLPeerUnverifiedException) return this
    if (this is SSLHandshakeException && causes().any { it is CertificateException || it is CertPathValidatorException }) {
        return this
    }
    return cause?.certificateFailure(seen) ?: suppressed.firstNotNullOfOrNull { it.certificateFailure(seen) }
}

private fun Throwable.causes(): Sequence<Throwable> = generateSequence(cause) { it.cause }.take(MaxCauses)

// More than any library nests; a cause that names itself again ends the walk.
private const val MaxCauses = 16

private val Answered = setOf(HttpURLConnection.HTTP_OK, HttpURLConnection.HTTP_UNAUTHORIZED, HttpURLConnection.HTTP_FORBIDDEN)

private fun answer(response: Response): PlayerAnswer = when {
    response.code !in Answered ->
        PlayerAnswer.Unreachable("HTTP ${response.code}")

    !pluginSupported(response.header(PluginVersionHeader)) -> PlayerAnswer.Outdated
    response.code == HttpURLConnection.HTTP_OK -> PlayerAnswer.Ok
    response.code == HttpURLConnection.HTTP_FORBIDDEN -> PlayerAnswer.ForeignName
    else -> PlayerAnswer.AccessNeeded
}

// A lookup blocks its thread and cannot be interrupted: a caller that is cancelled would wait for it all the
// same. So the lookups run apart from their callers.
private val lookups = CoroutineScope(SupervisorJob() + Dispatchers.IO)

/** The addresses a host name stands for; none when it stands for nothing. */
suspend fun resolveHost(host: String): Set<InetAddress> = lookups.async {
    try {
        LocalDns.lookup(host).toSet()
    } catch (_: UnknownHostException) {
        emptySet()
    }
}.await()

// How long a name server is waited for, and how long the name it gives may take to stand for the address again.
private const val NameServerTimeout = 1000
private const val NameTimeout = 3000L

/**
 * The name the local network's name servers give the IPv4 address [ip] (its PTR record), without the dot at its end.
 * Null where they give none, and where the name, looked up as the app looks a player's host up, stands for
 * anything but [ip]: the app is never to keep a name it could not reach the player by.
 */
suspend fun dnsNameOf(ip: String): String? {
    // Made of its numbers: the system would look up a text it takes for no address, on this very thread.
    val address = ipv4Bytes(ip)?.let(InetAddress::getByAddress) as? Inet4Address ?: return null
    return withTimeoutOrNull(NameTimeout) {
        val name = lookups.async { LocalNetworks.nameOf(address, NameServerTimeout) }.await()
            ?.takeIf { !isIpAddress(it) }
            ?: return@withTimeoutOrNull null
        name.takeIf { address in resolveHost(it) }
    }
}

/**
 * A player's host in both of its forms, where the other one is known: [ip] the IPv4 address, [dns] the name in the
 * local network's name servers. One of them is the host itself.
 */
data class HostForms(val ip: String?, val dns: String?)

/** The forms of [host]: the address a name stands for, or the name an address has. */
suspend fun hostForms(host: String): HostForms =
    if (isIpAddress(host)) {
        HostForms(ip = host, dns = dnsNameOf(host))
    } else {
        HostForms(ip = resolveHost(host).firstOrNull { it is Inet4Address }?.hostAddress, dns = host)
    }
