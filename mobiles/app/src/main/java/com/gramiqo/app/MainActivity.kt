package com.gramiqo.app

import android.content.Intent
import android.os.Bundle
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.material3.Surface
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import com.gramiqo.app.ui.screens.SaverScreen
import com.gramiqo.app.ui.theme.GramiqoTheme

class MainActivity : ComponentActivity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        val shared = extractShared(intent)
        setContent {
            GramiqoTheme {
                Surface(modifier = Modifier.fillMaxSize()) {
                    SaverScreen(initialUrl = shared)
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
