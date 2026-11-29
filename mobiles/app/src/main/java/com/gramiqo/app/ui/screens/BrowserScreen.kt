package com.gramiqo.app.ui.screens

import android.content.Context
import android.net.Uri
import android.os.Environment
import android.webkit.WebResourceRequest
import android.webkit.WebResourceResponse
import android.webkit.WebView
import android.webkit.WebViewClient
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.padding
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Download
import androidx.compose.material3.FloatingActionButton
import androidx.compose.material3.Icon
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.unit.dp
import androidx.compose.ui.viewinterop.AndroidView
import com.gramiqo.app.data.ResolveClient
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import java.io.ByteArrayInputStream

private val AD_HOSTS = setOf(
    "doubleclick.net", "googlesyndication.com", "googleadservices.com", "adnxs.com",
    "criteo.com", "criteo.net", "taboola.com", "outbrain.com", "amazon-adsystem.com",
    "rubiconproject.com", "pubmatic.com", "openx.net", "mgid.com", "revcontent.com",
    "adsterra.com", "propellerads.com", "exoclick.com", "popads.net", "popcash.net",
    "pagead2.googlesyndication.com", "adservice.google.com", "ads.youtube.com",
    "pixel.facebook.com", "an.facebook.com", "ads-twitter.com", "ads-api.twitter.com",
    "ads.linkedin.com", "ads.pinterest.com", "ads.tiktok.com", "analytics.tiktok.com",
    "samsungads.com", "iadsdk.apple.com", "media.net"
)

private fun isAd(url: String): Boolean {
    val host = Uri.parse(url)?.host?.lowercase() ?: return false
    if (AD_HOSTS.any { host == it || host.endsWith(".$it") }) return true
    val path = Uri.parse(url)?.path ?: ""
    if (path.endsWith("/ads.js") || path.endsWith("/pagead.js")) return true
    if (path.contains("/widget/ads.")) return true
    return false
}

@Composable
fun BrowserScreen(nav: Any? = null, initialUrl: String? = null) {
    val context = LocalContext.current
    val scope = rememberCoroutineScope()
    var url by remember { mutableStateOf(initialUrl?.takeIf { it.isNotBlank() } ?: "https://www.instagram.com/") }
    var status by remember { mutableStateOf("") }
    val webView = remember { WebView(context) }

    Box(modifier = Modifier.fillMaxSize()) {
        AndroidView(
            factory = {
                webView.apply {
                    settings.javaScriptEnabled = true
                    settings.domStorageEnabled = true
                    settings.userAgentString = "Mozilla/5.0 (Linux; Android 14) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Mobile Safari/537.36"
                    webViewClient = object : WebViewClient() {
                        override fun shouldOverrideUrlLoading(view: WebView?, request: WebResourceRequest?): Boolean = false
                        override fun shouldInterceptRequest(view: WebView?, request: WebResourceRequest?): WebResourceResponse? {
                            val u = request?.url?.toString() ?: return null
                            if (isAd(u)) {
                                return WebResourceResponse("text/plain", "UTF-8", ByteArrayInputStream(ByteArray(0)))
                            }
                            return null
                        }
                    }
                    loadUrl(url)
                }
            },
            modifier = Modifier.fillMaxSize()
        )
        // Tab switcher (IG / YT)
        androidx.compose.foundation.layout.Row(
            modifier = Modifier.align(androidx.compose.ui.Alignment.TopCenter).padding(top = 8.dp),
            horizontalArrangement = androidx.compose.foundation.layout.Arrangement.spacedBy(8.dp)
        ) {
            androidx.compose.material3.Button(onClick = { url = "https://www.instagram.com/"; webView.loadUrl(url) }, colors = androidx.compose.material3.ButtonDefaults.buttonColors(containerColor = Color(0x59FFFFFF))) {
                androidx.compose.material3.Text("Instagram", color = Color.White)
            }
            androidx.compose.material3.Button(onClick = { url = "https://www.youtube.com/"; webView.loadUrl(url) }, colors = androidx.compose.material3.ButtonDefaults.buttonColors(containerColor = Color(0x59FFFFFF))) {
                androidx.compose.material3.Text("YouTube", color = Color.White)
            }
        }
        // Floating download
        androidx.compose.material3.FloatingActionButton(
            onClick = {
                status = "Resolving…"
                scope.launch {
                    val res = withContext(Dispatchers.IO) { ResolveClient.resolve(webView.url ?: url) }
                    if (!res.ok || res.medias.isEmpty()) { status = res.error ?: "Not found"; return@launch }
                    val pick = res.medias.firstOrNull { !it.videoOnly } ?: res.medias.first()
                    val dm = context.getSystemService(Context.DOWNLOAD_SERVICE) as android.app.DownloadManager
                    val req = android.app.DownloadManager.Request(android.net.Uri.parse(pick.url))
                        .setTitle(res.title)
                        .setNotificationVisibility(android.app.DownloadManager.Request.VISIBILITY_VISIBLE_NOTIFY_COMPLETED)
                        .setDestinationInExternalPublicDir(android.os.Environment.DIRECTORY_DOWNLOADS, "gramiqo-${System.currentTimeMillis()}.mp4")
                    dm.enqueue(req)
                    status = "Downloading: ${pick.quality.ifBlank { "best" }}"
                }
            },
            modifier = Modifier.align(androidx.compose.ui.Alignment.BottomEnd).padding(16.dp),
            containerColor = Color(0xFFC83E18)
        ) {
            androidx.compose.material3.Icon(Icons.Filled.Download, contentDescription = "Download", tint = Color.White)
        }
        if (status.isNotBlank()) {
            androidx.compose.material3.Text(
                status,
                color = Color.White,
                modifier = Modifier.align(androidx.compose.ui.Alignment.BottomCenter).padding(bottom = 80.dp)
            )
        }
    }
}
