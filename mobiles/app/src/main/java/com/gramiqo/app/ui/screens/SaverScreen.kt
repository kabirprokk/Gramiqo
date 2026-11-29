package com.gramiqo.app.ui.screens

import android.app.DownloadManager
import android.content.Context
import android.net.Uri
import android.os.Environment
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.ArrowBack
import androidx.compose.material.icons.filled.Download
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.unit.dp
import androidx.navigation.NavController
import com.gramiqo.app.data.ResolveClient
import com.gramiqo.app.ui.theme.Accent
import com.gramiqo.app.ui.theme.GlassSurface
import com.gramiqo.app.ui.theme.Ink
import com.gramiqo.app.ui.theme.Ink2
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext

@Composable
fun SaverScreen(nav: NavController) {
    val ctx = LocalContext.current
    var url by remember { mutableStateOf("") }
    var status by remember { mutableStateOf("") }
    var loading by remember { mutableStateOf(false) }
    val scope = rememberCoroutineScope()

    Column(modifier = Modifier.fillMaxSize().padding(20.dp), verticalArrangement = Arrangement.spacedBy(16.dp)) {
        Row(verticalAlignment = Alignment.CenterVertically) {
            IconButton(onClick = { nav.popBackStack() }) { Icon(Icons.Filled.ArrowBack, contentDescription = "Back", tint = Ink) }
            Text("Web saver", style = androidx.compose.material3.MaterialTheme.typography.headlineMedium, color = Ink)
        }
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
        GlassSurface(modifier = Modifier.fillMaxWidth(), cornerRadius = 20.dp) {
            Column(modifier = Modifier.padding(16.dp)) {
                Text("Tip", style = androidx.compose.material3.MaterialTheme.typography.titleMedium, color = Ink)
                Text("For one-click inside Instagram, use the extension. This saver resolves public links.", color = Ink2, style = androidx.compose.material3.MaterialTheme.typography.bodySmall)
            }
        }
    }
}
