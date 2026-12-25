package com.tarasovlabs.aimpremotecontrol.ui

import android.annotation.SuppressLint
import android.content.ActivityNotFoundException
import android.content.Context
import android.content.Intent
import android.graphics.Bitmap
import android.net.Uri
import android.net.http.SslError
import android.util.Log
import android.view.ViewGroup
import android.webkit.HttpAuthHandler
import android.webkit.SslErrorHandler
import android.webkit.RenderProcessGoneDetail
import android.webkit.WebResourceError
import android.webkit.WebResourceRequest
import android.webkit.WebResourceResponse
import android.webkit.WebView
import android.webkit.WebViewClient
import android.widget.FrameLayout
import androidx.activity.compose.BackHandler
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.ime
import androidx.compose.foundation.layout.imeAnimationSource
import androidx.compose.foundation.layout.imeAnimationTarget
import androidx.compose.foundation.layout.windowInsetsPadding
import androidx.compose.material3.Surface
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.State
import androidx.compose.runtime.derivedStateOf
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.produceState
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.viewinterop.AndroidView
import androidx.core.graphics.Insets
import androidx.core.view.ViewCompat
import androidx.core.view.WindowInsetsCompat
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.compose.LifecycleEventEffect
import com.tarasovlabs.aimpremotecontrol.App
import com.tarasovlabs.aimpremotecontrol.bridge.BridgeSession
import com.tarasovlabs.aimpremotecontrol.bridge.Shown
import com.tarasovlabs.aimpremotecontrol.bridge.GreetedPlayer
import com.tarasovlabs.aimpremotecontrol.bridge.Saved
import com.tarasovlabs.aimpremotecontrol.bridge.SharedView
import com.tarasovlabs.aimpremotecontrol.bridge.UploadAsk
import com.tarasovlabs.aimpremotecontrol.bridge.UploadFrom
import com.tarasovlabs.aimpremotecontrol.bridge.Uploaded
import com.tarasovlabs.aimpremotecontrol.bridge.WebBridge
import com.tarasovlabs.aimpremotecontrol.network.HostForms
import com.tarasovlabs.aimpremotecontrol.network.LocalNetworks
import com.tarasovlabs.aimpremotecontrol.network.hostForms
import com.tarasovlabs.aimpremotecontrol.network.sameOrigin
import com.tarasovlabs.aimpremotecontrol.player.PlayerConnection
import com.tarasovlabs.aimpremotecontrol.players.Player
import com.tarasovlabs.aimpremotecontrol.transfers.pickedTypes
import java.io.ByteArrayInputStream
import java.util.concurrent.atomic.AtomicReference
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.MainScope
import kotlinx.coroutines.cancel
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.flow.flatMapLatest
import kotlinx.coroutines.flow.flowOf
import kotlinx.coroutines.flow.map
import okhttp3.HttpUrl
import okhttp3.HttpUrl.Companion.toHttpUrlOrNull

private const val Tag = "PlayerWebView"

// The part of its height the keyboard is up by when the page gives it its room.
private const val KeyboardAllButUp = 0.9f

/**
 * The web client of the connected player, loaded from the player itself. The pages are the player's public
 * ones; what only a device the player lets in may ask, the client asks of the app over the bridge, and the app
 * asks the player through [connection]. [onAccessRefused] comes when the player lets the device in no more, and
 * [onLoadFailed] when the page does not load. The page is told to show [shown] as it greets the app, or at once
 * where it has; [onShown] comes then.
 *
 * Back on the client's first screen leaves the app with the player connected, as the player's own app
 * would. The way to the other players is to disconnect, which the client offers: [onDisconnect]. The client also
 * offers to leave the player for good: [onLeave] has the player end the device's session, and throws where it did not.
 *
 * The web view is the player's alone. The page comes over plain HTTP and may be anybody's in the network,
 * so it gets nothing it asks another address for, a link that leads elsewhere opens in the browser, and the
 * web view answers no request for a login: the app has none to give.
 */
@SuppressLint("SetJavaScriptEnabled")
@Composable
fun PlayerWebView(
    player: Player,
    connection: StateFlow<PlayerConnection?>,
    shown: Flow<Shown?>,
    onShown: () -> Unit,
    onDisconnect: () -> Unit,
    onLeave: suspend () -> Unit,
    onRequestAccess: () -> Unit,
    onAccessRefused: () -> Unit,
    onLoadFailed: (reason: String) -> Unit
) {
    val app = LocalContext.current.applicationContext as App
    val transfers = app.transfers
    // A file the page saves may need the downloads folder, and its progress is told in a notification.
    val permissions = rememberPermissions()
    val uploads = remember(player.id) { transfers.uploads.shown(player.id) }
    val shared = remember { transfers.uploads.shared.map { it?.let { SharedView(it.files.size, it.name) } } }
    // What the user picks for an upload, as the system's picker gives it: the files, or the folder.
    val picking = remember { AtomicReference<CompletableDeferred<List<Uri>>?>() }
    val picker = rememberLauncherForActivityResult(ActivityResultContracts.OpenMultipleDocuments()) { files ->
        picking.getAndSet(null)?.complete(files)
    }
    val folderPicker = rememberLauncherForActivityResult(ActivityResultContracts.OpenDocumentTree()) { folder ->
        picking.getAndSet(null)?.complete(listOfNotNull(folder))
    }
    // Has the user pick what the page asked for, and sends it.
    suspend fun upload(ask: UploadAsk): Uploaded {
        if (ask.from == UploadFrom.Shared) return transfers.uploads.startShared(player.id, ask.path, ask.playlistId)
        val picked = CompletableDeferred<List<Uri>>()
        // One picker at a time: that of a page that is gone may be open still, and would answer for this one.
        if (!picking.compareAndSet(null, picked)) return Uploaded.Failed
        try {
            if (ask.from == UploadFrom.Folder) folderPicker.launch(null) else picker.launch(pickedTypes(ask.formats))
        } catch (e: ActivityNotFoundException) {
            Log.w(Tag, "no picker of files: $e")
            picking.set(null)
            return Uploaded.Failed
        }
        val files = picked.await()
        return when {
            files.isEmpty() -> Uploaded.Started(0)
            ask.from == UploadFrom.Folder ->
                transfers.uploads.startFolder(player.id, ask.path, ask.playlistId, files.single())

            else -> transfers.uploads.start(player.id, ask.path, ask.playlistId, files)
        }
    }
    // Where the requests of the page run: on the main thread, as the bridge hears the page and answers it.
    val scope = remember { MainScope() }
    DisposableEffect(scope) { onDispose { scope.cancel() } }
    val root = remember(player.host, player.port, player.https) { player.root }
    val disconnect by rememberUpdatedState(onDisconnect)
    val leave by rememberUpdatedState(onLeave)
    val requestAccess by rememberUpdatedState(onRequestAccess)
    val shownOnPage by rememberUpdatedState(onShown)
    val refused by rememberUpdatedState(onAccessRefused)
    val loadFailed by rememberUpdatedState(onLoadFailed)
    var view by remember { mutableStateOf<WebView?>(null) }
    var canGoBack by remember { mutableStateOf(false) }
    // Whether the page that is loaded has greeted the app over the bridge: only such a page is the client,
    // with its button that disconnects.
    var greeted by remember { mutableStateOf(false) }
    // Counts the web views made for the player: one whose renderer is gone is good for nothing.
    var generation by remember { mutableIntStateOf(0) }
    // The web view connects through the process's network, which is to be the player's before the page loads.
    var networkSettled by remember(root) { mutableStateOf(false) }
    LaunchedEffect(root) { LocalNetworks.holdProcess(root.host) { networkSettled = true } }

    // On the client's first screen Back is the system's, which shows the launcher under the gesture as it goes; the
    // activity keeps the page (MainActivity.finishAfterTransition). On a page that is not the client nothing on the
    // screen leads to the players. The page goes back by itself: the web view's own back passes over what the page
    // opened with no touch of the user, as the dialog a notification asks for, and tells there is nowhere to go.
    BackHandler(enabled = canGoBack || !greeted) {
        if (canGoBack) view?.evaluateJavascript("history.back()", null) else onDisconnect()
    }

    LaunchedEffect(connection) {
        connection.awaitRefused()
        refused()
    }
    // A device that may manage the player's connections is told of the devices that wait to be let in in
    // notifications, which need the user's leave from Android 13 on.
    LaunchedEffect(connection) {
        connection.awaitManager()
        permissions.ask(AppPermission.Notifications)
    }
    // Out of sight the app may have slept, and its connections with it.
    LifecycleEventEffect(Lifecycle.Event.ON_START) { connection.value?.wake() }

    // Drawn under the system bars and the cutout: the page keeps its content clear of them by the safe-area insets
    // it is given, and its backgrounds reach the edges. Only the keyboard takes room from it, once it is up.
    val keyboard by keyboardRoom()
    Surface(modifier = Modifier.fillMaxSize()) {
        Box(
            modifier = Modifier
                .fillMaxSize()
                .windowInsetsPadding(WindowInsets(bottom = keyboard))
        ) {
            // The page is told the icon as it greets: one changed since shows on the next page. So are the forms of
            // the host, for what the page shows of the player, those known by then.
            val icon by rememberUpdatedState(player.icon)
            val forms by produceState<HostForms?>(null, player.host) { value = hostForms(player.host) }
            if (networkSettled) key(player.id, generation) {
                val bridge = remember {
                    BridgeSession(
                        scope = scope,
                        connection = connection,
                        player = { GreetedPlayer(icon, forms?.ip, forms?.dns) },
                        onGreeting = { greeted = true },
                        onDisconnect = { disconnect() },
                        onLeave = { leave() },
                        onRequestAccess = { requestAccess() },
                        onSave = { saving ->
                            permissions.ask(AppPermission.Storage, AppPermission.Notifications)
                            permissions.answered()
                            if (permissions.allowed(AppPermission.Storage)) {
                                transfers.downloads.start(player.id, saving)
                            } else {
                                Saved.Denied
                            }
                        },
                        uploads = uploads,
                        onUpload = { ask ->
                            // Its progress is told in a notification as well.
                            permissions.ask(AppPermission.Notifications)
                            permissions.answered()
                            upload(ask)
                        },
                        onCancelUpload = transfers.uploads::cancel,
                        shared = shared,
                        onDropShared = transfers.uploads::dropShared,
                        shown = shown,
                        onShown = { shownOnPage() },
                        playerData = app.playerData.of(player.id),
                        log = WebBridge::log
                    )
                }
                DisposableEffect(bridge) { onDispose(bridge::close) }
                // The bar below is under the keyboard once the keyboard is given its room, which comes after its insets.
                DisposableEffect(keyboard) {
                    view?.requestApplyInsets()
                    onDispose { }
                }

                AndroidView(
                    modifier = Modifier.fillMaxSize(),
                    factory = { context ->
                        WebView(context).apply {
                            // Without them the view is measured by its content, and the client's lists get no height.
                            layoutParams = ViewGroup.LayoutParams(
                                ViewGroup.LayoutParams.MATCH_PARENT,
                                ViewGroup.LayoutParams.MATCH_PARENT
                            )
                            settings.javaScriptEnabled = true
                            settings.domStorageEnabled = true
                            // A player's page has no business with the files of the device or of other apps.
                            settings.allowFileAccess = false
                            settings.allowContentAccess = false
                            webViewClient = object : WebViewClient() {
                                override fun onPageStarted(view: WebView, url: String, favicon: Bitmap?) {
                                    greeted = false
                                }

                                // The client's screens are entries of the history, made without loading a page.
                                override fun doUpdateVisitedHistory(view: WebView, url: String, isReload: Boolean) {
                                    canGoBack = view.copyBackForwardList().currentIndex > 0
                                }

                                override fun shouldOverrideUrlLoading(view: WebView, request: WebResourceRequest): Boolean {
                                    if (!request.isForMainFrame || root.isOriginOf(request.url)) return false
                                    // Only where the user followed a link: a page opens nothing by itself.
                                    if (request.hasGesture()) openOutside(view.context, request.url)
                                    return true
                                }

                                // Called for whatever the page asks for, on a thread of the web view's own; not
                                // for where an answer redirects.
                                override fun shouldInterceptRequest(
                                    view: WebView,
                                    request: WebResourceRequest
                                ): WebResourceResponse? {
                                    // Not an address of the web: the page's own blob: or data:.
                                    val address = request.url.toString().toHttpUrlOrNull() ?: return null
                                    if (root.sameOrigin(address)) return null
                                    Log.w(Tag, "not loaded, it is not the player's: ${address.redact()}")
                                    return WebResourceResponse(
                                        "text/plain",
                                        "utf-8",
                                        403,
                                        "Not the player",
                                        emptyMap(),
                                        ByteArrayInputStream(ByteArray(0))
                                    )
                                }

                                // The web view is told who asks and no more: not how, and not at which port, so
                                // it cannot tell the player from whoever asks in its name. The app has no login
                                // to answer with: the player knows the device by its token.
                                override fun onReceivedHttpAuthRequest(
                                    view: WebView,
                                    handler: HttpAuthHandler,
                                    host: String,
                                    realm: String
                                ) {
                                    Log.w(Tag, "a login asked of the web view, which has none")
                                    handler.cancel()
                                }

                                // The system takes the renderer of a page out of sight when it is short of memory.
                                // Unanswered, that ends the app; the view cannot be used again, so another is made.
                                override fun onRenderProcessGone(view: WebView, detail: RenderProcessGoneDetail): Boolean {
                                    Log.w(Tag, "the renderer is gone, crashed: ${detail.didCrash()}")
                                    greeted = false
                                    canGoBack = false
                                    generation++
                                    return true
                                }

                                override fun onReceivedError(
                                    view: WebView,
                                    request: WebResourceRequest,
                                    error: WebResourceError
                                ) {
                                    if (request.isForMainFrame) loadFailed("${error.errorCode} ${error.description}")
                                }

                                // A certificate the system does not trust is not taken, as a browser would not
                                // without the user's word; the app's own check found it first, as a rule.
                                override fun onReceivedSslError(view: WebView, handler: SslErrorHandler, error: SslError) {
                                    handler.cancel()
                                    if (root.sameOrigin(error.url.toHttpUrlOrNull() ?: return)) {
                                        loadFailed("certificate: ${error.primaryError}")
                                    }
                                }
                            }
                            WebBridge.attach(this, root.toString().removeSuffix("/"), WebBridge(bridge))
                            loadUrl(root.toString())
                            view = this
                        }.let { page ->
                            // The box around the two gives the keyboard its room. Told of the keyboard as well, the
                            // web view takes that room again from what the page shows, until it is laid out anew,
                            // and a dialog jumps up and back. So a frame about it hands on the insets less the
                            // keyboard's, and less the bar under the keyboard, as the web view leaves it out itself.
                            // The listener is the frame's, never the web view's own: up to Android 11 the web view
                            // learns its insets by a listener it sets on itself, and one set in its place leaves the
                            // page with no cutout or bar to keep clear of.
                            FrameLayout(context).apply {
                                ViewCompat.setOnApplyWindowInsetsListener(this) { _, insets ->
                                    val bar = WindowInsetsCompat.Type.navigationBars()
                                    val handed = WindowInsetsCompat.Builder(insets)
                                        .setInsets(WindowInsetsCompat.Type.ime(), Insets.NONE)
                                    if (keyboard > 0) {
                                        val under = insets.getInsets(bar)
                                        handed.setInsets(bar, Insets.of(under.left, under.top, under.right, 0))
                                    }
                                    handed.build()
                                }
                                addView(page)
                            }
                        }
                    },
                    onRelease = { (it.getChildAt(0) as WebView).destroy() }
                )
            }
        }
    }
}

/** Waits until the player tells of the devices that wait to be let in: this one may manage its connections. */
@OptIn(ExperimentalCoroutinesApi::class)
private suspend fun StateFlow<PlayerConnection?>.awaitManager() {
    flatMapLatest { it?.waitingRequests ?: flowOf(null) }.first { it != null }
}

/** Waits until the player lets the device in no more. */
@OptIn(ExperimentalCoroutinesApi::class)
private suspend fun StateFlow<PlayerConnection?>.awaitRefused() {
    flatMapLatest { it?.refused ?: flowOf(false) }.first { it }
}

/**
 * The room taken for the keyboard, in pixels, which changes once for a move of it, as in Chrome: it comes up over the
 * page as it is, which is laid out for the room left when the keyboard is all but up and hides most of the change, and
 * goes down from over a page already laid out without it. Resized with every frame of it, the page is laid out anew
 * faster than it is drawn, and a dialog jumps about and shows empty.
 */
@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun keyboardRoom(): State<Int> {
    val density by rememberUpdatedState(LocalDensity.current)
    val now = WindowInsets.ime
    val from = WindowInsets.imeAnimationSource
    val to = WindowInsets.imeAnimationTarget
    return remember(now, from, to) {
        derivedStateOf {
            val before = from.getBottom(density)
            val after = to.getBottom(density)
            if (after > before && now.getBottom(density) < after * KeyboardAllButUp) before else after
        }
    }
}

private fun HttpUrl.isOriginOf(address: Uri): Boolean = address.toString().toHttpUrlOrNull()?.let(::sameOrigin) == true

/** Opens a link in the browser. Only an address of the web: a page starts nothing else on the device. */
private fun openOutside(context: Context, link: Uri) {
    if (link.scheme != "http" && link.scheme != "https") return
    try {
        context.startActivity(Intent(Intent.ACTION_VIEW, link).addCategory(Intent.CATEGORY_BROWSABLE))
    } catch (e: ActivityNotFoundException) {
        Log.w(Tag, "nothing on the device opens a link: ${e.message}")
    }
}
