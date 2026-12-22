package com.tarasovlabs.aimpremotecontrol.network

import android.content.Context
import android.net.ConnectivityManager
import android.net.LinkProperties
import android.net.Network
import android.net.NetworkCapabilities
import android.net.NetworkRequest
import android.util.Log
import java.io.IOException
import java.net.DatagramPacket
import java.net.DatagramSocket
import java.net.Inet4Address
import java.net.Inet6Address
import java.net.InetAddress
import java.net.InetSocketAddress
import java.net.Socket
import java.net.SocketAddress
import java.net.UnknownHostException
import java.security.SecureRandom
import java.util.concurrent.atomic.AtomicLong
import javax.net.SocketFactory
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.distinctUntilChanged
import kotlinx.coroutines.flow.map
import kotlinx.coroutines.flow.update
import okhttp3.Dns

private const val Tag = "LocalNetworks"
private const val NameServerPort = 53

// The longest answer the app reads: a UDP answer longer than this is cut by the server.
private const val MaxAnswerLength = 512

/** The addresses whose first [prefixLength] bits are those of [address]. */
data class Subnet(val address: InetAddress, val prefixLength: Int) {
    operator fun contains(other: InetAddress): Boolean {
        val own = address.address
        val theirs = other.address
        if (own.size != theirs.size) return false
        val whole = prefixLength / 8
        for (i in 0 until whole) if (own[i] != theirs[i]) return false
        val rest = prefixLength % 8
        if (rest == 0) return true
        val mask = (0xFF shl (8 - rest)) and 0xFF
        return (own[whole].toInt() and mask) == (theirs[whole].toInt() and mask)
    }
}

// 10/8, 172.16/12 and 192.168/16, and fc00::/7 of IPv6.
private val InetAddress.isPrivate: Boolean
    get() = isSiteLocalAddress || (this is Inet6Address && (address[0].toInt() and 0xFE) == 0xFC)

/**
 * The one of [networks] that [address] is directly in. None for an address that is not a private one: a
 * network may name any subnet its own, and one the system has found no internet through would take what is
 * meant for the internet. A link-local address, which every network has, is of none either.
 */
internal fun <N> networkOf(networks: Map<N, List<Subnet>>, address: InetAddress): N? {
    if (!address.isPrivate) return null
    return networks.entries.firstOrNull { (_, subnets) -> subnets.any { address in it } }?.key
}

/**
 * The device's Wi-Fi and Ethernet networks, and the subnets they are in.
 *
 * Where Wi-Fi has no internet and mobile data is on, the system makes the mobile network the default one,
 * and a socket nobody bound goes there, whatever its address: a player in the Wi-Fi network is not reached.
 * So the app binds each socket to a player to the network the player is in ([LocalSocketFactory]) and looks
 * a name up in these networks too ([LocalDns]); the web view, which makes its sockets itself, has the whole
 * process bound ([holdProcess]). A player in none of them (behind a router, through a VPN) is reached
 * through the default network, as any address, and so is one whose network a VPN lets no app choose.
 */
object LocalNetworks {
    private val networks = MutableStateFlow<Map<Network, List<Subnet>>>(emptyMap())

    // The name servers each network gives, its router's as a rule.
    private val nameServers = MutableStateFlow<Map<Network, List<InetAddress>>>(emptyMap())

    private lateinit var connectivity: ConnectivityManager

    // The last to bind the process, who alone unbinds it: the one before may end after it began.
    private var processHolder: Any? = null

    // What the process is bound to: a socket to a player elsewhere is then bound to the default network, which
    // it would go through with the process unbound.
    @Volatile
    private var processNetwork: Network? = null

    // The network that last refused a socket, told of once: every socket to it is refused alike.
    @Volatile
    private var refused: Network? = null

    // The numbers of the queries to the name servers, which nobody is to guess an answer's by.
    private val queryIds = SecureRandom()

    private val changes = AtomicLong()

    /**
     * Another number after anything happened to the networks of the device, the mobile one and a VPN among them:
     * one came or went, or got other addresses or routes. While it stays, an address leads where it led.
     */
    val state: Long get() = changes.get()

    /** Something happened to a network. */
    internal fun changed() {
        changes.incrementAndGet()
    }

    /** Begins to follow the networks; called once, as the app starts. */
    fun watch(context: Context) {
        connectivity = context.getSystemService(ConnectivityManager::class.java)
        val request = NetworkRequest.Builder()
            .addTransportType(NetworkCapabilities.TRANSPORT_WIFI)
            .addTransportType(NetworkCapabilities.TRANSPORT_ETHERNET)
            // A network for the local one alone may say it gives no internet.
            .removeCapability(NetworkCapabilities.NET_CAPABILITY_INTERNET)
            .build()
        connectivity.registerNetworkCallback(request, object : ConnectivityManager.NetworkCallback() {
            // Counted before a socket can be bound to the network: [state] is never behind what [bind] knows.
            override fun onLinkPropertiesChanged(network: Network, linkProperties: LinkProperties) {
                changed()
                networks.update { it + (network to subnets(linkProperties)) }
                nameServers.update { it + (network to linkProperties.dnsServers) }
            }

            override fun onLost(network: Network) {
                changed()
                networks.update { it - network }
                nameServers.update { it - network }
            }
        })
        // The other networks are followed for [state] alone: a player in no local one is reached through them.
        val any = NetworkRequest.Builder()
            .removeCapability(NetworkCapabilities.NET_CAPABILITY_NOT_VPN)
            .removeCapability(NetworkCapabilities.NET_CAPABILITY_INTERNET)
            .build()
        connectivity.registerNetworkCallback(any, object : ConnectivityManager.NetworkCallback() {
            override fun onAvailable(network: Network) = changed()

            override fun onLinkPropertiesChanged(network: Network, linkProperties: LinkProperties) = changed()

            override fun onLost(network: Network) = changed()
        })
        // The callback tells of the networks there are only after the app has begun: the first requests, and the
        // web view of the player the app opens with, would go without them.
        @Suppress("DEPRECATION")
        for (network in connectivity.allNetworks) {
            val capabilities = connectivity.getNetworkCapabilities(network) ?: continue
            val local = capabilities.hasTransport(NetworkCapabilities.TRANSPORT_WIFI) ||
                capabilities.hasTransport(NetworkCapabilities.TRANSPORT_ETHERNET)
            if (!local || capabilities.hasTransport(NetworkCapabilities.TRANSPORT_VPN)) continue
            val properties = connectivity.getLinkProperties(network) ?: continue
            networks.update { if (network in it) it else it + (network to subnets(properties)) }
            nameServers.update { if (network in it) it else it + (network to properties.dnsServers) }
        }
    }

    private fun subnets(properties: LinkProperties) =
        properties.linkAddresses.map { Subnet(it.address, it.prefixLength) }

    /** Binds [socket], before it connects, to the network it is to reach [address] through. */
    fun bind(socket: Socket, address: InetAddress) {
        val network = networkOf(networks.value, address)
            ?: processNetwork?.let { connectivity.activeNetwork }
            ?: return
        try {
            network.bindSocket(socket)
            refused = null
        } catch (e: IOException) {
            // A VPN may let no app past it, or the network is gone: the default one may still lead there.
            if (refused != network) Log.w(Tag, "No socket is bound to $network: $e")
            refused = network
        }
    }

    /**
     * Binds the whole process to the local network of [host] until cancelled, following the network as it goes
     * and comes back, and tells [settled] each time the process is bound, or left to the default network where
     * the player is in no local one.
     */
    suspend fun holdProcess(host: String, settled: () -> Unit) {
        val addresses = resolveHost(host)
        val holder = Any()
        try {
            networks.map { known -> addresses.firstNotNullOfOrNull { networkOf(known, it) } }
                .distinctUntilChanged()
                .collect { network ->
                    processHolder = holder
                    val bound = connectivity.bindProcessToNetwork(network)
                    if (!bound) {
                        Log.w(Tag, "The process is not bound to $network")
                        connectivity.bindProcessToNetwork(null)
                    }
                    processNetwork = network.takeIf { bound }
                    settled()
                }
        } finally {
            if (processHolder === holder) {
                processHolder = null
                processNetwork = null
                connectivity.bindProcessToNetwork(null)
            }
        }
    }

    /**
     * The name the name servers of the local network [address] is in give the address (its PTR record), asked of
     * them straight, as the system cannot be asked: it looks an address up in the default network alone, which is
     * the mobile one where Wi-Fi has no internet, and its servers know nothing of the names in this one. Null where
     * they know none, do not answer in [timeout] ms each, or the address is in no local network. Blocks its thread.
     */
    fun nameOf(address: Inet4Address, timeout: Int): String? {
        val network = networkOf(networks.value, address) ?: return null
        for (server in nameServers.value[network].orEmpty()) {
            try {
                return ask(network, server, address, timeout)
            } catch (e: IOException) {
                Log.i(Tag, "No name of the address from $server: $e")
            }
        }
        return null
    }

    // The answer of one name server; it throws where there is none.
    private fun ask(network: Network, server: InetAddress, address: Inet4Address, timeout: Int): String? =
        DatagramSocket().use { socket ->
            // Before the socket is connected: the network takes no connected one.
            network.bindSocket(socket)
            // Connected, it is given what the server sends and nothing of anybody else, and is told at once where
            // nothing listens there.
            socket.connect(server, NameServerPort)
            socket.soTimeout = timeout
            val query = ptrQuery(address, queryIds.nextInt(0x10000))
            socket.send(DatagramPacket(query, query.size))
            val answer = DatagramPacket(ByteArray(MaxAnswerLength), MaxAnswerLength)
            socket.receive(answer)
            ptrAnswer(answer.data, answer.length, query)
        }

    /** The addresses the local networks' own name servers give for [host]; none when they know it not. */
    fun lookUp(host: String): List<InetAddress> {
        for (network in networks.value.keys) {
            try {
                return network.getAllByName(host).toList()
            } catch (_: UnknownHostException) {
            }
        }
        return emptyList()
    }
}

private class LocalSocket : Socket() {
    override fun connect(endpoint: SocketAddress, timeout: Int) {
        (endpoint as? InetSocketAddress)?.address?.let { LocalNetworks.bind(this, it) }
        super.connect(endpoint, timeout)
    }
}

/** Gives the sockets to the players: each goes through the local network of the player it connects to. */
object LocalSocketFactory : SocketFactory() {
    override fun createSocket(): Socket = LocalSocket()

    override fun createSocket(host: String, port: Int): Socket =
        LocalSocket().apply { connect(InetSocketAddress(host, port)) }

    override fun createSocket(host: String, port: Int, localHost: InetAddress, localPort: Int): Socket =
        LocalSocket().apply {
            bind(InetSocketAddress(localHost, localPort))
            connect(InetSocketAddress(host, port))
        }

    override fun createSocket(host: InetAddress, port: Int): Socket =
        LocalSocket().apply { connect(InetSocketAddress(host, port)) }

    override fun createSocket(address: InetAddress, port: Int, localAddress: InetAddress, localPort: Int): Socket =
        LocalSocket().apply {
            bind(InetSocketAddress(localAddress, localPort))
            connect(InetSocketAddress(address, port))
        }
}

/**
 * Looks a player's name up as the system does, and where the system knows it not, in the local networks: a
 * name the router gives is unknown to the mobile network's name servers.
 */
object LocalDns : Dns {
    override fun lookup(hostname: String): List<InetAddress> = try {
        Dns.SYSTEM.lookup(hostname)
    } catch (e: UnknownHostException) {
        LocalNetworks.lookUp(hostname).ifEmpty { throw e }
    }
}
