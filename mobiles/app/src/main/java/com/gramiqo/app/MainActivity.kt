package com.gramiqo.app

import android.content.Intent
import android.net.Uri
import android.os.Bundle
import android.provider.Settings
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.material3.Button
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.dp
import com.gramiqo.app.ui.screens.SaverScreen
import com.gramiqo.app.ui.theme.GramiqoTheme

class MainActivity : ComponentActivity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        val shared = extractShared(intent)
        setContent {
            GramiqoTheme {
                Surface(modifier = Modifier.fillMaxSize()) {
                    Column {
                        SaverScreen(initialUrl = shared)
                        Spacer(Modifier.height(8.dp))
                        Button(
                            onClick = { startActivity(Intent(Settings.ACTION_ACCESSIBILITY_SETTINGS)) },
                            modifier = Modifier.padding(16.dp)
                        ) { Text("Enable Gramiqo accessibility service") }
                        Button(
                            onClick = {
                                if (!Settings.canDrawOverlays(this@MainActivity)) {
                                    startActivity(Intent(Settings.ACTION_MANAGE_OVERLAY_PERMISSION, Uri.parse("package:$packageName")))
                                }
                            },
                            modifier = Modifier.padding(16.dp)
                        ) { Text("Grant overlay permission") }
                    }
                }
            }
        }
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        setIntent(intent)
    }

    private fun extractShared(i: Intent?): String {
        if (i?.action == Intent.ACTION_SEND && i.type == "text/plain") {
            return i.getStringExtra(Intent.EXTRA_TEXT) ?: ""
        }
        return ""
    }
}
