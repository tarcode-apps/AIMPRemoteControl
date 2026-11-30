package com.tarasovlabs.aimpremotecontrol.transfers

import android.content.ClipData
import android.content.Context
import android.content.Intent
import android.icu.text.Collator
import android.icu.text.RuleBasedCollator
import android.net.Uri
import android.provider.DocumentsContract
import android.provider.DocumentsContract.Document
import android.provider.OpenableColumns
import android.text.format.Formatter
import android.util.Log
import android.webkit.MimeTypeMap
import androidx.core.net.toUri
import com.tarasovlabs.aimpremotecontrol.R
import com.tarasovlabs.aimpremotecontrol.bridge.Uploaded
import com.tarasovlabs.aimpremotecontrol.network.PlayerHttp
import com.tarasovlabs.aimpremotecontrol.network.read
import com.tarasovlabs.aimpremotecontrol.showingPlaylist
import java.io.FileNotFoundException
import java.io.IOException
import java.util.concurrent.ConcurrentHashMap
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.NonCancellable
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.distinctUntilChanged
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.flow.getAndUpdate
import kotlinx.coroutines.flow.map
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import kotlinx.coroutines.withTimeoutOrNull
import kotlinx.serialization.SerialName
import kotlinx.serialization.Serializable
import kotlinx.serialization.SerializationException
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.booleanOrNull
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.longOrNull
import okhttp3.MultipartBody
import okhttp3.OkHttpClient
import okhttp3.Response

private const val Tag = "Uploads"

// How many uploads may wait or run at once.
private const val MaxUploads = 16

/** The most files of one upload the user picks: each is named in its job, and in the buttons of its notification. */
internal const val MaxUploadFiles = 100

// Asked for before the files go: the player's login is learnt with them, and they tell what an upload may be.
private const val SettingsPath = "/api/v1/settings"

// The longest answer to an upload that is read for the id of a new playlist.
private const val MaxAnswerLength = 16L * 1024

// How often an upload that waits for its turn looks at those before it again: the system may drop a job without a
// word.
private const val TurnCheckMs = 30_000L

// What the systems leave in folders for themselves, besides the names starting with a dot: the web client skips
// the same in a folder dropped on the page (`droppedFiles.ts`).
private val SystemEntries = setOf(
    "thumbs.db",
    "ehthumbs.db",
    "ehthumbs_vista.db",
    "desktop.ini",
    "icon\r",
    "__macosx",
    "\$recycle.bin",
    "system volume information"
)

/**
 * An upload to [path] of the player's API of [files], the URIs of the documents the user picked or another app
 * shared; or, where [folder], of the one folder the user picked, with all that is in it. [playlistId] is the page's
 * name of the playlist they go to, null for a new one, which the page shows the upload with; [name] is the first
 * file's, or the folder's, and [total] how many files there are: those of the folder as it was picked.
 */
@Serializable
@SerialName("upload")
internal data class Upload(
    override val id: Int,
    override val playerId: String,
    val path: String,
    val playlistId: String?,
    override val name: String,
    val files: List<String>,
    val createdAt: Long,
    val folder: Boolean = false,
    val total: Int = files.size
) : Transfer {
    /** What it is titled with: the folder, or the first file and how many more there are. */
    fun title(context: Context): String =
        if (folder || total == 1) name else context.getString(R.string.upload_more, name, total - 1)

    /** The uploads of a playlist go one after another, in the order they came; a new playlist is one of its own. */
    val queue: String get() = "$playerId ${playlistId ?: "new $id"}"

    fun before(other: Upload) = createdAt < other.createdAt || (createdAt == other.createdAt && id < other.id)

    /**
     * The documents its job holds the system's grant of, for as long as the job is there: the grant the app was
     * given goes with the screen that was given it.
     */
    fun grant(): ClipData {
        val clip = ClipData.newRawUri(name, files.first().toUri())
        for (file in files.drop(1)) clip.addItem(ClipData.Item(file.toUri()))
        return clip
    }

    /** How the documents of [grant] are granted: a folder with all that is in it. */
    val grantFlags: Int
        get() = Intent.FLAG_GRANT_READ_URI_PERMISSION or (if (folder) Intent.FLAG_GRANT_PREFIX_URI_PERMISSION else 0)
}

enum class UploadState { Waiting, Sending, Failed }

/**
 * An upload as the page shows it: [total] files, of which the [current] one, 1-based, is [fileName], and [fraction]
 * of all their bytes sent; [name] is the first of them, or that of the [folder] they are in. A failed one tells why:
 * the player's [refusal], or the app's [reason].
 */
data class UploadView(
    val id: Int,
    val playerId: String,
    val playlistId: String?,
    val name: String,
    val total: Int,
    val since: Long,
    val folder: Boolean = false,
    val state: UploadState = UploadState.Waiting,
    val current: Int = 1,
    val fileName: String = name,
    val fraction: Double = 0.0,
    val reason: String? = null,
    val refusal: Refusal? = null
)

/** The [files] another app shared with this one, which wait for the page to say where they go; [name] the first's. */
data class SharedFiles(val files: List<Uri>, val name: String)

/** The types of the files to pick for a player that takes those of [extensions]. */
fun pickedTypes(extensions: List<String>): Array<String> {
    val types = MimeTypeMap.getSingleton()
    // Those the system has no type for are among the audio, where there are any.
    return (extensions.mapNotNull { types.getMimeTypeFromExtension(it.lowercase()) } + "audio/*").distinct()
        .toTypedArray()
}

// A file of a picked folder: its [path] from the folder's own name on, `Album/CD1/01.flac`, and its length, -1
// where unknown.
private class FolderFile(val uri: Uri, val path: String, val length: Long)

/**
 * The files the user sends to the players, as [Transfers] runs them: picked in the system's picker, a folder with
 * all that is in it, or shared by another app. The grant of them the app was given goes with the screen, so each
 * job holds a grant of its own while it is there. An upload goes as one request, which the player takes whole or
 * not at all: one that broke off is sent again from its start, and one whose player is not there waits for it. The
 * uploads of a playlist go one after another, as they do from a browser.
 *
 * The page that asked for an upload is told of it as long as it is there ([shown]); a failed one stays there until
 * the page puts it away ([cancel]).
 */
class Uploads internal constructor(private val context: Context, private val transfers: Transfers) {
    private val resolver = context.contentResolver
    private val views = MutableStateFlow<Map<Int, UploadView>>(emptyMap())
    private val sharing = MutableStateFlow<SharedFiles?>(null)

    // Counts the uploads that are over, which those after them in their queue wait for.
    private val ended = MutableStateFlow(0)

    // The uploads of this process that are not to run again: those that are over, and those whose files have all
    // gone out, whatever the player answers. Sent once more, the files could go to the playlist twice.
    private val settled = ConcurrentHashMap.newKeySet<Int>()

    /** The files another app shared, until the page sends them ([startShared]) or the user drops them. */
    val shared: StateFlow<SharedFiles?> = sharing.asStateFlow()

    init {
        // Those the process before this one left to wait.
        transfers.io.launch {
            val waiting = transfers.jobs().filterIsInstance<Upload>()
            views.update { shown -> waiting.associate { it.id to view(it) } + shown }
        }
    }

    /** The uploads to the player of [playerId], as the page shows them, in the order they came. */
    fun shown(playerId: String): Flow<List<UploadView>> = views
        .map { all -> all.values.filter { it.playerId == playerId }.sortedBy { it.since } }
        .distinctUntilChanged()

    private fun view(upload: Upload) = UploadView(
        upload.id,
        upload.playerId,
        upload.playlistId,
        upload.name,
        upload.total,
        upload.createdAt,
        upload.folder
    )

    private fun change(upload: Upload, change: (UploadView) -> UploadView) =
        views.update { all -> all + (upload.id to change(all[upload.id] ?: view(upload))) }

    private fun forget(id: Int) = views.update { it - id }

    /**
     * Keeps [files] another app shared with this one, those it shared before them dropped, for the page to say
     * where they go. Called where the screen was given them: the grant of them goes with it.
     */
    suspend fun share(files: List<Uri>) {
        sharing.value = SharedFiles(files, withContext(Dispatchers.IO) { nameOf(files.first()) })
    }

    /** The user sends none of the files that were shared. */
    fun dropShared() {
        sharing.value = null
    }

    /**
     * Begins to send [files], the documents the user picked, to [path] of the player of [playerId]; [playlistId] is
     * what the page shows the upload with. Called where the screen the system gave them to is.
     */
    suspend fun start(playerId: String, path: String, playlistId: String?, files: List<Uri>): Uploaded =
        withContext(Dispatchers.IO) {
            if (full()) return@withContext Uploaded.Failed
            if (files.size > MaxUploadFiles) return@withContext Uploaded.TooMany(files.size, MaxUploadFiles)
            val name = nameOf(files.first())
            val now = System.currentTimeMillis()
            begin(Upload(transfers.newId(), playerId, path, playlistId, name, files.map(Uri::toString), now))
        }

    /** Begins to send the files that were shared, as [start] does; none where they are sent or dropped already. */
    suspend fun startShared(playerId: String, path: String, playlistId: String?): Uploaded {
        val files = sharing.getAndUpdate { null }?.files ?: return Uploaded.Failed
        return start(playerId, path, playlistId, files)
    }

    /** Begins to send the files of [folder], a tree the user picked, as [start] does. */
    suspend fun startFolder(playerId: String, path: String, playlistId: String?, folder: Uri): Uploaded =
        withContext(Dispatchers.IO) {
            if (full()) return@withContext Uploaded.Failed
            val (name, files) = walk(folder) ?: return@withContext Uploaded.Failed
            if (files.isEmpty()) return@withContext Uploaded.Empty
            val now = System.currentTimeMillis()
            val upload = Upload(
                transfers.newId(),
                playerId,
                path,
                playlistId,
                name,
                listOf(folder.toString()),
                now,
                folder = true,
                total = files.size
            )
            begin(upload)
        }

    private fun full(): Boolean {
        val full = transfers.jobs().count { it is Upload } >= MaxUploads
        if (full) Log.w(Tag, "too many uploads at once")
        return full
    }

    private fun begin(upload: Upload): Uploaded {
        views.update { it + (upload.id to view(upload)) }
        if (transfers.schedule(upload)) return Uploaded.Started(upload.total)
        forget(upload.id)
        return Uploaded.Failed
    }

    /** The page cancels the upload of [id], or puts it away where it failed. */
    fun cancel(id: Int) {
        val view = views.value[id] ?: return
        if (view.state == UploadState.Failed) {
            forget(id)
            transfers.notifications.cancel(id)
            return
        }
        transfers.io.launch {
            val upload = transfers.jobs().firstOrNull { it.id == id } as? Upload
            // Where the jobs are started, stopped and cancelled.
            withContext(Dispatchers.Main) { if (upload != null) transfers.cancel(upload) else forget(id) }
        }
    }

    /** The user cancelled [upload]. */
    internal fun dropped(upload: Upload) {
        forget(upload.id)
        ended.update { it + 1 }
    }

    /**
     * Whether [upload] is not to run again, nor to be dropped, whoever stops its job: its run tells what became of
     * the files ([send]).
     */
    internal fun settled(upload: Upload) = upload.id in settled

    /** The job of [upload] stopped, and is to run again: it sends its files from the start. */
    internal fun interrupted(upload: Upload) = change(upload) {
        it.copy(state = UploadState.Waiting, current = 1, fileName = it.name, fraction = 0.0)
    }

    /** Sends the files of [upload]; true where it waits for its player. */
    internal suspend fun send(upload: Upload): Boolean {
        var playlistId: String? = null
        val failure = try {
            awaitTurn(upload)
            playlistId = transmit(upload)
            null
        } catch (e: TransferFailed) {
            e
        } catch (e: TransferLost) {
            Log.i(Tag, "${upload.name} waits for the player")
            interrupted(upload)
            transfers.tell(upload) { transfers.waiting(upload, e) }
            return true
        } catch (e: CancellationException) {
            // Stopped with the files all gone out, before the player's answer was read.
            if (upload.id !in settled) throw e
            TransferFailed(context.getString(R.string.upload_unknown))
        }
        settled += upload.id
        // Told though the job is stopped meanwhile: it does not run again.
        withContext(NonCancellable) {
            transfers.tell(upload) {
                if (failure == null) {
                    // Opens the playlist the files went to.
                    val opened = playlistId?.let { context.showingPlaylist(upload.playerId, it, upload.id) }
                    transfers.finished(upload, upload.title(context), opened)
                } else {
                    transfers.failed(upload, failure.reason)
                }
            }
        }
        if (failure == null) {
            Log.i(Tag, "sent ${upload.name}")
            forget(upload.id)
        } else {
            Log.w(Tag, "not sent ${upload.name}: ${failure.reason}")
            change(upload) { it.copy(state = UploadState.Failed, reason = failure.reason, refusal = failure.refusal) }
        }
        ended.update { it + 1 }
        return false
    }

    /** Waits until none of the uploads that came before [upload] in its queue is left. */
    private suspend fun awaitTurn(upload: Upload) {
        while (true) {
            val seen = ended.value
            val waits = transfers.jobs().any { it is Upload && it.queue == upload.queue && it.before(upload) }
            if (!waits) return
            withTimeoutOrNull(TurnCheckMs) { ended.first { it != seen } }
        }
    }

    /**
     * Sends the files of [upload] in one request, from the start each time it is tried; the playlist they went to,
     * where the player tells it.
     *
     * @throws TransferFailed where they cannot go: the player refused them, or a file cannot be read.
     * @throws TransferLost where the player does not answer, and is to be asked again later.
     */
    private suspend fun transmit(upload: Upload): String? {
        val (http, client) = transfers.player(upload)
        val tries = Tries()
        while (true) {
            val sources = sources(upload)
            // The folder as it is now.
            if (sources.size != upload.total) change(upload) { it.copy(total = sources.size) }
            val length = sources.sumOf { it.length }
            val ends = sources.runningFold(0L) { end, source -> end + source.length }.drop(1)
            val progress = transfers.progressTeller(upload) { sent, _ ->
                val index = ends.indexOfFirst { sent < it }.let { if (it < 0) sources.lastIndex else it }
                val fraction = if (length > 0) (sent.toDouble() / length).coerceAtMost(1.0) else 0.0
                change(upload) {
                    it.copy(current = index + 1, fileName = sources[index].name, fraction = fraction)
                }
            }
            val body = uploadBody(sources) { sent ->
                if (sent == length) settled += upload.id
                progress(sent, length)
            }
            try {
                ask(http, client, upload, body)
            } catch (e: IOException) {
                Log.i(Tag, "${upload.name}: the player does not answer: $e")
                delay(tries.pause() ?: throw transfers.lost(0, -1, System.currentTimeMillis() - upload.createdAt))
                continue
            } catch (e: SecurityException) {
                // The local network is behind a permission the user has taken back.
                throw transfers.cutOff()
            }
            change(upload) { it.copy(state = UploadState.Sending) }
            try {
                val request = http.request("POST", upload.path).newBuilder().post(body).build()
                return client.newCall(request).read { response ->
                    transfers.answered(upload)
                    if (!response.isSuccessful) throw transfers.failure(response)
                    upload.playlistId ?: newPlaylist(response)
                }
            } catch (e: SourceFailed) {
                Log.w(Tag, "${e.source.name} is not read: ${e.cause}")
                throw TransferFailed(context.getString(R.string.upload_file_changed, e.source.name))
            } catch (e: IOException) {
                Log.i(Tag, "${upload.name} broke off: $e")
                if (upload.id in settled) throw TransferFailed(context.getString(R.string.upload_unknown))
                interrupted(upload)
                // The player answered just before: a player that keeps breaking an upload off refuses it.
                delay(tries.pause() ?: throw TransferFailed(context.getString(R.string.upload_broken)))
            } catch (e: SecurityException) {
                throw transfers.cutOff()
            }
        }
    }

    /**
     * The id of the new playlist in the player's answer to an upload into one (`{"id":…}`); null where there is
     * none. The files are in it whatever becomes of the answer's body, which only names where they went.
     */
    private fun newPlaylist(response: Response): String? = try {
        val answer = response.peekBody(MaxAnswerLength).string()
        ((Json.parseToJsonElement(answer) as? JsonObject)?.get("id") as? JsonPrimitive)?.contentOrNull
    } catch (e: IOException) {
        Log.i(Tag, "no id of the new playlist: $e")
        null
    } catch (_: SerializationException) {
        null
    }

    /**
     * Asks the player for its settings before [body] goes. A player that wants a login asks for it then, and the
     * files go once; and what it would refuse of them is refused before they go: a player that refuses a request
     * before its body has come closes the connection, and the answer is lost in the files being sent.
     *
     * @throws TransferFailed where the upload is not for the player.
     */
    private suspend fun ask(http: PlayerHttp, client: OkHttpClient, upload: Upload, body: MultipartBody) {
        client.newCall(http.request("GET", SettingsPath)).read { response ->
            transfers.answered(upload)
            if (!response.isSuccessful) throw transfers.failure(response)
            val settings = try {
                Json.parseToJsonElement(response.body.string()) as? JsonObject
            } catch (_: SerializationException) {
                null
            } ?: return@read
            val allowed = (settings["permissions"] as? JsonObject)?.get("uploadTracks") as? JsonPrimitive
            if (allowed?.booleanOrNull == false) throw TransferFailed(context.getString(R.string.upload_disabled))
            val fileLimit = (settings["uploadFileLimit"] as? JsonPrimitive)?.longOrNull
            val files = body.parts.size
            if (fileLimit != null && files > fileLimit) {
                throw TransferFailed(context.getString(R.string.upload_too_many, files, fileLimit))
            }
            val limit = (settings["uploadLimit"] as? JsonPrimitive)?.longOrNull
            if (limit != null && body.contentLength() > limit) {
                val size = Formatter.formatShortFileSize(context, limit)
                throw TransferFailed(context.getString(R.string.upload_too_large, size))
            }
        }
    }

    /**
     * What there is to send of [upload]: its files, or those in its folder now.
     *
     * @throws TransferFailed where a file or the folder is gone, or a file has no length.
     */
    private fun sources(upload: Upload): List<UploadSource> {
        if (!upload.folder) return upload.files.map { file -> source(file.toUri()) }
        val (_, files) = walk(upload.files.first().toUri())
            ?: throw TransferFailed(context.getString(R.string.upload_folder_gone))
        return files.map { source(it.uri, it.path, it.length) }
    }

    /** [file] as it is sent: under its name, and of the length the system tells. */
    private fun source(file: Uri): UploadSource {
        val (name, told) = describe(file) ?: throw TransferFailed(context.getString(R.string.upload_file_gone))
        return source(file, partName(name ?: UnnamedFile), told)
    }

    private fun source(file: Uri, name: String, told: Long): UploadSource {
        val length = if (told >= 0) told else measure(file)
        if (length < 0) throw TransferFailed(context.getString(R.string.upload_no_length, name))
        return UploadSource(name, length) { resolver.openInputStream(file) ?: throw FileNotFoundException("$file") }
    }

    /**
     * The name of [folder], a tree the user picked, and the files in it and in the folders in it, in the order of
     * their paths, but those the systems leave for themselves; null where the folder cannot be read.
     */
    private fun walk(folder: Uri): Pair<String, List<FolderFile>>? = try {
        val rootId = DocumentsContract.getTreeDocumentId(folder)
        val root = nameOf(DocumentsContract.buildDocumentUriUsingTree(folder, rootId))
        val columns = arrayOf(
            Document.COLUMN_DOCUMENT_ID,
            Document.COLUMN_DISPLAY_NAME,
            Document.COLUMN_MIME_TYPE,
            Document.COLUMN_SIZE
        )
        val files = mutableListOf<FolderFile>()
        val folders = ArrayDeque(listOf(rootId to root))
        while (folders.isNotEmpty()) {
            val (id, path) = folders.removeFirst()
            val children = DocumentsContract.buildChildDocumentsUriUsingTree(folder, id)
            resolver.query(children, columns, null, null, null)?.use {
                while (it.moveToNext()) {
                    val childId = it.getString(0) ?: continue
                    val childName = it.getString(1) ?: continue
                    if (childName.startsWith('.') || childName.lowercase() in SystemEntries) continue
                    val childPath = "$path/${partName(childName)}"
                    if (it.getString(2) == Document.MIME_TYPE_DIR) {
                        folders += childId to childPath
                    } else {
                        val uri = DocumentsContract.buildDocumentUriUsingTree(folder, childId)
                        files += FolderFile(uri, childPath, if (it.isNull(3)) -1 else it.getLong(3))
                    }
                }
            } ?: return null
        }
        root to files.sortedWith { a, b -> comparePaths(a.path, b.path) }
    } catch (e: RuntimeException) {
        Log.w(Tag, "$folder is not read: $e")
        null
    }

    // What [file] is called among the upload's.
    private fun nameOf(file: Uri) = partName(describe(file)?.first ?: UnnamedFile)

    /** The name and the length of [file], -1 where unknown; null where the file is gone. */
    private fun describe(file: Uri): Pair<String?, Long>? = try {
        val columns = arrayOf(OpenableColumns.DISPLAY_NAME, OpenableColumns.SIZE)
        resolver.query(file, columns, null, null, null)?.use {
            if (!it.moveToFirst()) return null
            (if (it.isNull(0)) null else it.getString(0)) to (if (it.isNull(1)) -1L else it.getLong(1))
        }
    } catch (e: RuntimeException) {
        // The providers of documents refuse with exceptions of many kinds: one taken away, a grant given back.
        Log.w(Tag, "$file is not there: $e")
        null
    }

    // The length of a file whose provider tells none, but can open it.
    private fun measure(file: Uri): Long = try {
        resolver.openFileDescriptor(file, "r")?.use { it.statSize } ?: -1
    } catch (e: Exception) {
        // The file cannot be opened, or its provider refuses in one of its many ways ([describe]).
        Log.w(Tag, "$file is not measured: $e")
        -1
    }
}

// The name of a file among the upload's: the player takes `/` for a folder, and a folder of Windows refuses more.
private fun partName(name: String) = fileName(name) ?: UnnamedFile

// Names as the file managers order them, numbers by their value; frozen, for the jobs run on several threads.
private val PathCollator = (Collator.getInstance() as RuleBasedCollator).apply { numericCollation = true }.freeze()

// Folder by folder, so that "Album/…" stays before "Album 2/…", as the web client orders a dropped folder.
private fun comparePaths(a: String, b: String): Int {
    val left = a.split('/')
    val right = b.split('/')
    for (i in 0 until minOf(left.size, right.size)) {
        val order = PathCollator.compare(left[i], right[i])
        if (order != 0) return order
    }
    return left.size - right.size
}
