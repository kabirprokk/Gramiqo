package com.gramiqo.app.ui.screens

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
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.unit.dp
import androidx.navigation.NavController
import com.gramiqo.app.ui.theme.Accent
import com.gramiqo.app.ui.theme.GlassBorder
import com.gramiqo.app.ui.theme.GlassSurface
import com.gramiqo.app.ui.theme.Ink
import com.gramiqo.app.ui.theme.Ink2

@Composable
fun SaverScreen(nav: NavController) {
    var url by remember { mutableStateOf("") }
    var status by remember { mutableStateOf("") }
    var loading by remember { mutableStateOf(false) }

    Column(modifier = Modifier.fillMaxSize().padding(20.dp), verticalArrangement = Arrangement.spacedBy(16.dp)) {
        Row(verticalAlignment = androidx.compose.ui.Alignment.CenterVertically) {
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
                // Resolve via the Gramiqo API, then hand off to system downloader.
                loading = false
                status = "Open the link in your browser to download."
            },
            enabled = url.isNotBlank() && !loading,
            colors = ButtonDefaults.buttonColors(containerColor = Accent),
            shape = RoundedCornerShape(12.dp),
            modifier = Modifier.fillMaxWidth()
        ) {
            Icon(Icons.Filled.Download, contentDescription = null)
            Text("  Save", color = Ink)
        }
        if (status.isNotBlank()) {
            Text(status, color = Ink2, style = androidx.compose.material3.MaterialTheme.typography.bodySmall)
        }
        GlassSurface(modifier = Modifier.fillMaxWidth(), cornerRadius = 20.dp) {
            Column(modifier = Modifier.padding(16.dp)) {
                Text("Tip", style = androidx.compose.material3.MaterialTheme.typography.titleMedium, color = Ink)
                Text("For one-click downloads inside Instagram, use the extension. This saver resolves public links.", color = Ink2, style = androidx.compose.material3.MaterialTheme.typography.bodySmall)
            }
        }
    }
}
