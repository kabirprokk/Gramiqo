package com.gramiqo.app.ui.screens

import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.padding
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.ArrowBack
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.dp
import androidx.navigation.NavController
import com.gramiqo.app.ui.theme.Ink
import com.gramiqo.app.ui.theme.Ink2

@Composable
fun DownloadsScreen(nav: NavController) {
    Column(modifier = Modifier.fillMaxSize().padding(20.dp)) {
        IconButton(onClick = { nav.popBackStack() }) { Icon(Icons.Filled.ArrowBack, contentDescription = "Back", tint = Ink) }
        Text("Downloads", style = androidx.compose.material3.MaterialTheme.typography.headlineMedium, color = Ink)
        Text("Saved files appear in your Downloads folder.", color = Ink2, style = androidx.compose.material3.MaterialTheme.typography.bodySmall)
    }
}

@Composable
fun SettingsScreen(nav: NavController) {
    Column(modifier = Modifier.fillMaxSize().padding(20.dp)) {
        IconButton(onClick = { nav.popBackStack() }) { Icon(Icons.Filled.ArrowBack, contentDescription = "Back", tint = Ink) }
        Text("Settings", style = androidx.compose.material3.MaterialTheme.typography.headlineMedium, color = Ink)
        Text("Ad blocker, download quality, and helper status.", color = Ink2, style = androidx.compose.material3.MaterialTheme.typography.bodySmall)
    }
}
