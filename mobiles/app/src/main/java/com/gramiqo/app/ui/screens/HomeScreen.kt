package com.gramiqo.app.ui.screens

import android.app.DownloadManager
import android.content.Context
import android.net.Uri
import android.os.Environment
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Download
import androidx.compose.material.icons.filled.Language
import androidx.compose.material.icons.filled.Search
import androidx.compose.material.icons.filled.Settings
import androidx.compose.material.icons.filled.Shield
import androidx.compose.material.icons.filled.VideoLibrary
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.Icon
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import com.gramiqo.app.data.ResolveClient
import com.gramiqo.app.ui.theme.Accent
import com.gramiqo.app.ui.theme.GlassBorder
import com.gramiqo.app.ui.theme.GlassSurface
import com.gramiqo.app.ui.theme.Ink
import com.gramiqo.app.ui.theme.Ink2
import com.gramiqo.app.ui.theme.Ink3
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext

@Composable
fun HomeScreen(initialUrl: String = "") {
    val ctx = androidx.compose.ui.platform.LocalContext.current
    var url by remember { mutableStateOf(initialUrl) }
    var status by remember { mutableStateOf("") }
    var loading by remember { mutableStateOf(false) }
    val scope = rememberCoroutineScope()

    Column(
        modifier = Modifier.fillMaxSize().verticalScroll(rememberScrollState()).padding(20.dp),
        verticalArrangement = Arrangement.spacedBy(16.dp)
    ) {
        // Header
        Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(10.dp)) {
            Text("Gramiqo", style = androidx.compose.material3.MaterialTheme.typography.headlineLarge, color = Ink)
            Spacer(Modifier.weight(1f))
            Text("v3.4.0", style = androidx.compose.material3.MaterialTheme.typography.labelMedium, color = Ink3)
        }

        // Hero
        Text("Download anywhere.\nNo setup.", style = androidx.compose.material3.MaterialTheme.typography.headlineLarge, color = Ink)
        Text("1080p+ MP4 and 320kbps MP3 on Instagram & YouTube. Clip any segment. Block ads everywhere.", style = androidx.compose.material3.MaterialTheme.typography.bodyLarge, color = Ink2)
        Row(horizontalArrangement = Arrangement.spacedBy(12.dp)) {
            Text("✓ No account", style = androidx.compose.material3.MaterialTheme.typography.bodySmall, color = Ink3)
            Text("✓ No server", style = androidx.compose.material3.MaterialTheme.typography.bodySmall, color = Ink3)
            Text("✓ Works offline", style = androidx.compose.material3.MaterialTheme.typography.bodySmall, color = Ink3)
        }

        // Pipeline
        Text("How it flows", style = androidx.compose.material3.MaterialTheme.typography.titleLarge, color = Ink)
        Row(horizontalArrangement = Arrangement.spacedBy(8.dp), modifier = Modifier.fillMaxWidth()) {
            PipeStep(Modifier.weight(1f), "01", "Capture", "Live stream")
            PipeStep(Modifier.weight(1f), "02", "Resolve", "Best quality")
        }
        Row(horizontalArrangement = Arrangement.spacedBy(8.dp), modifier = Modifier.fillMaxWidth()) {
            PipeStep(Modifier.weight(1f), "03", "Mux", "On-device")
            PipeStep(Modifier.weight(1f), "04", "Save", "Downloads")
        }

        // Features
        Text("Everything you need", style = androidx.compose.material3.MaterialTheme.typography.titleLarge, color = Ink)
        val features = listOf(
            Triple(Icons.Filled.Download, "1080p+ MP4", "Lossless on-device mux"),
            Triple(Icons.Filled.VideoLibrary, "320 kbps MP3", "Encoded locally"),
            Triple(Icons.Filled.Search, "5-col search", "Live as you type"),
            Triple(Icons.Filled.Shield, "Ad blocker", "160+ network rules"),
        )
        features.chunked(2).forEach { row ->
            Row(horizontalArrangement = Arrangement.spacedBy(8.dp), modifier = Modifier.fillMaxWidth()) {
                row.forEach { (ic, t, s) -> FeatureTile(Modifier.weight(1f), ic, t, s) }
                if (row.size == 1) Spacer(Modifier.weight(1f))
            }
        }

        // Web saver
        GlassSurface(modifier = Modifier.fillMaxWidth(), cornerRadius = 20.dp) {
            Column(modifier = Modifier.padding(16.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
                Text("Save a public link", style = androidx.compose.material3.MaterialTheme.typography.titleLarge, color = Ink)
                Text("Paste any public Reel or Post URL.", style = androidx.compose.material3.MaterialTheme.typography.bodySmall, color = Ink2)
                OutlinedTextField(
                    value = url,
                    onValueChange = { url = it },
                    label = { Text("Paste Reel / Post URL", color = Ink2) },
                    modifier = Modifier.fillMaxWidth(),
                    shape = RoundedCornerShape(14.dp),
                    singleLine = true
                )
                Button(
                    onClick = {
                        loading = true
                        status = "Resolving…"
                        scope.launch {
                            val res = withContext(Dispatchers.IO) { ResolveClient.resolve(url) }
                            if (!res.ok || res.medias.isEmpty()) {
                                status = res.error ?: "Could not resolve"
                                loading = false
                                return@launch
                            }
                            val pick = res.medias.firstOrNull { !it.videoOnly } ?: res.medias.first()
                            val dm = ctx.getSystemService(Context.DOWNLOAD_SERVICE) as DownloadManager
                            val req = DownloadManager.Request(Uri.parse(pick.url))
                                .setTitle(res.title)
                                .setNotificationVisibility(DownloadManager.Request.VISIBILITY_VISIBLE_NOTIFY_COMPLETED)
                                .setDestinationInExternalPublicDir(Environment.DIRECTORY_DOWNLOADS, "gramiqo-${System.currentTimeMillis()}.mp4")
                            dm.enqueue(req)
                            status = "Downloading: " + pick.quality.ifBlank { "best" }
                            loading = false
                        }
                    },
                    enabled = url.isNotBlank() && !loading,
                    colors = ButtonDefaults.buttonColors(containerColor = Accent),
                    shape = RoundedCornerShape(12.dp),
                    modifier = Modifier.fillMaxWidth()
                ) {
                    if (loading) CircularProgressIndicator(color = Ink, modifier = Modifier.height(18.dp)) else Icon(Icons.Filled.Download, contentDescription = null)
                    Text("  Save", color = Ink)
                }
                if (status.isNotBlank()) {
                    Text(status, color = Ink2, style = androidx.compose.material3.MaterialTheme.typography.bodySmall)
                }
            }
        }

        // Install
        Text("Install in 3 steps", style = androidx.compose.material3.MaterialTheme.typography.titleLarge, color = Ink)
        listOf(
            "01" to ("Download & unzip" to "Get the ZIP, extract the folder."),
            "02" to ("Developer mode on" to "Open chrome://extensions, toggle it."),
            "03" to ("Load unpacked" to "Select the folder with manifest.json."),
        ).forEach { (n, pair) ->
            Surface(shape = RoundedCornerShape(14.dp), color = GlassSurface, border = androidx.compose.foundation.BorderStroke(1.dp, GlassBorder), modifier = Modifier.fillMaxWidth()) {
                Column(modifier = Modifier.padding(14.dp)) {
                    Text(n, style = androidx.compose.material3.MaterialTheme.typography.labelMedium, color = Ink3)
                    Text(pair.first, style = androidx.compose.material3.MaterialTheme.typography.titleMedium, color = Ink)
                    Text(pair.second, style = androidx.compose.material3.MaterialTheme.typography.bodySmall, color = Ink2)
                }
            }
        }

        Spacer(Modifier.height(8.dp))
        Text("v3.4.0 · MIT", style = androidx.compose.material3.MaterialTheme.typography.labelMedium, color = Ink3)
    }
}

@Composable
private fun PipeStep(modifier: Modifier, n: String, t: String, d: String) {
    Surface(modifier = modifier, shape = RoundedCornerShape(16.dp), color = GlassSurface, border = androidx.compose.foundation.BorderStroke(1.dp, GlassBorder)) {
        Column(modifier = Modifier.padding(12.dp), verticalArrangement = Arrangement.spacedBy(4.dp)) {
            Text(n, style = androidx.compose.material3.MaterialTheme.typography.labelMedium, color = Ink3)
            Text(t, style = androidx.compose.material3.MaterialTheme.typography.titleMedium, color = Ink)
            Text(d, style = androidx.compose.material3.MaterialTheme.typography.bodySmall, color = Ink3)
        }
    }
}

@Composable
private fun FeatureTile(modifier: Modifier, icon: ImageVector, title: String, sub: String) {
    Surface(modifier = modifier, shape = RoundedCornerShape(16.dp), color = GlassSurface, border = androidx.compose.foundation.BorderStroke(1.dp, GlassBorder)) {
        Row(modifier = Modifier.padding(12.dp), horizontalArrangement = Arrangement.spacedBy(10.dp), verticalAlignment = Alignment.CenterVertically) {
            Icon(icon, contentDescription = null, tint = Accent, modifier = Modifier.size(20.dp))
            Column {
                Text(title, style = androidx.compose.material3.MaterialTheme.typography.titleMedium, color = Ink)
                Text(sub, style = androidx.compose.material3.MaterialTheme.typography.bodySmall, color = Ink3)
            }
        }
    }
}
