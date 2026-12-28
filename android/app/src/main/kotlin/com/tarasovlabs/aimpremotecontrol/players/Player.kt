package com.tarasovlabs.aimpremotecontrol.players

import com.tarasovlabs.aimpremotecontrol.network.PlayerHttp
import com.tarasovlabs.aimpremotecontrol.network.playerRoot
import kotlinx.serialization.Serializable
import kotlinx.serialization.Transient
import okhttp3.HttpUrl

/** In the order the user chooses from. */
enum class PlayerIcon { Desktop, Laptop, LivingRoom, Study, Bedroom, Kitchen, Garage, Home, Speaker, Tv, Headphones, Music }

/** What happens to a player while a call rings or goes on. */
enum class CallAction { None, LowerVolume, Pause }

/**
 * A player the user keeps. It is its address and nothing more: the app connects to [host] and [port] as they
 * are, whatever the search finds; with [https], through a proxy that encrypts, whose certificate is checked as a
 * browser checks it.
 */
@Serializable
data class Player(
    /** Of this record in the app; the player knows nothing of it. */
    val id: String,
    val host: String,
    val port: Int = DefaultPort,
    val https: Boolean = false,
    val name: String = "",
    /** The name the player announced when it was last found, shown while the user has given none. */
    val announcedName: String = "",
    val icon: PlayerIcon = PlayerIcon.Desktop,
    /**
     * The token of the session the player opened for this device once it was allowed (`docs/web-api.md`, Access);
     * empty where it has none. Kept apart from the rest, see [PlayersStore].
     */
    @Transient val token: String = "",
    /** At most one player has it. */
    val autoConnect: Boolean = false,
    val callAction: CallAction = CallAction.None,
    /** Percent of the full volume, for [CallAction.LowerVolume]. */
    val callVolume: Int = DefaultCallVolume
) {
    val title: String get() = name.ifEmpty { announcedName.ifEmpty { host } }
    val address: String get() = shownAddress(host, port, https)

    /** The host as a card shows it, with the scheme before it where that is HTTPS. */
    val shownHost: String get() = if (https) typedHost(host, https = true) else host

    /**
     * The root of the player's addresses, where its web client is.
     *
     * @throws IllegalArgumentException when [host] cannot be a host; the app keeps no such player.
     */
    val root: HttpUrl get() = playerRoot(host, port, https)

    /** The requests to the player as the device it let in, where it did. */
    fun http(): PlayerHttp = PlayerHttp(root, token)

    companion object {
        /** An id as the app gives it: a UUID. */
        val Id = Regex("[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}")
        const val DefaultPort = 3333
        val Ports = 1..65535
        const val DefaultCallVolume = 15
    }
}

/**
 * The players of a file without those the app could not keep: one whose id is not the app's or is that of a player
 * before it, and one whose [Player.host] and [Player.port] are no address to connect to.
 */
internal fun List<Player>.withoutUnreadable(): List<Player> =
    filter { Player.Id.matches(it.id) && it.hasAddress }.distinctBy { it.id }

private val Player.hasAddress: Boolean
    get() = try {
        root
        true
    } catch (_: IllegalArgumentException) {
        false
    }
