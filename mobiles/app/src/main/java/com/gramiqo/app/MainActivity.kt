package com.gramiqo.app

import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.os.Bundle
import android.provider.Settings
import android.text.TextUtils
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.gramiqo.app.ui.theme.GramiqoTheme

class MainActivity : ComponentActivity() {

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        processIntent(intent)

        setContent {
            GramiqoTheme {
                Surface(modifier = Modifier.fillMaxSize(), color = Color(0xFF0F0E0D)) {
                    MainScreen(
                        enabled = isAccessibilityEnabled(),
                        onEnable = { openAccessibilitySettings() }
                    )
                }
            }
        }
    }

    override fun onResume() {
        super.onResume()
        // Recompose happens via setContent state; settings return handled by restart below
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        processIntent(intent)
    }

    private fun processIntent(i: Intent?) {
        val fromClipboard = i?.getBooleanExtra("read_clipboard", false) == true
        val link = if (fromClipboard) {
            val url = readClipboardUrl()
            android.util.Log.d("Gramiqo", "clipboard read in foreground: ${url.take(80)}")
            url
        } else {
            extractShared(i)
        }
        if (link.isNotBlank()) handleShared(link, fromClipboard)
    }

    private fun handleShared(link: String, fromClipboard: Boolean = false) {
        android.util.Log.d("Gramiqo", "shared link received: ${link.take(100)}")
        val prefs = getSharedPreferences("gramiqo_overlay", Context.MODE_PRIVATE)
        val mode = prefs.getString("pending_mode", "mp4") ?: "mp4"
        prefs.edit().putString("last_link", link).apply()
        val broadcast = Intent("com.gramiqo.DOWNLOAD").setPackage(packageName)
        broadcast.putExtra("url", link)
        broadcast.putExtra("mode", mode)
        sendBroadcast(broadcast)
        if (fromClipboard) moveTaskToBack(true) else finish()
    }

    private fun isAccessibilityEnabled(): Boolean {
        val expected = ComponentName(this, GramiqoAccessibilityService::class.java).flattenToString()
        val setting = try {
            Settings.Secure.getString(contentResolver, Settings.Secure.ENABLED_ACCESSIBILITY_SERVICES)
        } catch (_: Exception) { null } ?: return false
        return setting.split(':').any { TextUtils.equals(it, expected) }
    }

    private fun openAccessibilitySettings() {
        try {
            val intent = Intent(Settings.ACTION_ACCESSIBILITY_SETTINGS)
            intent.flags = Intent.FLAG_ACTIVITY_NEW_TASK
            startActivity(intent)
        } catch (_: Exception) {}
    }

    private fun readClipboardUrl(): String {
        return try {
            val text = (getSystemService(Context.CLIPBOARD_SERVICE) as android.content.ClipboardManager)
                .primaryClip?.getItemAt(0)?.text?.toString().orEmpty()
            Regex("https?://[^\\s]+").find(text)?.value?.trim().orEmpty()
        } catch (_: Exception) { "" }
    }

    private fun extractShared(i: Intent?): String {
        if (i?.action == Intent.ACTION_SEND && i.type == "text/plain") {
            return i.getStringExtra(Intent.EXTRA_TEXT)?.trim().orEmpty()
        }
        return ""
    }
}

@Composable
private fun MainScreen(enabled: Boolean, onEnable: () -> Unit) {
    Box(
        modifier = Modifier
            .fillMaxSize()
            .background(
                Brush.verticalGradient(
                    listOf(Color(0xFF161311), Color(0xFF0B0A09))
                )
            )
    ) {
        Column(
            modifier = Modifier
                .fillMaxSize()
                .padding(24.dp),
            horizontalAlignment = Alignment.CenterHorizontally,
            verticalArrangement = Arrangement.Center
        ) {
            Text(
                text = "Gramiqo",
                color = Color(0xFFC83E18),
                fontSize = 42.sp,
                fontWeight = FontWeight.Bold
            )
            Spacer(Modifier.height(6.dp))
            Text(
                text = "Download from Instagram & YouTube",
                color = Color(0xFFD8D3CE),
                fontSize = 15.sp,
                textAlign = TextAlign.Center
            )

            Spacer(Modifier.height(36.dp))

            Box(
                modifier = Modifier
                    .fillMaxWidth()
                    .background(Color(0x14FFFFFF), RoundedCornerShape(20.dp))
                    .padding(20.dp)
            ) {
                Column(horizontalAlignment = Alignment.CenterHorizontally) {
                    Text(
                        text = if (enabled) "Active" else "One-time setup",
                        color = if (enabled) Color(0xFF6FD08C) else Color(0xFFFFFFFF),
                        fontSize = 18.sp,
                        fontWeight = FontWeight.SemiBold
                    )
                    Spacer(Modifier.height(8.dp))
                    Text(
                        text = if (enabled)
                            "Open Instagram or YouTube. Tap MP4 or MP3 — Gramiqo grabs the link and saves it automatically."
                        else
                            "Enable Gramiqo so the MP4 / MP3 buttons can appear on Instagram and YouTube.",
                        color = Color(0xFFAAA49E),
                        fontSize = 13.sp,
                        textAlign = TextAlign.Center,
                        lineHeight = 19.sp
                    )
                    if (!enabled) {
                        Spacer(Modifier.height(18.dp))
                        Button(
                            onClick = onEnable,
                            colors = ButtonDefaults.buttonColors(
                                containerColor = Color(0xFFC83E18),
                                contentColor = Color.White
                            ),
                            shape = RoundedCornerShape(14.dp),
                            modifier = Modifier.fillMaxWidth()
                        ) {
                            Text("Enable Gramiqo", fontWeight = FontWeight.SemiBold)
                        }
                    }
                }
            }

            Spacer(Modifier.height(20.dp))
            Text(
                text = "Drag the buttons anywhere. MP4 saves video, MP3 saves audio.",
                color = Color(0xFF77726C),
                fontSize = 12.sp,
                textAlign = TextAlign.Center
            )
        }
    }
}
