package com.tarasovlabs.aimpremotecontrol.players

import com.tarasovlabs.aimpremotecontrol.network.playerRoot
import kotlinx.serialization.Serializable
import kotlinx.serialization.Transient

/** In the order the user chooses from. */
enum class PlayerIcon { Desktop, Laptop, LivingRoom, Study, Bedroom, Kitchen, Garage, Home, Speaker, Tv, Headphones, Music }

/** What happens to a player while a call rings or goes on. */
enum class CallAction { None, LowerVolume, Pause }

/**
 * A player the user keeps. It is its address and nothing more: the app connects to [host] and [port] as they
 * are, whatever the search finds.
 */
@Serializable
data class Player(
    /** Of this record in the app; the player knows nothing of it. */
    val id: String,
    val host: String,
    val port: Int = DefaultPort,
    val name: String = "",
    /** The name the player announced when it was last found, shown while the user has given none. */
    val announcedName: String = "",
    val icon: PlayerIcon = PlayerIcon.Desktop,
    val login: String = "",
    /**
     * What is kept of the password of [login]: its digest (`DigestAuth.passwordDigest`), made for that login; empty
     * when none is kept. The password itself is not. Kept apart from the rest, see [PlayersStore].
     */
    @Transient val passwordDigest: String = "",
    /** At most one player has it. */
    val autoConnect: Boolean = false,
    val callAction: CallAction = CallAction.None,
    /** Percent of the full volume, for [CallAction.LowerVolume]. */
    val callVolume: Int = DefaultCallVolume
) {
    val title: String get() = name.ifEmpty { announcedName.ifEmpty { host } }
    val address: String get() = hostAndPort(host, port)

    /** Whether the app has a login to sign with. */
    val signsIn: Boolean get() = login.isNotEmpty() && passwordDigest.isNotEmpty()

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
        playerRoot(host, port)
        true
    } catch (_: IllegalArgumentException) {
        false
    }
