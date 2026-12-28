package com.tarasovlabs.aimpremotecontrol.playerdata

import kotlinx.serialization.Serializable
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.intOrNull

/** The most the favorites of a player may be: so many records, and so long as the text of them. */
const val MaxFavorites = 10_000
const val MaxFavoritesLength = 4 * 1024 * 1024

/**
 * How deep a record may nest, and how many values it may have in all, itself counted in both: one of the client's is
 * flat, of a dozen fields. What is kept is in memory value by value, far larger than its text, and is written and read
 * level by level.
 */
const val MaxRecordDepth = 8
const val MaxRecordValues = 32

/**
 * The favorites of a player, which the app keeps for its web client (`docs/android-bridge.md`). A record is the
 * client's, kept as it was given: the app reads its `fileUri` alone, which no two records share. [revision] moves
 * on by one with every change, and by two with every change refused.
 */
@Serializable
data class FavoritesList(val revision: Long = 0, val records: List<JsonObject> = emptyList()) {
    fun has(fileUri: String): Boolean = records.any { it.fileUri == fileUri }

    /** The list of a file without what is no record the app keeps ([asFavoriteRecord]) or has the file of one before it. */
    fun withoutUnreadable(): FavoritesList =
        copy(records = records.mapNotNull { it.asFavoriteRecord() }.distinctBy { it.fileUri })
}

/** A record's file: every record kept has one, of text. */
val JsonObject.fileUri: String get() = (getValue(FileUri) as JsonPrimitive).content

private const val FileUri = "fileUri"

/**
 * The element as a record the app keeps; null where it is none: no object with a `fileUri` of text, one beyond
 * [MaxRecordDepth] or [MaxRecordValues], or one with a value the file would not give back as it was.
 */
fun JsonElement.asFavoriteRecord(): JsonObject? =
    (this as? JsonObject)?.takeIf { it[FileUri]?.text() != null && it.roomLeft(MaxRecordDepth, MaxRecordValues) >= 0 }

/** How many of [room] values are left after this one and those in it; negative where it cannot be kept. */
private fun JsonElement.roomLeft(levels: Int, room: Int): Int = when {
    room == 0 -> -1
    this is JsonPrimitive -> if (isOfJson) room - 1 else -1
    levels == 0 -> -1
    else -> (if (this is JsonObject) values else this as JsonArray).fold(room - 1) { left, value ->
        if (left < 0) left else value.roomLeft(levels - 1, left)
    }
}

// The parser takes any bare word for a value: `NaN`, `1e999`, `abc`. Such a one is told again as it came, which
// the page cannot read, and written as another or not at all.
private val JsonPrimitive.isOfJson: Boolean
    get() = isString || content in JsonWords || (JsonNumber.matches(content) && content.toDouble().isFinite())

private val JsonWords = setOf("true", "false", "null")
private val JsonNumber = Regex("""-?(0|[1-9]\d*)(\.\d+)?([eE][+-]?\d+)?""")

/** A change of the favorites, as the client sends it; `FavoritesChange` of the client's `favoritesChange.ts`. */
sealed interface FavoritesChange {
    /** The records go to the end, in their order; one whose file is there already is left out. */
    data class Add(val records: List<JsonObject>) : FavoritesChange

    /** The records of these files go. */
    data class Remove(val fileUris: List<String>) : FavoritesChange

    /** [record] takes the place of the record of [fileUri]; where its file is that of another one, that just goes. */
    data class Replace(val fileUri: String, val record: JsonObject) : FavoritesChange

    /** `from[i]` is the place, in the list before, of the record that comes to place `i`. */
    data class Order(val from: List<Int>) : FavoritesChange

    data object Clear : FavoritesChange

    /** What the client sent is none of them: it is refused. */
    data object Unknown : FavoritesChange
}

/** Why a change was not made, by the client's word for it. */
enum class FavoritesRefusal(val word: String) {
    /** It was made on a list that is not the app's: the app changed it meanwhile, or refused a change before it. */
    Changed("changed"),

    /** It is not as the contract says. */
    Refused("refused"),

    /** The favorites would be more than [MaxFavorites], or longer than [MaxFavoritesLength]. */
    TooMany("too many")
}

/** The favorites after a change, and why it was refused where it was. */
data class FavoritesOutcome(val list: FavoritesList, val refusal: FavoritesRefusal? = null)

/**
 * The favorites after [change], where [revision] is theirs, or whatever theirs is where it is null: the app's own
 * changes. A refused one leaves the records as they are and moves the revision on by two. The client counts one for
 * each change it makes, so none of those it made on top of the refused one meets the revision, and they are refused
 * as well.
 */
fun FavoritesList.changed(change: FavoritesChange, revision: Long?): FavoritesOutcome {
    val asItWas = copy(revision = this.revision + 2)
    if (revision != null && revision != this.revision) return FavoritesOutcome(asItWas, FavoritesRefusal.Changed)
    val records = records.applied(change) ?: return FavoritesOutcome(asItWas, FavoritesRefusal.Refused)
    // A change that adds nothing is made on a list of any length.
    val adds = change is FavoritesChange.Add || change is FavoritesChange.Replace
    if (adds && (records.size > MaxFavorites || JsonArray(records).toString().length > MaxFavoritesLength)) {
        return FavoritesOutcome(asItWas, FavoritesRefusal.TooMany)
    }
    return FavoritesOutcome(FavoritesList(this.revision + 1, records))
}

/** Null where the change cannot be made on these records. */
private fun List<JsonObject>.applied(change: FavoritesChange): List<JsonObject>? = when (change) {
    is FavoritesChange.Add -> {
        val known = mapTo(HashSet()) { it.fileUri }
        this + change.records.filter { known.add(it.fileUri) }
    }

    is FavoritesChange.Remove -> {
        val gone = change.fileUris.toSet()
        filter { it.fileUri !in gone }
    }

    is FavoritesChange.Replace -> when {
        none { it.fileUri == change.fileUri } -> this
        change.record.fileUri != change.fileUri && any { it.fileUri == change.record.fileUri } ->
            filter { it.fileUri != change.fileUri }

        else -> map { if (it.fileUri == change.fileUri) change.record else it }
    }

    is FavoritesChange.Order -> change.from.takeIf { it.size == size && it.toSet() == indices.toSet() }?.map(::get)
    FavoritesChange.Clear -> emptyList()
    FavoritesChange.Unknown -> null
}

/** The change a message of the client asks for; [FavoritesChange.Unknown] where it is none the app would make. */
fun favoritesChange(message: JsonObject): FavoritesChange = when (message.text("change")) {
    "add" -> message.list("records") { it.asFavoriteRecord() }?.let { FavoritesChange.Add(it) }
    "remove" -> message.list("fileUris") { it.text() }?.let { FavoritesChange.Remove(it) }
    "replace" -> {
        val fileUri = message.text(FileUri)
        val record = message["record"]?.asFavoriteRecord()
        if (fileUri != null && record != null) FavoritesChange.Replace(fileUri, record) else null
    }

    "order" -> message.list("from") { (it as? JsonPrimitive)?.takeIf { !it.isString }?.intOrNull }
        ?.let { FavoritesChange.Order(it) }

    "clear" -> FavoritesChange.Clear
    else -> null
} ?: FavoritesChange.Unknown

private fun JsonObject.text(name: String): String? = get(name)?.text()

private fun JsonElement.text(): String? =
    (this as? JsonPrimitive)?.takeIf { it.isString }?.content

/** Null where [name] is no array, or where [read] makes nothing of one of its elements. */
private fun <T> JsonObject.list(name: String, read: (JsonElement) -> T?): List<T>? =
    (get(name) as? JsonArray)?.map { read(it) ?: return null }
