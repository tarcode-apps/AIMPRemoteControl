package com.tarasovlabs.aimpremotecontrol.playerdata

import android.content.Context
import androidx.datastore.core.DataStore
import androidx.datastore.dataStoreFile
import com.tarasovlabs.aimpremotecontrol.players.Player
import com.tarasovlabs.aimpremotecontrol.players.jsonStore
import java.io.File
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.CoroutineStart
import kotlinx.coroutines.Deferred
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.async
import kotlinx.coroutines.cancelAndJoin
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.job
import kotlinx.coroutines.withContext
import kotlinx.serialization.serializer

/** How many settings of a player the app keeps, how long their keys and values may be, and all of them together. */
const val MaxSettings = 256
const val MaxSettingKey = 128
const val MaxSettingValue = 65_536
const val MaxSettingsLength = 1024 * 1024

/** The settings with [key] set to [value], or without it for null; null where they would be beyond the limits. */
fun Map<String, String>.withSetting(key: String, value: String?): Map<String, String>? = when {
    key.isEmpty() || key.length > MaxSettingKey -> null
    value == null -> this - key
    value.length > MaxSettingValue -> null
    key !in this && size >= MaxSettings -> null
    else -> (this + (key to value)).takeIf { set ->
        set.entries.sumOf { it.key.length + it.value.length } <= MaxSettingsLength
    }
}

/**
 * What the app keeps of one player for its web client, which keeps none of its own in the app
 * (`docs/android-bridge.md`): the settings of its screens, as text only the client reads, and the favorites.
 *
 * A change is made after those asked for before it, off the thread that asks, and whether or not anybody waits for
 * what became of it.
 */
interface PlayerData {
    val settings: Flow<Map<String, String>>

    /** Keeps the setting, or none for null. False where it is beyond the limits, and is not kept. */
    fun setSetting(key: String, value: String?): Deferred<Boolean>

    val favorites: Flow<FavoritesList>

    /** Makes the change, where [revision] is that of the favorites or is null: see [FavoritesList.changed]. */
    fun changeFavorites(change: FavoritesChange, revision: Long? = null): Deferred<FavoritesOutcome>
}

/**
 * The [PlayerData] of every player, in files of their own: they stay when the player is given another address, and go
 * with it. The backup takes them (`res/xml/data_extraction_rules.xml`); they open no player.
 */
class PlayerDataStore(private val context: Context) {
    private val open = HashMap<String, Stored>()

    @Synchronized
    fun of(playerId: String): PlayerData = open.getOrPut(playerId) { Stored(folder(playerId)) }

    /** Forgets what is kept of the player. */
    suspend fun remove(playerId: String) {
        val folder = folder(playerId)
        synchronized(this) { open.remove(playerId) }?.close()
        withContext(Dispatchers.IO) { folder.deleteRecursively() }
    }

    // The id names a folder, which goes with all that is in it: only the app's own, a UUID, is taken for one.
    private fun folder(playerId: String): File {
        require(Player.Id.matches(playerId)) { "not the id of a player" }
        return context.dataStoreFile("player/$playerId")
    }

    private class Stored(folder: File) : PlayerData {
        private val scope = CoroutineScope(Dispatchers.IO + SupervisorJob())
        private val favoritesStore: DataStore<FavoritesList> =
            jsonStore(FavoritesList(), serializer(), scope, FavoritesList::withoutUnreadable) {
                folder.resolve("favorites.json")
            }
        private val settingsStore: DataStore<Map<String, String>> =
            jsonStore(emptyMap(), serializer(), scope) { folder.resolve("settings.json") }

        override val settings: Flow<Map<String, String>> = settingsStore.data
        override val favorites: Flow<FavoritesList> = favoritesStore.data

        override fun setSetting(key: String, value: String?): Deferred<Boolean> = changing {
            var kept = false
            settingsStore.updateData { settings ->
                val changed = settings.withSetting(key, value)
                kept = changed != null
                changed ?: settings
            }
            kept
        }

        override fun changeFavorites(change: FavoritesChange, revision: Long?): Deferred<FavoritesOutcome> = changing {
            lateinit var outcome: FavoritesOutcome
            favoritesStore.updateData { list -> list.changed(change, revision).also { outcome = it }.list }
            outcome
        }

        // Begun where it is asked for, as far as the queue of DataStore, which makes the changes one by one in the
        // order they come; the change itself is made and written on the scope's threads.
        private fun <T> changing(change: suspend () -> T): Deferred<T> =
            scope.async(start = CoroutineStart.UNDISPATCHED) { change() }

        /** Ends the writing: nothing is written after it returns. */
        suspend fun close() = scope.coroutineContext.job.cancelAndJoin()
    }
}
