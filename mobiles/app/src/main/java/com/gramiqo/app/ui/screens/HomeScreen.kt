package com.gramiqo.app.ui.screens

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
import androidx.compose.material.icons.filled.Settings
import androidx.compose.material.icons.filled.VideoLibrary
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.navigation.NavController
import com.gramiqo.app.ui.theme.Accent
import com.gramiqo.app.ui.theme.GlassBorder
import com.gramiqo.app.ui.theme.GlassSurface
import com.gramiqo.app.ui.theme.Ink
import com.gramiqo.app.ui.theme.Ink2
import com.gramiqo.app.ui.theme.Ink3

@Composable
fun HomeScreen(nav: NavController) {
    Box(
        modifier = Modifier
            .fillMaxSize()
            .background(
                Brush.verticalGradient(listOf(Ink.copy(alpha = 0.05f), Ink.copy(alpha = 0f)))
            )
    ) {
        Column(
            modifier = Modifier
                .fillMaxSize()
                .verticalScroll(rememberScrollState())
                .padding(24.dp),
            verticalArrangement = Arrangement.spacedBy(16.dp)
        ) {
            Spacer(Modifier.height(8.dp))
            Text("Gramiqo", style = androidx.compose.material3.MaterialTheme.typography.headlineLarge, color = Ink)
            Text("Download anywhere. No setup.", style = androidx.compose.material3.MaterialTheme.typography.bodyLarge, color = Ink2)

            GlassSurface(modifier = Modifier.fillMaxWidth(), cornerRadius = 24.dp) {
                Column(modifier = Modifier.padding(20.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
                    Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(12.dp)) {
                        Icon(Icons.Filled.Download, contentDescription = null, tint = Accent)
                        Text("Paste a link to save", style = androidx.compose.material3.MaterialTheme.typography.titleMedium, color = Ink)
                    }
                    Text("1080p+ MP4 and 320kbps MP3 on Instagram & YouTube.", style = androidx.compose.material3.MaterialTheme.typography.bodySmall, color = Ink3)
                    Button(
                        onClick = { nav.navigate("saver") },
                        colors = ButtonDefaults.buttonColors(containerColor = Accent),
                        shape = RoundedCornerShape(12.dp),
                        modifier = Modifier.fillMaxWidth()
                    ) {
                        Text("Open saver", color = Ink)
                    }
                }
            }

            Row(horizontalArrangement = Arrangement.spacedBy(12.dp), modifier = Modifier.fillMaxWidth()) {
                GlassTile(Modifier.weight(1f), Icons.Filled.Language, "Browser", "IG & YT") { nav.navigate("browser") }
                GlassTile(Modifier.weight(1f), Icons.Filled.VideoLibrary, "Downloads", "Saved files") { nav.navigate("downloads") }
            }
            Row(horizontalArrangement = Arrangement.spacedBy(12.dp), modifier = Modifier.fillMaxWidth()) {
                GlassTile(Modifier.weight(1f), Icons.Filled.Settings, "Settings", "Toggles") { nav.navigate("settings") }
                GlassTile(Modifier.weight(1f), Icons.Filled.Download, "Helper", "HD boost") { nav.navigate("settings") }
            }

            Spacer(Modifier.height(24.dp))
            Text("v3.4.0 · MIT", style = androidx.compose.material3.MaterialTheme.typography.labelMedium, color = Ink3)
        }
    }
}

@Composable
private fun GlassTile(modifier: Modifier, icon: androidx.compose.ui.graphics.vector.ImageVector, title: String, sub: String, onClick: () -> Unit) {
    androidx.compose.material3.Surface(
        onClick = onClick,
        modifier = modifier,
        shape = RoundedCornerShape(20.dp),
        color = GlassSurface,
        border = androidx.compose.foundation.BorderStroke(1.dp, GlassBorder)
    ) {
        Column(modifier = Modifier.padding(16.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
            Icon(icon, contentDescription = null, tint = Accent, modifier = Modifier.size(22.dp))
            Text(title, style = androidx.compose.material3.MaterialTheme.typography.titleMedium, color = Ink)
            Text(sub, style = androidx.compose.material3.MaterialTheme.typography.bodySmall, color = Ink3)
        }
    }
}
