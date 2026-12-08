package com.tarasovlabs.aimpremotecontrol.network

import android.util.Log
import com.tarasovlabs.aimpremotecontrol.players.ipv4Bytes
import com.tarasovlabs.aimpremotecontrol.players.isIpAddress
import java.io.IOException
import java.net.HttpURLConnection
import java.net.Inet4Address
import java.net.InetAddress
import java.net.UnknownHostException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.async
import kotlinx.coroutines.withTimeoutOrNull
import okhttp3.Response

/** How a player answered a request that needs a login where one is set. */
sealed interface PlayerAnswer {
    data object Ok : PlayerAnswer

    /** The player has a login set, and none was given. */
    data object LoginNeeded : PlayerAnswer
    data object LoginRefused : PlayerAnswer

    /** The player's plugin is older than the app works with; whether it would let in is not looked at. */
    data object Outdated : PlayerAnswer
    data class Unreachable(val reason: String) : PlayerAnswer

    /** There is a player at the address, whether it lets in or not. */
    val reached: Boolean get() = this !is Unreachable
}

private const val ProbePath = "/api/v1/settings"
private const val Tag = "PlayerCheck"

/**
 * Asks the player for something its login guards: the answer tells whether a player is there, whether its
 * plugin is one the app works with, and whether it lets in.
 */
suspend fun askPlayer(host: String, port: Int, login: String, passwordDigest: String, timeout: Long): PlayerAnswer {
    val answer = ask(host, port, login, passwordDigest, timeout)
    if (answer is PlayerAnswer.Unreachable) Log.i(Tag, "$host:$port: ${answer.reason}")
    return answer
}

internal suspend fun ask(host: String, port: Int, login: String, passwordDigest: String, timeout: Long): PlayerAnswer {
    val signed = login.isNotEmpty() && passwordDigest.isNotEmpty()
    val http = try {
        PlayerHttp(host, port, login, passwordDigest)
    } catch (e: IllegalArgumentException) {
        return PlayerAnswer.Unreachable("not a host: ${e.message}")
    }
    return try {
        withTimeoutOrNull(timeout) { http.get(ProbePath) { answer(it, signed) } }
            ?: PlayerAnswer.Unreachable("no answer in $timeout ms")
    } catch (e: IOException) {
        PlayerAnswer.Unreachable("${e.javaClass.simpleName}: ${e.message}")
    } catch (e: SecurityException) {
        // The local network is behind a permission the user has not given.
        PlayerAnswer.Unreachable("${e.javaClass.simpleName}: ${e.message}")
    }
}

private fun answer(response: Response, signed: Boolean): PlayerAnswer = when {
    response.code != HttpURLConnection.HTTP_OK && response.code != HttpURLConnection.HTTP_UNAUTHORIZED ->
        PlayerAnswer.Unreachable("HTTP ${response.code}")

    !pluginSupported(response.header(PluginVersionHeader)) -> PlayerAnswer.Outdated
    response.code == HttpURLConnection.HTTP_OK -> PlayerAnswer.Ok
    !signed -> PlayerAnswer.LoginNeeded
    response.header("WWW-Authenticate")?.let(DigestAuth::challenge) == null ->
        PlayerAnswer.Unreachable("not a Digest challenge")

    else -> PlayerAnswer.LoginRefused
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
