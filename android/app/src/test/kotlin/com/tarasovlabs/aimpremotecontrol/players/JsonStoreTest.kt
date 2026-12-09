package com.tarasovlabs.aimpremotecontrol.players

import androidx.datastore.core.DataStore
import com.tarasovlabs.aimpremotecontrol.playerdata.FavoritesList
import com.tarasovlabs.aimpremotecontrol.playerdata.fileUri
import java.io.File
import java.util.concurrent.CopyOnWriteArrayList
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.cancel
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.runBlocking
import kotlinx.serialization.KSerializer
import kotlinx.serialization.serializer
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder

class JsonStoreTest {
    @get:Rule
    val folder = TemporaryFolder()

    private val scope = CoroutineScope(Dispatchers.IO)
    private val logged = CopyOnWriteArrayList<String>()

    @After
    fun close() = scope.cancel()

    /** The store of a file that holds [text], and the file. */
    private fun <T> stored(
        text: String,
        empty: T,
        serializer: KSerializer<T>,
        withoutUnreadable: (T) -> T = { it }
    ): Pair<DataStore<T>, File> {
        val file = folder.newFile().apply { writeText(text) }
        return jsonStore(empty, serializer, scope, withoutUnreadable, { message, _ -> logged += message }) { file } to
            file
    }

    private fun players(text: String) =
        stored(text, emptyList(), serializer<List<Player>>(), List<Player>::withoutUnreadable)

    private fun favorites(text: String) =
        stored(text, FavoritesList(), serializer<FavoritesList>(), FavoritesList::withoutUnreadable)

    private fun <T> DataStore<T>.read(): T = runBlocking { data.first() }

    @Test
    fun forgetsAFileThatIsNoJson() {
        for (text in listOf("", "[{\"id\":\"$Id\",\"host\":\"pc.lo", "\u0000\u0000\u0000", "{\"players\":[]}", "[1,2]")) {
            val (store, file) = players(text)

            assertEquals(emptyList<Player>(), store.read())

            // The file is as a new one, and is written as any other.
            assertEquals("[]", file.readText())
            val player = Player(Id, "pc.local")
            assertEquals(listOf(player), runBlocking { store.updateData { it + player } })
            assertEquals("""[{"id":"$Id","host":"pc.local"}]""", file.readText())
        }
        assertEquals(5, logged.size)
    }

    @Test
    fun readsWhatANewerAppWrote() {
        val (store) = players("""[{"id":"$Id","host":"pc.local","icon":"Spaceship","shelf":{"row":3}}]""")

        assertEquals(listOf(Player(Id, "pc.local", icon = PlayerIcon.Desktop)), store.read())
        assertEquals(emptyList<String>(), logged)
    }

    @Test
    fun leavesOutThePlayersItCouldNotKeep() {
        val other = Id.replace('a', 'b')
        val (store) = players(
            """[
            {"id":"$Id","host":"pc.local","name":"Kept"},
            {"id":"../../files","host":"pc.local"},
            {"id":"${Id.uppercase()}","host":"pc.local"},
            {"id":"$Id","host":"pc.local","name":"Twice"},
            {"id":"$other","host":""},
            {"id":"$other","host":"my pc"},
            {"id":"$other","host":"pc.local","port":0},
            {"id":"$other","host":"pc.local","port":65536},
            {"id":"$other","host":"fe80::1","port":3334}
            ]"""
        )

        assertEquals(listOf(Player(Id, "pc.local", name = "Kept"), Player(other, "fe80::1", 3334)), store.read())
        assertEquals(1, logged.size)
    }

    @Test
    fun leavesOutTheFavoritesItCouldNotKeep() {
        val deep = "[".repeat(8) + "]".repeat(8)
        val (store) = favorites(
            """{"revision":7,"records":[
            {"fileUri":"A","displayText":"Kept","more":{"of":[1,true,null]}},
            {"displayText":"No file"},
            {"fileUri":7},
            {"fileUri":"A","displayText":"Twice"},
            {"fileUri":"B","size":NaN},
            {"fileUri":"C","deep":$deep},
            {"fileUri":"D"}
            ]}"""
        )

        val list = store.read()

        assertEquals(7, list.revision)
        assertEquals(listOf("A", "D"), list.records.map { it.fileUri })
        assertEquals("\"Kept\"", list.records.first().getValue("displayText").toString())
        assertEquals(1, logged.size)
    }

    @Test
    fun forgetsFavoritesNestedDeeperThanItReads() {
        val deep = "[".repeat(1000) + "]".repeat(1000)
        val (store, file) = favorites("""{"revision":7,"records":[{"fileUri":"A","deep":$deep}]}""")

        assertEquals(FavoritesList(), store.read())
        assertEquals("{}", file.readText())
    }

    private companion object {
        const val Id = "0a1b2c3d-0a1b-4a1b-8a1b-0a1b2c3d4e5f"
    }
}
