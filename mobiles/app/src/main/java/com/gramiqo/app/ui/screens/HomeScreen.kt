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
import androidx.compose.material.icons.filled.Search
import androidx.compose.material.icons.filled.Settings
import androidx.compose.material.icons.filled.Shield
import androidx.compose.material.icons.filled.VideoLibrary
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.vector.ImageVector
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
    Box(modifier = Modifier.fillMaxSize().background(Brush.verticalGradient(listOf(Ink.copy(alpha = 0.04f), Ink.copy(alpha = 0f))))) {
        Column(
            modifier = Modifier.fillMaxSize().verticalScroll(rememberScrollState()).padding(20.dp),
            verticalArrangement = Arrangement.spacedBy(14.dp)
        ) {
            Spacer(Modifier.height(4.dp))
            Text("Gramiqo", style = androidx.compose.material3.MaterialTheme.typography.headlineLarge, color = Ink)
            Text("Download anywhere. No setup.", style = androidx.compose.material3.MaterialTheme.typography.bodyLarge, color = Ink2)

            // Hero CTA glass card
            GlassSurface(modifier = Modifier.fillMaxWidth(), cornerRadius = 22.dp) {
                Column(modifier = Modifier.padding(18.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
                    Text("1080p+ MP4 · 320kbps MP3", style = androidx.compose.material3.MaterialTheme.typography.labelMedium, color = Accent)
                    Text("Save full-quality video & audio on Instagram and YouTube.", style = androidx.compose.material3.MaterialTheme.typography.titleMedium, color = Ink)
                    Button(
                        onClick = { nav.navigate("saver") },
                        colors = ButtonDefaults.buttonColors(containerColor = Accent),
                        shape = RoundedCornerShape(12.dp),
                        modifier = Modifier.fillMaxWidth()
                    ) {
                        Icon(Icons.Filled.Download, contentDescription = null, tint = Ink)
                        Text("  Open saver", color = Ink)
                    }
                }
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
                Triple(Icons.Filled.Download, "1080p+ MP4", "Full-quality video"),
                Triple(Icons.Filled.VideoLibrary, "320 kbps MP3", "Stereo audio"),
                Triple(Icons.Filled.Search, "5-col search", "Instagram grid"),
                Triple(Icons.Filled.Shield, "Ad blocker", "All sites"),
            )
            features.chunked(2).forEach { row ->
                Row(horizontalArrangement = Arrangement.spacedBy(8.dp), modifier = Modifier.fillMaxWidth()) {
                    row.forEach { (ic, t, s) ->
                        FeatureTile(Modifier.weight(1f), ic, t, s)
                    }
                    if (row.size == 1) Spacer(Modifier.weight(1f))
                }
            }

            Row(horizontalArrangement = Arrangement.spacedBy(8.dp), modifier = Modifier.fillMaxWidth()) {
                GlassTile(Modifier.weight(1f), Icons.Filled.Language, "Browser", "IG & YT") { nav.navigate("browser") }
                GlassTile(Modifier.weight(1f), Icons.Filled.Settings, "Settings", "Toggles") { nav.navigate("settings") }
            }

            Spacer(Modifier.height(12.dp))
            Text("v3.4.1 · MIT", style = androidx.compose.material3.MaterialTheme.typography.labelMedium, color = Ink3)
        }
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

@Composable
private fun GlassTile(modifier: Modifier, icon: ImageVector, title: String, sub: String, onClick: () -> Unit) {
    Surface(onClick = onClick, modifier = modifier, shape = RoundedCornerShape(18.dp), color = GlassSurface, border = androidx.compose.foundation.BorderStroke(1.dp, GlassBorder)) {
        Column(modifier = Modifier.padding(14.dp), verticalArrangement = Arrangement.spacedBy(4.dp)) {
            Icon(icon, contentDescription = null, tint = Accent, modifier = Modifier.size(20.dp))
            Text(title, style = androidx.compose.material3.MaterialTheme.typography.titleMedium, color = Ink)
            Text(sub, style = androidx.compose.material3.MaterialTheme.typography.bodySmall, color = Ink3)
        }
    }
}
