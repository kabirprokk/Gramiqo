package com.gramiqo.app

import android.accessibilityservice.AccessibilityService
import android.content.ClipboardManager
import android.content.Context
import android.graphics.PixelFormat
import android.os.Handler
import android.os.Looper
import android.view.Gravity
import android.view.View
import android.view.WindowManager
import android.view.accessibility.AccessibilityEvent
import android.widget.Button
import android.widget.LinearLayout
import android.widget.Toast
import com.gramiqo.app.data.ResolveClient
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import android.app.DownloadManager
import android.net.Uri
import android.os.Environment

class GramiqoAccessibilityService : AccessibilityService() {
    private var overlay: View? = null
    private val handler = Handler(Looper.getMainLooper())
    private val scope = CoroutineScope(Dispatchers.Main)
    private var inTarget = false

    private val targetPackages = setOf("com.instagram.android", "com.google.android.youtube")

    override fun onAccessibilityEvent(event: AccessibilityEvent?) {
        val pkg = event?.packageName?.toString() ?: return
        val nowTarget = pkg in targetPackages
        if (nowTarget == inTarget) return
        inTarget = nowTarget
        handler.post {
            if (nowTarget) showOverlay() else hideOverlay()
        }
    }

    override fun onInterrupt() { hideOverlay() }

    override fun onDestroy() { hideOverlay(); super.onDestroy() }

    private fun showOverlay() {
        if (overlay != null) return
        val wm = getSystemService(Context.WINDOW_SERVICE) as WindowManager
        val layout = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            setPadding(20, 12, 20, 12)
            setBackgroundColor(0xDD161513.toInt())
        }
        val mp4 = Button(this).apply {
            text = "MP4"
            setOnClickListener { triggerDownload("mp4") }
        }
        val mp3 = Button(this).apply {
            text = "MP3"
            setOnClickListener { triggerDownload("mp3") }
        }
        layout.addView(mp4)
        layout.addView(mp3)
        val params = WindowManager.LayoutParams(
            WindowManager.LayoutParams.WRAP_CONTENT,
            WindowManager.LayoutParams.WRAP_CONTENT,
            WindowManager.LayoutParams.TYPE_APPLICATION_OVERLAY,
            WindowManager.LayoutParams.FLAG_NOT_FOCUSABLE or WindowManager.LayoutParams.FLAG_NOT_TOUCH_MODAL,
            PixelFormat.TRANSLUCENT
        ).apply { gravity = Gravity.BOTTOM or Gravity.END; x = 40; y = 200 }
        try { wm.addView(layout, params); overlay = layout } catch (_: Exception) {}
    }

    private fun hideOverlay() {
        overlay?.let { try { (getSystemService(Context.WINDOW_SERVICE) as WindowManager).removeView(it) } catch (_: Exception) {} }
        overlay = null
    }

    private fun triggerDownload(mode: String) {
        val clip = getSystemService(Context.CLIPBOARD_SERVICE) as ClipboardManager
        val text = clip.primaryClip?.getItemAt(0)?.text?.toString()?.trim() ?: ""
        if (!text.startsWith("http")) {
            Toast.makeText(this, "Copy the post/video link first, then tap", Toast.LENGTH_SHORT).show()
            return
        }
        Toast.makeText(this, "Resolving…", Toast.LENGTH_SHORT).show()
        scope.launch {
            val res = withContext(Dispatchers.IO) { ResolveClient.resolve(text) }
            if (!res.ok || res.medias.isEmpty()) {
                Toast.makeText(this@GramiqoAccessibilityService, res.error ?: "Not found", Toast.LENGTH_SHORT).show()
                return@launch
            }
            val pick = res.medias.firstOrNull { !it.videoOnly } ?: res.medias.first()
            val dm = getSystemService(Context.DOWNLOAD_SERVICE) as DownloadManager
            val req = DownloadManager.Request(Uri.parse(pick.url))
                .setTitle(res.title)
                .setNotificationVisibility(DownloadManager.Request.VISIBILITY_VISIBLE_NOTIFY_COMPLETED)
                .setDestinationInExternalPublicDir(Environment.DIRECTORY_DOWNLOADS, "gramiqo-${System.currentTimeMillis()}.mp4")
            dm.enqueue(req)
            Toast.makeText(this@GramiqoAccessibilityService, "Downloading: " + pick.quality.ifBlank { "best" }, Toast.LENGTH_SHORT).show()
        }
    }
}