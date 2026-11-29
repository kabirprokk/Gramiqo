package com.gramiqo.app

import android.accessibilityservice.AccessibilityService
import android.app.DownloadManager
import android.content.ClipboardManager
import android.content.Context
import android.content.SharedPreferences
import android.graphics.Color
import android.graphics.PixelFormat
import android.graphics.drawable.GradientDrawable
import android.media.MediaMetadata
import android.media.session.MediaSessionManager
import android.media.session.PlaybackState
import android.net.Uri
import android.os.Environment
import android.os.Handler
import android.os.Looper
import android.util.Log
import android.view.Gravity
import android.view.MotionEvent
import android.view.View
import android.view.WindowManager
import android.view.accessibility.AccessibilityEvent
import android.widget.Button
import android.widget.LinearLayout
import android.widget.Toast
import com.gramiqo.app.data.MediaItem
import com.gramiqo.app.data.ResolveClient
import com.gramiqo.app.data.ResolveResult
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext

class GramiqoAccessibilityService : AccessibilityService() {

    private var overlay: View? = null
    private val handler = Handler(Looper.getMainLooper())
    private val scope = CoroutineScope(Dispatchers.Main)
    private var downloading = false
    private lateinit var prefs: SharedPreferences

    private val targetPackages = setOf("com.instagram.android", "com.google.android.youtube")
    private var currentPackage = ""

    override fun onCreate() {
        super.onCreate()
        prefs = getSharedPreferences("gramiqo_overlay", Context.MODE_PRIVATE)
    }

    override fun onServiceConnected() {
        super.onServiceConnected()
        // Persistent overlay: never auto-hide on random accessibility events.
        // This is what caused the blinking/flickering in Instagram/YouTube.
        handler.post { showOverlay() }
    }

    override fun onAccessibilityEvent(event: AccessibilityEvent?) {
        // Remember foreground package for YouTube link detection only.
        // Do NOT add/remove the overlay here — that caused flicker.
        val pkg = event?.packageName?.toString() ?: return
        if (pkg != packageName && pkg.isNotBlank()) currentPackage = pkg
    }

    override fun onInterrupt() {
        hideOverlay()
    }

    override fun onDestroy() {
        hideOverlay()
        super.onDestroy()
    }

    private fun glassBg(): GradientDrawable {
        val d = GradientDrawable()
        d.shape = GradientDrawable.RECTANGLE
        d.cornerRadius = 32f
        d.setColor(0xE6161513.toInt())
        d.setStroke(2, 0x66FFFFFF)
        return d
    }

    private fun btnBg(color: Int): GradientDrawable {
        val d = GradientDrawable()
        d.shape = GradientDrawable.RECTANGLE
        d.cornerRadius = 22f
        d.setColor(color)
        return d
    }

    private fun showOverlay() {
        if (overlay != null) return
        val wm = getSystemService(Context.WINDOW_SERVICE) as WindowManager

        val layout = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            setPadding(12, 6, 12, 6)
            background = glassBg()
        }

        val mp4 = Button(this).apply {
            text = "MP4"
            textSize = 12f
            setTextColor(Color.WHITE)
            background = btnBg(0xFFC83E18.toInt())
            setOnClickListener { triggerDownload("mp4") }
        }
        val mp3 = Button(this).apply {
            text = "MP3"
            textSize = 12f
            setTextColor(Color.WHITE)
            background = btnBg(0xFF2E2B26.toInt())
            setOnClickListener { triggerDownload("mp3") }
        }

        val gap = View(this).apply { layoutParams = LinearLayout.LayoutParams(10, 1) }
        layout.addView(mp4)
        layout.addView(gap)
        layout.addView(mp3)

        val savedX = prefs.getInt("x", 24)
        val savedY = prefs.getInt("y", 220)
        val params = WindowManager.LayoutParams(
            WindowManager.LayoutParams.WRAP_CONTENT,
            WindowManager.LayoutParams.WRAP_CONTENT,
            WindowManager.LayoutParams.TYPE_ACCESSIBILITY_OVERLAY,
            WindowManager.LayoutParams.FLAG_NOT_FOCUSABLE or
                WindowManager.LayoutParams.FLAG_NOT_TOUCH_MODAL or
                WindowManager.LayoutParams.FLAG_LAYOUT_NO_LIMITS,
            PixelFormat.TRANSLUCENT
        ).apply {
            gravity = Gravity.TOP or Gravity.START
            x = savedX
            y = savedY
        }

        var initialX = 0
        var initialY = 0
        var initialTouchX = 0f
        var initialTouchY = 0f
        var moved = false

        layout.setOnTouchListener { v, ev ->
            when (ev.action) {
                MotionEvent.ACTION_DOWN -> {
                    initialX = params.x
                    initialY = params.y
                    initialTouchX = ev.rawX
                    initialTouchY = ev.rawY
                    moved = false
                    false
                }
                MotionEvent.ACTION_MOVE -> {
                    val dx = (ev.rawX - initialTouchX).toInt()
                    val dy = (ev.rawY - initialTouchY).toInt()
                    if (kotlin.math.abs(dx) > 6 || kotlin.math.abs(dy) > 6) moved = true
                    if (moved) {
                        params.x = (initialX + dx).coerceIn(0, resources.displayMetrics.widthPixels - v.width)
                        params.y = (initialY + dy).coerceIn(0, resources.displayMetrics.heightPixels - v.height)
                        try { wm.updateViewLayout(v, params) } catch (_: Exception) {}
                    }
                    moved
                }
                MotionEvent.ACTION_UP -> {
                    if (moved) {
                        prefs.edit().putInt("x", params.x).putInt("y", params.y).apply()
                    }
                    moved
                }
                else -> false
            }
        }

        try {
            wm.addView(layout, params)
            overlay = layout
        } catch (e: Exception) {
            Log.e("Gramiqo", "overlay add failed", e)
        }
    }

    private fun hideOverlay() {
        overlay?.let {
            try {
                (getSystemService(Context.WINDOW_SERVICE) as WindowManager).removeView(it)
            } catch (_: Exception) {}
        }
        overlay = null
    }

    private fun getLink(): String {
        // 1. YouTube: read current video from MediaSession (no clipboard needed)
        if (currentPackage == "com.google.android.youtube") {
            try {
                val msm = getSystemService(Context.MEDIA_SESSION_SERVICE) as MediaSessionManager
                val sessions = msm.getActiveSessions(null)
                for (ctrl in sessions) {
                    val pkg = ctrl.packageName ?: ""
                    if (!pkg.contains("youtube")) continue
                    val id = (ctrl.metadata?.getString(MediaMetadata.METADATA_KEY_MEDIA_ID)
                        ?: ctrl.metadata?.getString(MediaMetadata.METADATA_KEY_TITLE)
                        ?: "").let { extractYTId(it) }
                    if (!id.isNullOrBlank()) return "https://www.youtube.com/watch?v=$id"
                }
            } catch (_: Exception) {}
        }

        // 2. Clipboard fallback (IG share link, or copied YT link)
        val text = try {
            (getSystemService(Context.CLIPBOARD_SERVICE) as ClipboardManager)
                .primaryClip?.getItemAt(0)?.text?.toString()?.trim() ?: ""
        } catch (_: Exception) { "" }

        val url = Regex("https?://[^\\s]+").find(text)?.value?.trim().orEmpty()
        if (url.isNotBlank()) return url

        // 3. Last resolved link from app
        return prefs.getString("last_link", "") ?: ""
    }

    private fun extractYTId(s: String): String? {
        val patterns = listOf(
            Regex("([A-Za-z0-9_-]{11})"),
            Regex("v=([A-Za-z0-9_-]{11})"),
            Regex("youtu\\.be/([A-Za-z0-9_-]{11})")
        )
        for (p in patterns) {
            val m = p.find(s)
            if (m != null) return m.groupValues[1]
        }
        return null
    }

    private fun triggerDownload(mode: String) {
        if (downloading) {
            toast("Already downloading…")
            return
        }
        val link = getLink()
        if (!link.startsWith("http")) {
            toast("Share or copy the video link first, then tap")
            return
        }
        prefs.edit().putString("last_link", link).apply()
        downloading = true
        toast("Resolving…")
        scope.launch {
            try {
                val res = withContext(Dispatchers.IO) { ResolveClient.resolve(link) }
                if (!res.ok || res.medias.isEmpty()) {
                    toast(res.error ?: "Could not resolve — try sharing the link again")
                    return@launch
                }
                val pick = pickMedia(res, mode)
                if (pick == null) {
                    toast(if (mode == "mp3") "MP3 not available for this post" else "No video found")
                    return@launch
                }
                val ext = if (mode == "mp3") "m4a" else "mp4"
                val mime = if (mode == "mp3") "audio/mpeg" else "video/mp4"
                val dm = getSystemService(Context.DOWNLOAD_SERVICE) as DownloadManager
                val req = DownloadManager.Request(Uri.parse(pick.url))
                    .setTitle(res.title.take(80))
                    .setMimeType(mime)
                    .setNotificationVisibility(DownloadManager.Request.VISIBILITY_VISIBLE_NOTIFY_COMPLETED)
                    .setDestinationInExternalPublicDir(
                        Environment.DIRECTORY_DOWNLOADS,
                        "Gramiqo_${System.currentTimeMillis()}.$ext"
                    )
                dm.enqueue(req)
                toast("Downloading ${pick.quality.ifBlank { mode.uppercase() }}")
            } catch (e: Exception) {
                toast("Error: ${e.message}")
            } finally {
                downloading = false
            }
        }
    }

    private fun pickMedia(res: ResolveResult, mode: String): MediaItem? {
        return if (mode == "mp3") {
            res.medias.firstOrNull { it.kind == "audio" }
                ?: res.medias.firstOrNull { it.kind == "video" && !it.videoOnly }
        } else {
            res.medias.firstOrNull { it.kind == "video" && !it.videoOnly }
                ?: res.medias.firstOrNull { it.kind == "video" }
        }
    }

    private fun toast(msg: String) {
        handler.post { Toast.makeText(this, msg, Toast.LENGTH_SHORT).show() }
    }
}
