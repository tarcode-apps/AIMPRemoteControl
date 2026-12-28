package com.tarasovlabs.aimpremotecontrol.players

import android.content.Context
import androidx.datastore.dataStoreFile
import com.tarasovlabs.aimpremotecontrol.network.isToken
import com.tarasovlabs.aimpremotecontrol.playerdata.PlayerDataStore
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.combine
import kotlinx.serialization.serializer

/**
 * The players the user keeps, in files of the app.
 *
 * The tokens of the device's sessions are in a file of their own, by the id of the player: each lets in to its
 * player, so a backup of the app takes them only in a transfer from one device to another, never to the cloud. A
 * token that could go in no header is left out as the file is read.
 * The rules are in `res/xml/data_extraction_rules.xml` and `backup_rules.xml`, which name both files.
 */
class PlayersStore(context: Context, private val playerData: PlayerDataStore) {
    private val list = jsonStore(emptyList(), serializer(), withoutUnreadable = List<Player>::withoutUnreadable) {
        context.dataStoreFile("players.json")
    }
    private val tokens = jsonStore<Map<String, String>>(
        emptyMap(),
        serializer(),
        withoutUnreadable = { kept -> kept.filterValues(::isToken) }
    ) {
        context.dataStoreFile("tokens.json")
    }

    val players: Flow<List<Player>> = list.data.combine(tokens.data) { saved, secrets ->
        saved.map { it.copy(token = secrets[it.id].orEmpty()) }
    }

    /**
     * Adds the player, or replaces the one with its id. Its token is not touched: a caller holds the player as it was
     * when it read the list, and would put back a token that has been changed since.
     */
    suspend fun save(player: Player) {
        list.updateData { saved ->
            val others = if (player.autoConnect) saved.map { it.copy(autoConnect = false) } else saved
            if (others.any { it.id == player.id }) {
                others.map { if (it.id == player.id) player else it }
            } else {
                others + player
            }
        }
    }

    /** Keeps the token the player of [id] gave the device. */
    suspend fun setToken(id: String, token: String) {
        tokens.updateData { secrets -> secrets + (id to token) }
    }

    suspend fun forgetToken(id: String) {
        tokens.updateData { secrets -> secrets - id }
    }

    /**
     * Forgets the player, and first what the app keeps of it for its web client and its token: left behind by a
     * removal that was cut short, nothing would name them.
     */
    suspend fun remove(id: String) {
        playerData.remove(id)
        tokens.updateData { secrets -> secrets - id }
        list.updateData { saved -> saved.filter { it.id != id } }
    }
}
