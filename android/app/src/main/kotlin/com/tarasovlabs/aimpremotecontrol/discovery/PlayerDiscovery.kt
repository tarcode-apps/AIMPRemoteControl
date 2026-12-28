package com.tarasovlabs.aimpremotecontrol.discovery

import android.annotation.SuppressLint
import android.content.Context
import android.content.res.Configuration
import android.net.nsd.NsdManager
import android.net.nsd.NsdServiceInfo
import android.os.Build
import android.os.Handler
import android.os.Looper
import android.util.Log
import androidx.annotation.RequiresApi
import java.net.InetAddress
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update

private const val Tag = "PlayerDiscovery"

/** A player as its plugin announces it. The addresses and the attributes come with the resolution. */
data class DiscoveredPlayer(
    val serviceName: String,
    val addresses: List<InetAddress> = emptyList(),
    val port: Int = 0,
    val attributes: Map<String, String> = emptyMap()
) {
    /** The service name is cut and changed on its way; the plugin sends the name as it is beside it. */
    val name: String get() = attributes["name"] ?: serviceName

    /**
     * Whether this is the player reached at [host] and [port]. A host may be a name of the user's own for
     * the same address: [hostAddresses] are what it stands for.
     */
    fun isAt(host: String, port: Int, hostAddresses: Set<InetAddress>): Boolean =
        this.port == port && addresses.any { it.hostAddress == host || it in hostAddresses }
}

/** What the search knows at a moment: the players by their service names, and how the search itself goes. */
data class DiscoveryState(
    val players: Map<String, DiscoveredPlayer> = emptyMap(),
    val searching: Boolean = false,
    // The system's error code or exception where the search did not start: the words are the screen's.
    val failure: String? = null
)

/**
 * Finds the players that announce themselves over mDNS as [ServiceType]. Its [state] changes on the main
 * thread; [start] and [stop] are to be called there too.
 */
class PlayerDiscovery(context: Context) {
    private val context = context.applicationContext
    private val nsd = this.context.getSystemService(NsdManager::class.java)
    private val main = Handler(Looper.getMainLooper())

    private val current = MutableStateFlow(DiscoveryState())
    val state: StateFlow<DiscoveryState> = current.asStateFlow()

    private var players: Map<String, DiscoveredPlayer>
        get() = current.value.players
        set(value) = current.update { it.copy(players = value) }
    private var searching: Boolean
        get() = current.value.searching
        set(value) = current.update { it.copy(searching = value) }
    private var failure: String?
        get() = current.value.failure
        set(value) = current.update { it.copy(failure = value) }

    private var listener: NsdManager.DiscoveryListener? = null
    private val watched = HashMap<String, NsdManager.ServiceInfoCallback>()

    fun start() {
        if (listener != null) return
        failure = null
        val started = object : NsdManager.DiscoveryListener {
            override fun onDiscoveryStarted(serviceType: String) = onMain { searching = true }
            override fun onDiscoveryStopped(serviceType: String) = onMain { searching = false }
            override fun onStartDiscoveryFailed(serviceType: String, errorCode: Int) =
                onMain { failed("$errorCode") }

            override fun onStopDiscoveryFailed(serviceType: String, errorCode: Int) = Unit
            override fun onServiceFound(serviceInfo: NsdServiceInfo) = onMain { found(serviceInfo) }
            override fun onServiceLost(serviceInfo: NsdServiceInfo) = onMain { lost(serviceInfo.serviceName) }

            // A listener stopped and started again would hear what was meant for its former self.
            private fun onMain(action: () -> Unit) {
                main.post { if (listener === this) action() }
            }
        }
        listener = started
        try {
            nsd.discoverServices(ServiceType, NsdManager.PROTOCOL_DNS_SD, started)
        } catch (e: RuntimeException) {
            failed(e.javaClass.simpleName)
        }
    }

    fun stop() {
        val stopped = listener ?: return
        listener = null
        searching = false
        try {
            nsd.stopServiceDiscovery(stopped)
        } catch (_: IllegalArgumentException) {
            // The system never took the listener: the search had failed to start.
        }
        if (Build.VERSION.SDK_INT >= 34) {
            watched.values.forEach(::unwatch)
        } else {
            LegacyResolver.cancel(this)
        }
        watched.clear()
        players = emptyMap()
    }

    private fun failed(error: String) {
        failure = error
        listener = null
        searching = false
    }

    private fun found(info: NsdServiceInfo) {
        val name = info.serviceName
        if (players[name] == null) players = players + (name to DiscoveredPlayer(name))
        if (Build.VERSION.SDK_INT >= 34) watch(info) else resolve(info)
    }

    private fun lost(name: String) {
        players = players - name
        if (Build.VERSION.SDK_INT >= 34) {
            watched.remove(name)?.let(::unwatch)
        } else {
            LegacyResolver.forget(name)
        }
    }

    @RequiresApi(34)
    private fun watch(info: NsdServiceInfo) {
        val name = info.serviceName
        if (watched.containsKey(name)) return
        val callback = object : NsdManager.ServiceInfoCallback {
            override fun onServiceInfoCallbackRegistrationFailed(errorCode: Int) {
                Log.w(Tag, "No address of $name: error $errorCode")
            }

            override fun onServiceUpdated(serviceInfo: NsdServiceInfo) = update {
                describe(serviceInfo, serviceInfo.hostAddresses)
            }

            override fun onServiceLost() = update { it.copy(addresses = emptyList()) }
            override fun onServiceInfoCallbackUnregistered() = Unit

            private fun update(change: (DiscoveredPlayer) -> DiscoveredPlayer) {
                if (watched[name] === this) players[name]?.let { players = players + (name to change(it)) }
            }
        }
        watched[name] = callback
        // On the main thread, as the rest of the state is.
        nsd.registerServiceInfoCallback(info, context.mainExecutor, callback)
    }

    @RequiresApi(34)
    private fun unwatch(callback: NsdManager.ServiceInfoCallback) {
        try {
            nsd.unregisterServiceInfoCallback(callback)
        } catch (_: IllegalArgumentException) {
            // Its registration had failed.
        }
    }

    private fun resolve(info: NsdServiceInfo) {
        val name = info.serviceName
        val asked = listener
        LegacyResolver.resolve(context, info, this) { resolved ->
            if (listener === asked) {
                @Suppress("DEPRECATION")
                players[name]?.let { players = players + (name to describe(resolved, listOfNotNull(resolved.host))) }
            }
        }
    }

    private fun describe(info: NsdServiceInfo, addresses: List<InetAddress>): DiscoveredPlayer {
        return DiscoveredPlayer(
            serviceName = info.serviceName,
            addresses = addresses,
            port = info.port,
            attributes = info.attributes.mapValues { it.value?.toString(Charsets.UTF_8).orEmpty() }
        )
    }

    companion object {
        const val ServiceType = "_aimp-remote._tcp"
    }
}

/**
 * Resolves the services before Android 14, on the main thread, for all the searches of the process: the system
 * resolves one service at a time for each manager and refuses another meanwhile, and a resolution that never
 * ends, as of a service announced without its TXT record, is not to be cancelled. One that takes too long is
 * given up on with its manager, whose resolutions would be refused from then on; its service is not asked for
 * again until the system has lost it.
 */
@SuppressLint("StaticFieldLeak")
private object LegacyResolver {
    private const val Timeout = 10_000L

    private class Request(val info: NsdServiceInfo, val owner: Any, val resolved: (NsdServiceInfo) -> Unit)

    private val main = Handler(Looper.getMainLooper())

    // The application's, which lives as long.
    private lateinit var context: Context
    private var nsd: NsdManager? = null
    private val queue = ArrayDeque<Request>()
    private var current: Request? = null
    private val unanswered = HashSet<String>()

    private val expire = Runnable {
        val request = current ?: return@Runnable
        val name = request.info.serviceName
        Log.w(Tag, "No address of $name in $Timeout ms: its manager is given up on")
        unanswered += name
        nsd = null
        current = null
        next()
    }

    fun resolve(context: Context, info: NsdServiceInfo, owner: Any, resolved: (NsdServiceInfo) -> Unit) {
        if (info.serviceName in unanswered) return
        this.context = context.applicationContext
        queue.addLast(Request(info, owner, resolved))
        next()
    }

    /** Leaves the requests of [owner] unasked; the one being asked still answers. */
    fun cancel(owner: Any) {
        queue.removeAll { it.owner === owner }
    }

    fun forget(name: String) {
        unanswered -= name
    }

    private fun next() {
        if (current != null) return
        val request = queue.removeFirstOrNull() ?: return
        // Each context has a manager of its own.
        val manager = nsd ?: context.createConfigurationContext(Configuration())
            .getSystemService(NsdManager::class.java).also { nsd = it }
        current = request
        val name = request.info.serviceName
        val listener = object : NsdManager.ResolveListener {
            override fun onResolveFailed(serviceInfo: NsdServiceInfo, errorCode: Int) = finish {
                Log.w(Tag, "No address of $name: error $errorCode")
            }

            override fun onServiceResolved(serviceInfo: NsdServiceInfo) = finish { request.resolved(serviceInfo) }

            private fun finish(action: () -> Unit) {
                main.post {
                    if (current !== request) return@post
                    main.removeCallbacks(expire)
                    current = null
                    action()
                    next()
                }
            }
        }
        main.postDelayed(expire, Timeout)
        @Suppress("DEPRECATION")
        manager.resolveService(request.info, listener)
    }
}
