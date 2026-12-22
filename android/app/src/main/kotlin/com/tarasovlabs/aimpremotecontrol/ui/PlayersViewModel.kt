package com.tarasovlabs.aimpremotecontrol.ui

import android.os.SystemClock
import android.util.Log
import androidx.lifecycle.SavedStateHandle
import androidx.lifecycle.ViewModel
import androidx.lifecycle.ViewModelProvider.AndroidViewModelFactory.Companion.APPLICATION_KEY
import androidx.lifecycle.createSavedStateHandle
import androidx.lifecycle.viewModelScope
import androidx.lifecycle.viewmodel.initializer
import androidx.lifecycle.viewmodel.viewModelFactory
import com.tarasovlabs.aimpremotecontrol.App
import com.tarasovlabs.aimpremotecontrol.access.deviceName
import com.tarasovlabs.aimpremotecontrol.bridge.Shown
import com.tarasovlabs.aimpremotecontrol.discovery.DiscoveredPlayer
import com.tarasovlabs.aimpremotecontrol.discovery.DiscoveryState
import com.tarasovlabs.aimpremotecontrol.discovery.PlayerDiscovery
import com.tarasovlabs.aimpremotecontrol.network.AccessAnswer
import com.tarasovlabs.aimpremotecontrol.network.AccessRequest
import com.tarasovlabs.aimpremotecontrol.network.HttpStatusException
import com.tarasovlabs.aimpremotecontrol.network.PlayerAccess
import com.tarasovlabs.aimpremotecontrol.network.PlayerAnswer
import com.tarasovlabs.aimpremotecontrol.network.PlayerHttp
import com.tarasovlabs.aimpremotecontrol.network.askPlayer
import com.tarasovlabs.aimpremotecontrol.network.dnsNameOf
import com.tarasovlabs.aimpremotecontrol.network.pluginSupported
import com.tarasovlabs.aimpremotecontrol.network.resolveHost
import com.tarasovlabs.aimpremotecontrol.player.ConnectedPlayer
import com.tarasovlabs.aimpremotecontrol.player.PlayerConnection
import com.tarasovlabs.aimpremotecontrol.players.Player
import com.tarasovlabs.aimpremotecontrol.players.PlayersStore
import com.tarasovlabs.aimpremotecontrol.players.hostAndPort
import java.io.IOException
import java.net.Inet4Address
import java.net.InetAddress
import java.net.ProtocolException
import java.util.UUID
import kotlin.coroutines.coroutineContext
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.Job
import kotlinx.coroutines.NonCancellable
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.delay
import kotlinx.coroutines.ensureActive
import kotlinx.coroutines.job
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.SharingStarted
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.collectLatest
import kotlinx.coroutines.flow.combine
import kotlinx.coroutines.flow.distinctUntilChanged
import kotlinx.coroutines.flow.emptyFlow
import kotlinx.coroutines.flow.filterNotNull
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.flow.flatMapLatest
import kotlinx.coroutines.flow.flow
import kotlinx.coroutines.flow.map
import kotlinx.coroutines.flow.merge
import kotlinx.coroutines.flow.stateIn
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import okhttp3.HttpUrl

/**
 * A kept player as the list shows it. [online] is null while nothing is known yet; [approval] says that it lets in
 * only the devices it has allowed, [accessNeeded] that this device is none of them, [outdated] that its plugin is
 * older than the app works with, [untrusted] that its certificate did not pass the check, and [foreignName] that
 * it does not answer by the name it is kept by. The [address] it shows is its host, with the port only where another
 * kept player is at the same host: the port told the found players apart, and once kept it is clutter.
 */
data class SavedPlayerItem(
    val player: Player,
    val address: String,
    val online: Boolean?,
    val approval: Boolean,
    val accessNeeded: Boolean,
    val outdated: Boolean,
    val untrusted: Boolean,
    val foreignName: Boolean
)

/**
 * A found player the user does not keep, with the address the app would reach it at and keep it by: its name in the
 * local network's name servers where it has one, with [ip] beside it, else its IP address. The [address] it shows
 * has the port, which tells apart players at one address.
 */
data class FoundPlayerItem(
    val key: String,
    val name: String,
    val host: String,
    val ip: String?,
    val port: Int,
    val accessNeeded: Boolean,
    val outdated: Boolean
) {
    val address: String get() = hostAndPort(host, port)
}

/** Where the device's request to be let in by a player stands. */
sealed interface AccessStep {
    /** On its way to the player. */
    data object Sending : AccessStep

    /**
     * The player has it, and nobody has answered yet. [name] and [address] are the device as the player sees it,
     * which is what who allows the request knows it by; [host] is the name it came through where that is none of
     * the computer's; [hasManagers] tells whether a connected device could allow it, or the player's computer alone.
     */
    data class Waiting(val name: String, val address: String, val host: String?, val hasManagers: Boolean) : AccessStep

    data object Declined : AccessStep

    /** Gone without an answer: it waited its ten minutes, or newer ones pushed it out of the player's list. */
    data object Expired : AccessStep

    /** The player did not take it, or told nothing of it that the app could read. */
    data object Failed : AccessStep
}

/** The device's request to be let in by [player], to go on with the connection that [key] names. */
data class AccessWait(val key: String, val player: Player, val step: AccessStep)

data class PlayersUiState(
    /** False until the kept players are read: an empty list means nothing before that. */
    val loaded: Boolean = false,
    val saved: List<SavedPlayerItem> = emptyList(),
    val found: List<FoundPlayerItem> = emptyList(),
    val searching: Boolean = false,
    val searchFailure: String? = null,
    /** One connection is tried at a time: the id of a kept player or the key of a found one. */
    val connecting: String? = null,
    /** Whose last connection got no answer, named as [connecting] is. */
    val unreachable: Set<String> = emptySet(),
    /** The request to be let in by the player the user opened, until it is answered or taken back. */
    val access: AccessWait? = null,
    /** The system's web view, which shows the players' web clients. */
    val webView: SystemWebView = SystemWebView(usable = true, packageName = "")
)

/**
 * The players and what is known of them: the kept ones, the ones the search finds, who answers, the
 * connection being tried and the player that is connected. The search and the checks run while somebody
 * watches [uiState].
 */
class PlayersViewModel(
    private val store: PlayersStore,
    private val discovery: PlayerDiscovery,
    private val connectedPlayer: ConnectedPlayer,
    private val savedState: SavedStateHandle,
    private val deviceName: () -> String,
    private val forgetPlayer: suspend (String) -> Unit,
    private val readWebView: () -> SystemWebView
) : ViewModel() {
    /** The kept players; null until they are read. */
    val players: StateFlow<List<Player>?> = store.players.stateIn(viewModelScope, SharingStarted.Eagerly, null)

    /**
     * The id of the connected player: the app shows its web client and nothing else, and is left with it
     * connected. The list is there while no player is connected.
     */
    val connected: StateFlow<String?> = connectedPlayer.id

    /** The connection to that player. */
    val connection: StateFlow<PlayerConnection?> = connectedPlayer.connection

    // What the user asked the page of a player to show, of a player that may not be connected yet.
    private data class PageRequest(val playerId: String, val shown: Shown)

    private val pageRequest = MutableStateFlow<PageRequest?>(null)

    /** What the page of the connected player is to show, until it is told ([shownOnPage]). */
    val pageShown: Flow<Shown?> = combine(pageRequest, connected) { request, id ->
        request?.takeIf { it.playerId == id }?.shown
    }

    private data class Attempt(
        val connecting: String? = null,
        val unreachable: Set<String> = emptySet(),
        val access: AccessWait? = null
    )

    /**
     * A found player with the address the app would reach it at: the plugin listens on IPv4 only. The name that
     * address has in the local network's name servers is what the app reaches it by, where there is one.
     */
    private class Found(val player: DiscoveredPlayer, val ip: String, val dnsName: String?) {
        val host: String get() = dnsName ?: ip
        val accessNeeded: Boolean get() = player.attributes["access"] == "approval"
        val outdated: Boolean get() = !pluginSupported(player.attributes["version"])

        /**
         * Whether this is the kept [kept]: at one of its addresses, at one that what the kept host stands for
         * ([addresses]) has, or by its name, whether the name stands for anything now or not. A player kept at an
         * address of HTTPS is reached through a proxy, and is none of the found ones, which the plugin announces.
         */
        fun isAt(kept: Player, addresses: Map<String, Set<InetAddress>>): Boolean = !kept.https && (
            player.isAt(kept.host, kept.port, addresses[kept.host].orEmpty()) ||
                kept.port == player.port && dnsName.equals(kept.host.removeSuffix("."), ignoreCase = true)
            )
    }

    private val localNetwork = MutableStateFlow(false)

    // Read before anything is connected: with a web view too old for it, no player is.
    private val webView = MutableStateFlow(readWebView())

    // What the hosts of the kept players stand for, and whether a player answers there, and lets the device in:
    // a player reached by a name of the user's own, or through another network, is not among the found ones.
    private val addresses = MutableStateFlow(emptyMap<String, Set<InetAddress>>())
    private val answers = MutableStateFlow(emptyMap<String, PlayerAnswer>())

    // The names the found players' IP addresses have in the local network's name servers, null for none; for as
    // long as the search runs. A found player is shown once its address is here: it is kept by what it is shown by.
    private val dnsNames = MutableStateFlow(emptyMap<String, String?>())
    private val attempt = MutableStateFlow(Attempt())
    private var asking: Job? = null

    @OptIn(ExperimentalCoroutinesApi::class)
    private val watching: Flow<Nothing> = localNetwork.flatMapLatest { allowed ->
        if (!allowed) {
            emptyFlow()
        } else {
            flow {
                discovery.start()
                try {
                    coroutineScope {
                        launch { lookUpDnsNames() }
                        launch { keepAnnouncedNames() }
                        checkSavedPlayers()
                    }
                } finally {
                    discovery.stop()
                    dnsNames.value = emptyMap()
                }
            }
        }
    }

    private val shown = combine(
        players.filterNotNull(),
        combine(discovery.state, dnsNames, ::Pair),
        addresses,
        answers,
        combine(attempt, webView, ::Pair)
    ) { players, (discovery, names), addresses, answers, (attempt, webView) ->
        val found = reachable(discovery, names)
        fun match(player: Player) = found.firstOrNull { it.isAt(player, addresses) }

        PlayersUiState(
            loaded = true,
            saved = players.map { player ->
                val match = match(player)
                val answer = answers[player.address]
                val hostShared = players.any { it !== player && it.host.equals(player.host, ignoreCase = true) }
                SavedPlayerItem(
                    player = player,
                    address = if (hostShared) player.address else player.shownHost,
                    online = if (match != null) true else answer?.reached,
                    // An open player refuses nobody, whatever token comes.
                    approval = match?.accessNeeded == true || answer == PlayerAnswer.AccessNeeded,
                    accessNeeded = answer == PlayerAnswer.AccessNeeded ||
                        match?.accessNeeded == true && player.token.isEmpty(),
                    outdated = match?.outdated == true || answer == PlayerAnswer.Outdated,
                    untrusted = answer is PlayerAnswer.Untrusted,
                    foreignName = answer == PlayerAnswer.ForeignName
                )
            },
            found = found
                .filter { candidate -> players.none { match(it) === candidate } }
                .sortedBy { it.player.name.lowercase() }
                .map {
                    FoundPlayerItem(
                        key = it.player.serviceName,
                        name = it.player.name,
                        host = it.host,
                        ip = if (it.dnsName != null) it.ip else null,
                        port = it.player.port,
                        accessNeeded = it.accessNeeded,
                        outdated = it.outdated || answers[hostAndPort(it.host, it.player.port)] == PlayerAnswer.Outdated
                    )
                },
            searching = discovery.searching,
            searchFailure = discovery.failure,
            connecting = attempt.connecting,
            unreachable = attempt.unreachable,
            access = attempt.access,
            webView = webView
        )
    }

    val uiState: StateFlow<PlayersUiState> = merge(watching, shown)
        .stateIn(viewModelScope, SharingStarted.WhileSubscribed(StopAfter), PlayersUiState())

    init {
        // The system ended the process with a player connected: the activity it brings back goes on with it.
        val restored: String? = savedState[Connected]
        if (connectedPlayer.id.value == null && restored != null) {
            connectedPlayer.resume(restored)
            viewModelScope.launch {
                val player = players.filterNotNull().first().firstOrNull { it.id == restored }
                if (connectedPlayer.id.value != restored || connectedPlayer.connection.value != null) return@launch
                if (player != null) connectedPlayer.connect(player) else disconnect()
            }
        }

        // The player marked for it is connected once, when the app starts with none connected. One that would
        // have to be asked to let the device in is left for the user to open.
        if (savedState.get<Boolean>(AutoConnectTried) != true) {
            viewModelScope.launch {
                // Nothing is reached before the local network is open to the app.
                localNetwork.first { it }
                val marked = players.filterNotNull().first().firstOrNull { it.autoConnect }
                val wanted = connectedPlayer.id.value == null && savedState.get<Boolean>(AutoConnectTried) != true
                if (marked != null && wanted) connect(marked.id, marked, ask = false)
                savedState[AutoConnectTried] = true
            }
        }
    }

    /** From Android 17 on the local network is behind a permission; the screen tells whether the app has it. */
    fun setLocalNetwork(allowed: Boolean) {
        localNetwork.value = allowed
    }

    /** The user may have updated the system's web view meanwhile. */
    fun checkWebView() {
        webView.value = readWebView()
    }

    /**
     * The user opens the player. One that lets in only the devices it has allowed is asked at once to allow this
     * one: opening it is the user's word for that.
     */
    fun connect(player: Player) = connect(player.id, player, ask = true)

    fun connect(found: FoundPlayerItem) = connect(
        found.key,
        Player(id = UUID.randomUUID().toString(), host = found.host, port = found.port, announcedName = found.name),
        ask = true
    )

    fun cancel() {
        asking?.cancel()
        pageRequest.value = null
        attempt.update { it.copy(connecting = null) }
    }

    /** Asks the player again, after a request that came to nothing. */
    fun retryAccess() {
        val wait = attempt.value.access ?: return
        requestAccess(wait.key, wait.player)
    }

    /**
     * The user asks on the page of the connected player of [id] to be let in: a player that answers anyone gives a
     * session more than everyone has. Once allowed, the player is connected anew with the token, and its page stays.
     */
    fun requestAccess(id: String) {
        val player = players.value?.firstOrNull { it.id == id } ?: return
        if (connectedPlayer.id.value == id) requestAccess(id, player)
    }

    /** Takes the request to be let in back, and closes what shows it. */
    fun cancelAccess() {
        asking?.cancel()
        attempt.update { it.copy(access = null) }
    }

    /** The user leaves the connected player for the list. */
    fun disconnect() {
        connectedPlayer.disconnect()
        savedState[Connected] = null
        pageRequest.value = null
    }

    /**
     * The user asks the page of the player of [playerId] to show [shown], from a notification of it: the app connects
     * the player, leaving another one, and its page shows it. The player may be gone meanwhile.
     */
    fun show(playerId: String, shown: Shown) {
        // Whatever the user asks for first, the player marked for the start no longer cuts in.
        savedState[AutoConnectTried] = true
        val connectedId = connectedPlayer.id.value
        // The list shows the connection being made, and what keeps it from being made: it is not there over a page.
        if (connectedId != null && connectedId != playerId) disconnect()
        pageRequest.value = PageRequest(playerId, shown)
        if (connectedId == playerId) return
        viewModelScope.launch {
            val player = players.filterNotNull().first().firstOrNull { it.id == playerId }
            if (player == null) {
                pageRequest.value = null
                return@launch
            }
            // Nothing is reached before the local network is open to the app.
            localNetwork.first { it }
            if (pageRequest.value?.playerId == playerId && connectedPlayer.id.value == null) {
                connect(player.id, player, ask = false)
            }
        }
    }

    /** The page has been told what to show. */
    fun shownOnPage() {
        pageRequest.value = null
    }

    /**
     * The connected player lets the device in no more: its session was ended there, the player now wants every
     * device allowed, or another player has its address for a while. The app leaves it, and its card says that
     * access is needed; the player is asked for it when the user opens it. The token is kept until another takes
     * its place: a player answers one it does not know as it answers none, and the one that knows it may be back.
     */
    fun accessRefused(id: String) {
        val player = players.value?.firstOrNull { it.id == id } ?: return
        if (connectedPlayer.id.value != id) return
        disconnect()
        answers.update { it + (player.address to PlayerAnswer.AccessNeeded) }
    }

    /**
     * The web view could not load the page of the connected player: the player is no longer connected, and
     * the list says of it what it says after a connection that got no answer.
     */
    fun loadFailed(id: String, reason: String) {
        if (connectedPlayer.id.value != id) return
        Log.i(Tag, "the page of the player did not load: $reason")
        disconnect()
        attempt.update { it.copy(unreachable = it.unreachable + id) }
    }

    /**
     * Has the player of [id] end the device's session, at the user's word on its page; then forgets the token and
     * leaves the player for the list, which keeps it. The next connection asks to be let in where the player lets in
     * only the devices it allowed.
     *
     * @throws IOException where the player did not end the session: no answer, or an [HttpStatusException].
     */
    suspend fun leave(id: String) {
        val player = players.value?.firstOrNull { it.id == id } ?: return
        PlayerAccess(player.http()).leave()
        withContext(NonCancellable) { store.forgetToken(id) }
        if (connectedPlayer.id.value == id) disconnect()
    }

    fun save(player: Player) {
        viewModelScope.launch { store.save(player) }
    }

    fun remove(id: String) {
        viewModelScope.launch { forgetPlayer(id) }
    }

    /** [ask]: whether a player that does not let the device in is asked to, which only the user's own step does. */
    private fun connect(key: String, player: Player, ask: Boolean) {
        // Whatever the user starts first, the player marked for the start no longer cuts in.
        savedState[AutoConnectTried] = true
        // The user connects another player than the one whose page was asked for.
        if (pageRequest.value?.playerId != player.id) pageRequest.value = null
        asking?.cancel()
        // The card at the top of the list says why nothing happens.
        if (!webView.value.usable) return
        attempt.update { it.copy(connecting = key, unreachable = it.unreachable - key, access = null) }
        asking = viewModelScope.launch {
            // With the token the device has, known to the player or not: one it does not know is answered as none.
            // A found player may announce a name no address is made of.
            val answer = try {
                askPlayer(player.root, player.token, ConnectTimeout)
            } catch (e: IllegalArgumentException) {
                PlayerAnswer.Unreachable("not a host: ${e.message}")
            }
            // What the user asked the page to show is asked of a page that opens now, not of one opened later.
            if (answer != PlayerAnswer.Ok) pageRequest.value = null
            when (answer) {
                PlayerAnswer.Ok -> {
                    answers.update { it + (player.address to PlayerAnswer.Ok) }
                    // A found player is kept from here on.
                    if (players.value?.contains(player) != true) store.save(player)
                    connectedPlayer.connect(player)
                    savedState[Connected] = player.id
                    attempt.update { it.copy(connecting = null) }
                }

                // The list says so of the player until the address answers otherwise. Opening one that does not let
                // the device in, be it another player at the address, asks it to: the token that comes then takes
                // the place of the one there was.
                PlayerAnswer.AccessNeeded, PlayerAnswer.Outdated, PlayerAnswer.ForeignName, is PlayerAnswer.Untrusted -> {
                    answers.update { it + (player.address to answer) }
                    if (ask && answer == PlayerAnswer.AccessNeeded) {
                        requestAccess(key, player)
                    } else {
                        attempt.update { it.copy(connecting = null) }
                    }
                }

                is PlayerAnswer.Unreachable -> attempt.update { it.copy(connecting = null, unreachable = it.unreachable + key) }
            }
        }
    }

    /**
     * Asks the player to let the device in, and waits for somebody to allow it there: the token that comes then is
     * kept with the player, and the connection goes on. Ended meanwhile, by the user or by another connection, it
     * takes the request back. A question on its way to the player is not cut off: the player may have taken the
     * request, or told its one answer, by then.
     */
    private fun requestAccess(key: String, player: Player) {
        fun show(step: AccessStep) = attempt.update { it.copy(connecting = null, access = AccessWait(key, player, step)) }

        asking?.cancel()
        show(AccessStep.Sending)
        asking = viewModelScope.launch {
            val access = PlayerAccess(PlayerHttp(player.root))
            val request = try {
                withContext(NonCancellable) { access.ask(deviceName()) }
            } catch (e: IOException) {
                Log.i(Tag, "the request for access was not taken: $e")
                show(AccessStep.Failed)
                return@launch
            } catch (e: SecurityException) {
                // The local network is behind a permission the user has not given.
                Log.i(Tag, "the request for access was not taken: $e")
                show(AccessStep.Failed)
                return@launch
            }
            val token = try {
                awaitToken(access, request, ::show) ?: return@launch
            } catch (e: CancellationException) {
                // Not this one, which is ended. A request the player did not hear taken back goes by itself in
                // ten minutes.
                viewModelScope.launch {
                    try {
                        access.withdraw(request.secret)
                    } catch (e: IOException) {
                        Log.i(Tag, "the request for access was not taken back: $e")
                    } catch (e: SecurityException) {
                        Log.i(Tag, "the request for access was not taken back: $e")
                    }
                }
                throw e
            }
            val kept = player.copy(token = token)
            // The session is there from the answer on: its token is kept whatever ends the wait now. A found player
            // is kept with it.
            val wait = coroutineContext.job
            withContext(NonCancellable) {
                if (players.value?.any { it.id == kept.id } != true) store.save(kept)
                store.setToken(kept.id, token)
                // Ended as the answer came, the wait does not connect: the token is used once all the same, for the
                // player keeps a session only once its device has used the token.
                if (wait.isCancelled) askPlayer(kept.root, token, ConnectTimeout)
            }
            coroutineContext.ensureActive()
            attempt.update { it.copy(access = null) }
            // Kept by now, the player is known by its id, a found one too.
            connect(kept.id, kept, ask = false)
        }
    }

    /**
     * Asks now and then what became of [request], for the player holds no connection open for it, until the
     * answer comes: the token, or null with the outcome told to [show]. Without the player the request waits on, for
     * as long as the player would keep it.
     */
    private suspend fun awaitToken(access: PlayerAccess, request: AccessRequest, show: (AccessStep) -> Unit): String? {
        var hasManagers = request.hasManagers
        var heardAt = SystemClock.elapsedRealtime()
        while (true) {
            coroutineContext.ensureActive()
            show(AccessStep.Waiting(request.name, request.address, request.host, hasManagers))
            val answer = try {
                withContext(NonCancellable) { access.answer(request.secret) }
            } catch (e: HttpStatusException) {
                Log.i(Tag, "the request for access failed: $e")
                show(AccessStep.Failed)
                return null
            } catch (e: ProtocolException) {
                Log.i(Tag, "the request for access failed: $e")
                show(AccessStep.Failed)
                return null
            } catch (_: IOException) {
                null
            } catch (_: SecurityException) {
                // The local network is behind a permission the user has taken back.
                null
            }
            if (answer != null) heardAt = SystemClock.elapsedRealtime()
            when (answer) {
                null -> if (SystemClock.elapsedRealtime() - heardAt > AccessRequestLifetime) {
                    show(AccessStep.Expired)
                    return null
                }

                is AccessAnswer.Pending -> hasManagers = answer.hasManagers
                is AccessAnswer.Allowed -> return answer.token

                AccessAnswer.Declined -> {
                    show(AccessStep.Declined)
                    return null
                }

                AccessAnswer.Gone -> {
                    show(AccessStep.Expired)
                    return null
                }
            }
            delay(AccessPollInterval)
        }
    }

    private fun reachable(discovery: DiscoveryState, dnsNames: Map<String, String?>): List<Found> =
        discovery.players.values.mapNotNull { player ->
            ipOf(player)?.takeIf { it in dnsNames }?.let { Found(player, it, dnsNames[it]) }
        }

    private fun ipOf(player: DiscoveredPlayer): String? =
        player.addresses.firstOrNull { it is Inet4Address }?.hostAddress

    /** Looks the name of each found player's IP address up once, for as long as it runs. */
    private suspend fun lookUpDnsNames(): Nothing = coroutineScope {
        val asked = HashSet<String>()
        discovery.state.collect { state ->
            for (ip in state.players.values.mapNotNull(::ipOf)) {
                if (asked.add(ip)) launch { dnsNameOf(ip).let { name -> dnsNames.update { it + (ip to name) } } }
            }
        }
    }

    /** Asks the kept players now and then whether they are there, for as long as it runs. */
    private suspend fun checkSavedPlayers() {
        players.filterNotNull()
            .map { players -> players.map { Target(it.host, it.address, it.root, it.token) }.distinct() }
            .distinctUntilChanged()
            .collectLatest { targets ->
                while (true) {
                    coroutineScope {
                        for (host in targets.map { it.host }.distinct()) {
                            launch {
                                val found = resolveHost(host)
                                addresses.update { it + (host to found) }
                            }
                        }
                        // As the device: a session ended at the player shows on the card before it is opened.
                        for (target in targets) {
                            launch {
                                val answer = askPlayer(target.root, target.token, ConnectTimeout)
                                answers.update { it + (target.address to answer) }
                            }
                        }
                    }
                    delay(CheckInterval)
                }
            }
    }

    // A kept player as its check asks it: [address] names its answer.
    private data class Target(val host: String, val address: String, val root: HttpUrl, val token: String)

    /** Keeps the name a found player announces with the kept player it is, for when it is not found. */
    private suspend fun keepAnnouncedNames() {
        combine(players.filterNotNull(), discovery.state, dnsNames, addresses) { players, discovery, names, addresses ->
            val found = reachable(discovery, names)
            players.mapNotNull { player ->
                val name = found.firstOrNull { it.isAt(player, addresses) }?.player?.name
                if (name.isNullOrEmpty() || name == player.announcedName) null else player.copy(announcedName = name)
            }
        }.collect { renamed -> renamed.forEach { store.save(it) } }
    }

    companion object {
        private const val Tag = "Players"
        private const val AutoConnectTried = "autoConnectTried"
        private const val Connected = "connected"
        private const val ConnectTimeout = 5000L
        private const val CheckInterval = 15_000L
        private const val AccessPollInterval = 2000L

        // As long as the player keeps a request nobody answered (`docs/web-api.md`).
        private const val AccessRequestLifetime = 10 * 60_000L

        // The search outlives a turn of the screen and a short look at another one.
        private const val StopAfter = 5000L

        val Factory = viewModelFactory {
            initializer {
                val app = this[APPLICATION_KEY] as App
                PlayersViewModel(
                    app.players,
                    PlayerDiscovery(app),
                    app.connected,
                    createSavedStateHandle(),
                    deviceName = { deviceName(app) },
                    forgetPlayer = app::forgetPlayer
                ) {
                    systemWebView(app)
                }
            }
        }
    }
}
