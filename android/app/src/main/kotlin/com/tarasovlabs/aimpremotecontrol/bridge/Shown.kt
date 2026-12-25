package com.tarasovlabs.aimpremotecontrol.bridge

/** What the user asks the page to show from outside it: a notification the user tapped. */
sealed interface Shown {
    /** The playlist the files of an upload went to. */
    data class Playlist(val id: String) : Shown

    /** The connections of the player, and the request of [requestId] there, of a device that waits to be let in. */
    data class Connections(val requestId: String) : Shown
}
