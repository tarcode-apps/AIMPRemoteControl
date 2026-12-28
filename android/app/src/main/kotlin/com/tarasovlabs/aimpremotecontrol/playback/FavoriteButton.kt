package com.tarasovlabs.aimpremotecontrol.playback

import com.tarasovlabs.aimpremotecontrol.player.ConnectedPlayer
import com.tarasovlabs.aimpremotecontrol.player.PlayerApi
import com.tarasovlabs.aimpremotecontrol.playerdata.FavoritesChange
import com.tarasovlabs.aimpremotecontrol.playerdata.FavoritesRefusal
import com.tarasovlabs.aimpremotecontrol.playerdata.PlayerDataStore
import java.io.IOException
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.combine
import kotlinx.coroutines.flow.distinctUntilChanged
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.flow.flatMapLatest
import kotlinx.coroutines.flow.flowOf

/**
 * Whether the track the connected player is on is a favorite; null while none is connected, or it is on no track the
 * player could be asked for: a player whose state names no item of a playlist.
 */
@OptIn(ExperimentalCoroutinesApi::class)
fun ConnectedPlayer.trackIsFavorite(store: PlayerDataStore): Flow<Boolean?> = combine(
    connection.flatMapLatest { it?.state ?: flowOf(null) },
    id.flatMapLatest { id -> id?.let { store.of(it).favorites } ?: flowOf(null) }
) { state, favorites ->
    state?.track?.takeIf { it.index >= 0 }?.let { favorites?.has(it.fileUri) }
}.distinctUntilChanged()

/**
 * Adds the track the connected player is on to its favorites, or takes it out, as the heart of the web client's player
 * does; the client is told of the change. Returns why it was not made, where it was not.
 *
 * @throws IOException where the player does not give the track's details, or the favorites cannot be kept.
 */
suspend fun ConnectedPlayer.toggleFavorite(store: PlayerDataStore): FavoritesRefusal? {
    val id = id.value ?: return null
    val connection = connection.value ?: return null
    val track = connection.state.value?.track ?: return null
    val data = store.of(id)
    val change = if (data.favorites.first().has(track.fileUri)) {
        FavoritesChange.Remove(listOf(track.fileUri))
    } else {
        FavoritesChange.Add(listOf(PlayerApi(connection.http).favoriteRecord(track)))
    }
    return data.changeFavorites(change).await().refusal
}
