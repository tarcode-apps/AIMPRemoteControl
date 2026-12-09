package com.tarasovlabs.aimpremotecontrol.players

import android.content.Context
import androidx.datastore.dataStoreFile
import com.tarasovlabs.aimpremotecontrol.playerdata.PlayerDataStore
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.combine
import kotlinx.serialization.serializer

/**
 * The players the user keeps, in files of the app.
 *
 * The digests of the passwords are in a file of their own, by the id of the player: each signs in to its player, so a
 * backup of the app takes them only where nobody but the user can read the copy, and before Android 12 it can take
 * the list without them.
 * The rules are in `res/xml/data_extraction_rules.xml` and `backup_rules.xml`, which name both files.
 */
class PlayersStore(context: Context, private val playerData: PlayerDataStore) {
    private val list = jsonStore(emptyList(), serializer(), withoutUnreadable = List<Player>::withoutUnreadable) {
        context.dataStoreFile("players.json")
    }
    private val digests = jsonStore<Map<String, String>>(emptyMap(), serializer()) {
        context.dataStoreFile("digests.json")
    }

    val players: Flow<List<Player>> = list.data.combine(digests.data) { saved, secrets ->
        saved.map { it.copy(passwordDigest = secrets[it.id].orEmpty()) }
    }

    /** Adds the player, or replaces the one with its id. */
    suspend fun save(player: Player) {
        digests.updateData { secrets ->
            if (player.passwordDigest.isEmpty()) secrets - player.id else secrets + (player.id to player.passwordDigest)
        }
        list.updateData { saved ->
            val others = if (player.autoConnect) saved.map { it.copy(autoConnect = false) } else saved
            if (others.any { it.id == player.id }) {
                others.map { if (it.id == player.id) player else it }
            } else {
                others + player
            }
        }
    }

    /**
     * Forgets the player, and first what the app keeps of it for its web client: left behind by a removal that was
     * cut short, nothing would name it.
     */
    suspend fun remove(id: String) {
        playerData.remove(id)
        list.updateData { saved -> saved.filter { it.id != id } }
        digests.updateData { secrets -> secrets - id }
    }
}
