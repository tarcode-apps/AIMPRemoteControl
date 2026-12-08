package com.tarasovlabs.aimpremotecontrol.ui

import android.util.Log
import androidx.lifecycle.SavedStateHandle
import androidx.lifecycle.ViewModel
import androidx.lifecycle.ViewModelProvider.AndroidViewModelFactory.Companion.APPLICATION_KEY
import androidx.lifecycle.createSavedStateHandle
import androidx.lifecycle.viewModelScope
import androidx.lifecycle.viewmodel.initializer
import androidx.lifecycle.viewmodel.viewModelFactory
import com.tarasovlabs.aimpremotecontrol.App
import com.tarasovlabs.aimpremotecontrol.discovery.DiscoveredPlayer
import com.tarasovlabs.aimpremotecontrol.discovery.DiscoveryState
import com.tarasovlabs.aimpremotecontrol.discovery.PlayerDiscovery
import com.tarasovlabs.aimpremotecontrol.network.DigestAuth
import com.tarasovlabs.aimpremotecontrol.network.PlayerAnswer
import com.tarasovlabs.aimpremotecontrol.network.askPlayer
import com.tarasovlabs.aimpremotecontrol.network.dnsNameOf
import com.tarasovlabs.aimpremotecontrol.network.pluginSupported
import com.tarasovlabs.aimpremotecontrol.network.resolveHost
import com.tarasovlabs.aimpremotecontrol.player.ConnectedPlayer
import com.tarasovlabs.aimpremotecontrol.player.PlayerConnection
import com.tarasovlabs.aimpremotecontrol.players.Player
import com.tarasovlabs.aimpremotecontrol.players.PlayersStore
import com.tarasovlabs.aimpremotecontrol.players.hostAndPort
import java.net.Inet4Address
import java.net.InetAddress
import java.util.UUID
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.Job
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.delay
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

/**
 * A kept player as the list shows it. [online] is null while nothing is known yet; [outdated] says that its
 * plugin is older than the app works with. The [address] it shows is its host, with the port only where another
 * kept player is at the same host: the port told the found players apart, and once kept it is clutter.
 */
data class SavedPlayerItem(
    val player: Player,
    val address: String,
    val online: Boolean?,
    val loginNeeded: Boolean,
    val outdated: Boolean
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
    val loginNeeded: Boolean,
    val outdated: Boolean
) {
    val address: String get() = hostAndPort(host, port)
}

/** A login the user is asked for, to go on with the connection that [key] names. */
data class LoginRequest(val key: String, val player: Player, val refused: Boolean)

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
    val loginRequest: LoginRequest? = null,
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

    // The playlist the user asked to see, of a player that may not be connected yet.
    private data class PlaylistRequest(val playerId: String, val playlistId: String)

    private val playlistRequest = MutableStateFlow<PlaylistRequest?>(null)

    /** The playlist the page of the connected player is to show, until it is told ([playlistShown]). */
    val shownPlaylist: Flow<String?> = combine(playlistRequest, connected) { request, id ->
        request?.takeIf { it.playerId == id }?.playlistId
    }

    private data class Attempt(
        val connecting: String? = null,
        val unreachable: Set<String> = emptySet(),
        val loginRequest: LoginRequest? = null
    )

    /**
     * A found player with the address the app would reach it at: the plugin listens on IPv4 only. The name that
     * address has in the local network's name servers is what the app reaches it by, where there is one.
     */
    private class Found(val player: DiscoveredPlayer, val ip: String, val dnsName: String?) {
        val host: String get() = dnsName ?: ip
        val loginNeeded: Boolean get() = player.attributes["auth"] == "1"
        val outdated: Boolean get() = !pluginSupported(player.attributes["version"])

        /**
         * Whether this is the kept [kept]: at one of its addresses, at one that what the kept host stands for
         * ([addresses]) has, or by its name, whether the name stands for anything now or not.
         */
        fun isAt(kept: Player, addresses: Map<String, Set<InetAddress>>): Boolean =
            player.isAt(kept.host, kept.port, addresses[kept.host].orEmpty()) ||
                kept.port == player.port && dnsName.equals(kept.host.removeSuffix("."), ignoreCase = true)
    }

    private val localNetwork = MutableStateFlow(false)

    // Read before anything is connected: with a web view too old for it, no player is.
    private val webView = MutableStateFlow(readWebView())

    // What the hosts of the kept players stand for, and whether a player answers there: a player reached
    // by a name of the user's own, or through another network, is not among the found ones.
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
                    address = if (hostShared) player.address else player.host,
                    online = if (match != null) true else answer?.reached,
                    loginNeeded = match?.loginNeeded == true || answer == PlayerAnswer.LoginNeeded,
                    outdated = match?.outdated == true || answer == PlayerAnswer.Outdated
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
                        loginNeeded = it.loginNeeded,
                        outdated = it.outdated || answers[hostAndPort(it.host, it.player.port)] == PlayerAnswer.Outdated
                    )
                },
            searching = discovery.searching,
            searchFailure = discovery.failure,
            connecting = attempt.connecting,
            unreachable = attempt.unreachable,
            loginRequest = attempt.loginRequest,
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

        // The player marked for it is connected once, when the app starts with none connected.
        if (savedState.get<Boolean>(AutoConnectTried) != true) {
            viewModelScope.launch {
                // Nothing is reached before the local network is open to the app.
                localNetwork.first { it }
                val marked = players.filterNotNull().first().firstOrNull { it.autoConnect }
                val wanted = connectedPlayer.id.value == null && savedState.get<Boolean>(AutoConnectTried) != true
                if (marked != null && wanted) connect(marked)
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

    fun connect(player: Player) = connect(player.id, player)

    fun connect(found: FoundPlayerItem) = connect(
        found.key,
        Player(id = UUID.randomUUID().toString(), host = found.host, port = found.port, announcedName = found.name)
    )

    fun cancel() {
        asking?.cancel()
        attempt.update { it.copy(connecting = null) }
    }

    /** Goes on with the connection the login was asked for. Of the password, only its digest is kept. */
    fun signIn(login: String, password: String) {
        val request = attempt.value.loginRequest ?: return
        val digest = if (login.isEmpty()) "" else DigestAuth.passwordDigest(login, password)
        connect(request.key, request.player.copy(login = login, passwordDigest = digest))
    }

    fun dismissLogin() {
        attempt.update { it.copy(loginRequest = null) }
    }

    /** The user leaves the connected player for the list. */
    fun disconnect() {
        connectedPlayer.disconnect()
        savedState[Connected] = null
        playlistRequest.value = null
    }

    /**
     * The user asks for [playlistId] of the player of [playerId], from the notification of an upload to it: the app
     * connects the player, leaving another one, and its page shows the playlist. The player may be gone meanwhile.
     */
    fun showPlaylist(playerId: String, playlistId: String) {
        // Whatever the user asks for first, the player marked for the start no longer cuts in.
        savedState[AutoConnectTried] = true
        val connectedId = connectedPlayer.id.value
        // The list shows the connection being made, and what keeps it from being made: it is not there over a page.
        if (connectedId != null && connectedId != playerId) disconnect()
        playlistRequest.value = PlaylistRequest(playerId, playlistId)
        if (connectedId == playerId) return
        viewModelScope.launch {
            val player = players.filterNotNull().first().firstOrNull { it.id == playerId }
            if (player == null) {
                playlistRequest.value = null
                return@launch
            }
            // Nothing is reached before the local network is open to the app.
            localNetwork.first { it }
            if (playlistRequest.value?.playerId == playerId && connectedPlayer.id.value == null) connect(player)
        }
    }

    /** The page has been told of the playlist. */
    fun playlistShown() {
        playlistRequest.value = null
    }

    /** The connected player takes the kept login no more: it is asked for again. */
    fun loginRefused(id: String) {
        val player = players.value?.firstOrNull { it.id == id } ?: return
        if (connectedPlayer.id.value == id) disconnect()
        attempt.update { it.copy(loginRequest = LoginRequest(player.id, player, refused = true)) }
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

    fun save(player: Player) {
        viewModelScope.launch { store.save(player) }
    }

    fun remove(id: String) {
        viewModelScope.launch { store.remove(id) }
    }

    private fun connect(key: String, player: Player) {
        // Whatever the user starts first, the player marked for the start no longer cuts in.
        savedState[AutoConnectTried] = true
        // The user connects another player than the one whose playlist was asked for.
        if (playlistRequest.value?.playerId != player.id) playlistRequest.value = null
        asking?.cancel()
        // The card at the top of the list says why nothing happens.
        if (!webView.value.usable) return
        attempt.update { it.copy(connecting = key, unreachable = it.unreachable - key, loginRequest = null) }
        asking = viewModelScope.launch {
            when (askPlayer(player.host, player.port, player.login, player.passwordDigest, ConnectTimeout)) {
                PlayerAnswer.Ok -> {
                    // A found player is kept from here on, and so is a login that has just worked.
                    if (players.value?.contains(player) != true) store.save(player)
                    connectedPlayer.connect(player)
                    savedState[Connected] = player.id
                    attempt.update { it.copy(connecting = null) }
                }

                PlayerAnswer.LoginNeeded -> askLogin(key, player, refused = false)
                PlayerAnswer.LoginRefused -> askLogin(key, player, refused = true)
                PlayerAnswer.Outdated -> {
                    // The list says so of the player until the address answers otherwise.
                    answers.update { it + (player.address to PlayerAnswer.Outdated) }
                    attempt.update { it.copy(connecting = null) }
                }

                is PlayerAnswer.Unreachable -> attempt.update { it.copy(connecting = null, unreachable = it.unreachable + key) }
            }
        }
    }

    private fun askLogin(key: String, player: Player, refused: Boolean) {
        attempt.update { it.copy(connecting = null, loginRequest = LoginRequest(key, player, refused)) }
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
            .map { players -> players.map { it.host to it.port }.distinct() }
            .distinctUntilChanged()
            .collectLatest { targets ->
                while (true) {
                    coroutineScope {
                        for ((host, port) in targets) {
                            launch {
                                val found = resolveHost(host)
                                addresses.update { it + (host to found) }
                            }
                            launch {
                                val answer = askPlayer(host, port, "", "", ConnectTimeout)
                                answers.update { it + ("$host:$port" to answer) }
                            }
                        }
                    }
                    delay(CheckInterval)
                }
            }
    }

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

        // The search outlives a turn of the screen and a short look at another one.
        private const val StopAfter = 5000L

        val Factory = viewModelFactory {
            initializer {
                val app = this[APPLICATION_KEY] as App
                PlayersViewModel(app.players, PlayerDiscovery(app), app.connected, createSavedStateHandle()) {
                    systemWebView(app)
                }
            }
        }
    }
}
