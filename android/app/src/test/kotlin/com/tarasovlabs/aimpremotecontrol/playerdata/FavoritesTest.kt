package com.tarasovlabs.aimpremotecontrol.playerdata

import kotlinx.serialization.json.Json
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.double
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import kotlinx.serialization.json.put
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

class FavoritesTest {
    private fun record(fileUri: String, title: String = "") = buildJsonObject {
        put("fileUri", fileUri)
        put("displayText", title)
    }

    private val list = FavoritesList(5, listOf(record("A"), record("B"), record("C")))

    private fun FavoritesList.files() = records.map { it.fileUri }

    private fun change(text: String) = favoritesChange(Json.parseToJsonElement(text).jsonObject)

    @Test
    fun addsWhatIsNotThereToTheEnd() {
        val outcome = list.changed(FavoritesChange.Add(listOf(record("D"), record("A", "again"), record("D"))), 5)
        assertNull(outcome.refusal)
        assertEquals(6, outcome.list.revision)
        assertEquals(listOf("A", "B", "C", "D"), outcome.list.files())
        // The record that is there stays as it is.
        assertEquals("", outcome.list.records.first().getValue("displayText").jsonPrimitive.content)
    }

    @Test
    fun removesAndPassesOverWhatIsNotThere() {
        assertEquals(listOf("B"), list.changed(FavoritesChange.Remove(listOf("A", "C", "Z")), 5).list.files())
    }

    @Test
    fun replacesInPlaceOrJustTakesTheOldOneOut() {
        assertEquals(
            listOf("A", "D", "C"),
            list.changed(FavoritesChange.Replace("B", record("D")), 5).list.files()
        )
        // Its file is that of another record: the one named goes.
        assertEquals(listOf("A", "C"), list.changed(FavoritesChange.Replace("B", record("C")), 5).list.files())
        // The one named is not there: nothing changes, but the revision.
        val none = list.changed(FavoritesChange.Replace("Z", record("D")), 5)
        assertNull(none.refusal)
        assertEquals(FavoritesList(6, list.records), none.list)
    }

    @Test
    fun ordersByThePlacesBefore() {
        assertEquals(listOf("C", "A", "B"), list.changed(FavoritesChange.Order(listOf(2, 0, 1)), 5).list.files())
        for (from in listOf(listOf(0, 1), listOf(0, 1, 1), listOf(0, 1, 3), listOf(0, 1, 2, 3))) {
            val outcome = list.changed(FavoritesChange.Order(from), 5)
            assertEquals(FavoritesRefusal.Refused, outcome.refusal)
            assertEquals(FavoritesList(7, list.records), outcome.list)
        }
    }

    @Test
    fun clears() {
        assertEquals(FavoritesList(6), list.changed(FavoritesChange.Clear, 5).list)
    }

    @Test
    fun refusesAChangeMadeOnAnotherRevisionAndMovesItsOwnOn() {
        val outcome = list.changed(FavoritesChange.Clear, 4)
        assertEquals(FavoritesRefusal.Changed, outcome.refusal)
        assertEquals(FavoritesList(7, list.records), outcome.list)
        // The app's own changes are made on whatever is there.
        assertEquals(FavoritesList(6), list.changed(FavoritesChange.Clear, null).list)
    }

    @Test
    fun refusesEveryChangeTheClientMadeOnTopOfARefusedOne() {
        // The client counts one for each of its changes, whatever became of the one before.
        var kept = list
        for (revision in 5L..9L) {
            val outcome = kept.changed(if (revision == 5L) FavoritesChange.Unknown else FavoritesChange.Clear, revision)
            assertEquals(if (revision == 5L) FavoritesRefusal.Refused else FavoritesRefusal.Changed, outcome.refusal)
            kept = outcome.list
        }
        assertEquals(FavoritesList(15, list.records), kept)
    }

    @Test
    fun keepsNoMoreThanItMay() {
        val long = record("D", "x".repeat(MaxFavoritesLength))
        val outcome = list.changed(FavoritesChange.Add(listOf(long)), 5)
        assertEquals(FavoritesRefusal.TooMany, outcome.refusal)
        assertEquals(FavoritesList(7, list.records), outcome.list)
        assertEquals(FavoritesRefusal.TooMany, list.changed(FavoritesChange.Replace("A", long), 5).refusal)

        // A list that is longer already, as another version of the app may have left it, can still be made shorter.
        val beyond = FavoritesList(5, list.records + long)
        assertEquals(listOf("B", "C", "D"), beyond.changed(FavoritesChange.Remove(listOf("A")), 5).list.files())
        assertEquals(listOf("D", "A", "B", "C"), beyond.changed(FavoritesChange.Order(listOf(3, 0, 1, 2)), 5).list.files())
        assertEquals(FavoritesList(6), beyond.changed(FavoritesChange.Clear, 5).list)
    }

    @Test
    fun keepsNoMoreRecordsThanItMay() {
        val full = FavoritesList(5, List(MaxFavorites) { record("$it") })
        assertEquals(FavoritesRefusal.TooMany, full.changed(FavoritesChange.Add(listOf(record("more"))), 5).refusal)
        assertNull(full.changed(FavoritesChange.Replace("0", record("more")), 5).refusal)
        assertEquals(MaxFavorites - 1, full.changed(FavoritesChange.Remove(listOf("0")), 5).list.records.size)
    }

    @Test
    fun keepsNoRecordWithMoreValuesThanItMay() {
        fun fields(count: Int) = (1..count).joinToString("") { ""","f$it":$it""" }
        // The record and its file are two of them.
        val most = """{"fileUri":"D"${fields(MaxRecordValues - 2)}}"""
        assertEquals(1, (change("""{"change":"add","records":[$most]}""") as FavoritesChange.Add).records.size)
        val beyond = """{"fileUri":"D"${fields(MaxRecordValues - 1)}}"""
        assertEquals(FavoritesChange.Unknown, change("""{"change":"add","records":[$beyond]}"""))
        // Wherever they are in it.
        val within = """{"fileUri":"D","more":[[${fields(MaxRecordValues - 4).drop(1).replace(Regex(""""f\d+":"""), "")}]]}"""
        assertEquals(1, (change("""{"change":"add","records":[$within]}""") as FavoritesChange.Add).records.size)
        val nested = """{"fileUri":"D","more":[[${fields(MaxRecordValues - 3).drop(1).replace(Regex(""""f\d+":"""), "")}]]}"""
        assertEquals(FavoritesChange.Unknown, change("""{"change":"add","records":[$nested]}"""))
    }

    @Test
    fun keepsNoValueTheFileWouldNotGiveBack() {
        // The parser takes each of them for a value.
        for (value in listOf("NaN", "Infinity", "-Infinity", "1e999", "abc", "1f", "0x10", "01", "1.", ".5", "+1", "TRUE")) {
            val text = """{"change":"add","records":[{"fileUri":"D","value":$value}]}"""
            assertEquals(text, FavoritesChange.Unknown, change(text))
        }
        val text = """{"change":"add","records":[{"fileUri":"D","values":[0,-1,1.5,true,false,null,"NaN"]}]}"""
        val kept = list.changed(change(text), 5).list
        val written = Json.encodeToString(FavoritesList.serializer(), kept)
        assertEquals(kept, Json.decodeFromString(FavoritesList.serializer(), written))

        // A number in another form of JSON comes back the same number.
        val forms = change("""{"change":"add","records":[{"fileUri":"D","values":[1e3,2E-2]}]}""")
        val read = Json.decodeFromString(
            FavoritesList.serializer(),
            Json.encodeToString(FavoritesList.serializer(), list.changed(forms, 5).list)
        )
        assertEquals(listOf(1000.0, 0.02), read.records.last().getValue("values").jsonArray.map { it.jsonPrimitive.double })
    }

    @Test
    fun keepsNoRecordNestedDeeperThanItMay() {
        fun nested(levels: Int, open: String, close: String) =
            """{"change":"add","records":[{"fileUri":"D","more":${open.repeat(levels - 1)}0${close.repeat(levels - 1)}}]}"""

        for ((open, close) in listOf("[" to "]", """{"a":""" to "}")) {
            val deepest = change(nested(MaxRecordDepth, open, close)) as FavoritesChange.Add
            assertEquals(FavoritesChange.Unknown, change(nested(MaxRecordDepth + 1, open, close)))
            assertEquals(FavoritesChange.Unknown, change("""{"change":"replace","fileUri":"A","record":${
                nested(MaxRecordDepth + 1, open, close).substringAfter('[').substringBeforeLast(']')
            }}"""))

            // What is kept is read again as it was written.
            val kept = list.changed(deepest, 5).list
            val written = Json.encodeToString(FavoritesList.serializer(), kept)
            assertEquals(kept, Json.decodeFromString(FavoritesList.serializer(), written))
        }
    }

    @Test
    fun readsTheChangesOfTheClient() {
        assertEquals(
            FavoritesChange.Add(listOf(record("D", "Four"))),
            change("""{"change":"add","records":[{"fileUri":"D","displayText":"Four"}]}""")
        )
        assertEquals(FavoritesChange.Remove(listOf("A", "B")), change("""{"change":"remove","fileUris":["A","B"]}"""))
        assertEquals(
            FavoritesChange.Replace("A", record("D", "Four")),
            change("""{"change":"replace","fileUri":"A","record":{"fileUri":"D","displayText":"Four"}}""")
        )
        assertEquals(FavoritesChange.Order(listOf(2, 0, 1)), change("""{"change":"order","from":[2,0,1]}"""))
        assertEquals(FavoritesChange.Clear, change("""{"change":"clear"}"""))
    }

    @Test
    fun readsNoChangeThatIsNotAsTheContractSays() {
        for (text in listOf(
            """{}""",
            """{"change":"dance"}""",
            """{"change":"add"}""",
            """{"change":"add","records":[{"title":"no file"}]}""",
            """{"change":"add","records":[{"fileUri":1}]}""",
            """{"change":"add","records":["A"]}""",
            """{"change":"remove","fileUris":["A",null]}""",
            """{"change":"remove","fileUris":"A"}""",
            """{"change":"replace","fileUri":"A"}""",
            """{"change":"replace","record":{"fileUri":"D"}}""",
            """{"change":"order","from":[0,"1"]}""",
            """{"change":"order","from":[0,1.5]}"""
        )) {
            assertEquals(text, FavoritesChange.Unknown, change(text))
        }
        assertEquals(FavoritesRefusal.Refused, list.changed(FavoritesChange.Unknown, 5).refusal)
    }

    @Test
    fun keepsSettingsWithinTheLimits() {
        val settings = mapOf("a" to "1")
        assertEquals(mapOf("a" to "2", "b" to "3"), settings.withSetting("a", "2")?.withSetting("b", "3"))
        assertEquals(emptyMap<String, String>(), settings.withSetting("a", null))
        assertNull(settings.withSetting("", "1"))
        assertNull(settings.withSetting("k".repeat(MaxSettingKey + 1), "1"))
        assertEquals(mapOf("a" to "v".repeat(MaxSettingValue)), settings.withSetting("a", "v".repeat(MaxSettingValue)))
        assertNull(settings.withSetting("a", "v".repeat(MaxSettingValue + 1)))

        val full = (1..MaxSettings).associate { "$it" to "" }
        assertNull(full.withSetting("more", ""))
        assertEquals(full + ("1" to "changed"), full.withSetting("1", "changed"))

        // All of them together.
        val long = (1..MaxSettingsLength / MaxSettingValue).associate { "$it" to "v".repeat(MaxSettingValue - 2) }
        val room = MaxSettingsLength - long.entries.sumOf { it.key.length + it.value.length }
        assertEquals(long.size + 1, long.withSetting("k", "v".repeat(room - 1))?.size)
        assertNull(long.withSetting("k", "v".repeat(room)))
        assertEquals(long - "1", long.withSetting("1", null))
    }
}
