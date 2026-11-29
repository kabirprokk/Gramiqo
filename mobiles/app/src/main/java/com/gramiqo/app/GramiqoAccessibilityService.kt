package com.gramiqo.app

import android.accessibilityservice.AccessibilityService
import android.app.DownloadManager
import android.content.BroadcastReceiver
import android.content.ClipData
import android.content.ClipboardManager
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.content.SharedPreferences
import android.graphics.Color
import android.graphics.PixelFormat
import android.graphics.drawable.GradientDrawable
import android.media.MediaMetadata
import android.media.session.MediaSessionManager
import android.net.Uri
import android.os.Build
import android.os.Environment
import android.os.Handler
import android.os.Looper
import android.util.Log
import android.view.Gravity
import android.view.MotionEvent
import android.view.View
import android.view.WindowManager
import android.view.accessibility.AccessibilityEvent
import android.view.accessibility.AccessibilityNodeInfo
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
    private var downloadReceiver: BroadcastReceiver? = null

    override fun onCreate() {
        super.onCreate()
        prefs = getSharedPreferences("gramiqo_overlay", Context.MODE_PRIVATE)
        downloadReceiver = object : BroadcastReceiver() {
            override fun onReceive(context: Context?, intent: Intent?) {
                val url = intent?.getStringExtra("url") ?: return
                val mode = intent.getStringExtra("mode") ?: "mp4"
                Log.d("Gramiqo", "broadcast received: ${url.take(80)} mode=$mode")
                if (url.startsWith("http")) resolveAndDownload(url, mode)
            }
        }
        try {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
                registerReceiver(downloadReceiver, IntentFilter("com.gramiqo.DOWNLOAD"), Context.RECEIVER_NOT_EXPORTED)
            } else {
                registerReceiver(downloadReceiver, IntentFilter("com.gramiqo.DOWNLOAD"))
            }
        } catch (e: Exception) {
            Log.e("Gramiqo", "receiver register failed", e)
        }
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
        // Keep the overlay visible; hiding here also caused flicker.
    }

    override fun onDestroy() {
        downloadReceiver?.let { try { unregisterReceiver(it) } catch (_: Exception) {} }
        downloadReceiver = null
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
        // YouTube: current video from MediaSession. No clipboard needed.
        if (currentPackage == "com.google.android.youtube" ||
            currentPackage == "com.google.android.youtube.mp"
        ) {
            try {
                val msm = getSystemService(Context.MEDIA_SESSION_SERVICE) as MediaSessionManager
                for (ctrl in msm.getActiveSessions(null)) {
                    val pkg = ctrl.packageName ?: ""
                    if (!pkg.contains("youtube")) continue
                    val meta = ctrl.metadata ?: continue
                    val raw = meta.getString(MediaMetadata.METADATA_KEY_MEDIA_ID)
                        ?: meta.getString(MediaMetadata.METADATA_KEY_TITLE)
                        ?: ""
                    val id = extractYTId(raw)
                    if (!id.isNullOrBlank()) return "https://www.youtube.com/watch?v=$id"
                }
            } catch (e: Exception) {
                Log.d("Gramiqo", "media session read failed: ${e.message}")
            }
        }
        // Never read clipboard from background: Samsung blocks it and it can return stale links.
        return ""
    }

    private fun extractYTId(s: String): String? {
        val v = s.trim()
        if (v.matches(Regex("[A-Za-z0-9_-]{11}"))) return v
        Regex("[?&]v=([A-Za-z0-9_-]{11})").find(v)?.let { return it.groupValues[1] }
        Regex("youtu\\.be/([A-Za-z0-9_-]{11})").find(v)?.let { return it.groupValues[1] }
        Regex("/(?:embed|shorts)/([A-Za-z0-9_-]{11})").find(v)?.let { return it.groupValues[1] }
        return null
    }

    private fun findNode(root: AccessibilityNodeInfo?, predicate: (AccessibilityNodeInfo) -> Boolean): AccessibilityNodeInfo? {
        if (root == null) return null
        if (predicate(root)) return root
        for (i in 0 until root.childCount) {
            val found = findNode(root.getChild(i), predicate)
            if (found != null) return found
        }
        return null
    }

    private fun isCopyLink(n: AccessibilityNodeInfo): Boolean {
        val t = n.text?.toString().orEmpty()
        val d = n.contentDescription?.toString().orEmpty()
        return t.contains("Copy link", true) || d.contains("Copy link", true) ||
            t.contains("Copy URL", true) || d.contains("Copy URL", true) ||
            t.equals("Copy to clipboard", true) || d.equals("Copy to clipboard", true)
    }

    private fun clickNode(n: AccessibilityNodeInfo): Boolean {
        var target: AccessibilityNodeInfo? = n
        while (target != null && !target.isClickable) target = target.parent
        return target?.performAction(AccessibilityNodeInfo.ACTION_CLICK) == true
    }

    private fun clearClipboard() {
        try {
            (getSystemService(Context.CLIPBOARD_SERVICE) as ClipboardManager)
                .setPrimaryClip(ClipData.newPlainText("Gramiqo", ""))
        } catch (_: Exception) {}
    }

    /** Auto-taps More/Share -> Copy link, then focuses Gramiqo so it can legally read the clipboard. */
    private fun autoShare(mode: String) {
        val root = rootInActiveWindow
        if (root == null) { toast("Open a video, then tap again"); downloading = false; return }

        val pkg = root.packageName?.toString().orEmpty()
        val trigger = findNode(root) { n ->
            val d = n.contentDescription?.toString().orEmpty()
            val rid = n.viewIdResourceName.orEmpty()
            if (pkg == "com.instagram.android") {
                rid.contains("more_button", true) || rid.contains("direct_share_button", true) ||
                    d.equals("More", true) || d.equals("Share", true) || d.equals("Options", true)
            } else {
                d.contains("Share", true) || rid.contains("share", true)
            }
        }

        if (trigger == null) {
            toast("Open a video, then tap again")
            downloading = false
            return
        }
        clickNode(trigger)

        handler.postDelayed({
            val menu = rootInActiveWindow
            val copy = findNode(menu) { isCopyLink(it) }
            if (copy != null) {
                clearClipboard()
                clickNode(copy)
                launchClipboardReader()
            } else {
                val share = findNode(menu) { n ->
                    val t = n.text?.toString().orEmpty()
                    val d = n.contentDescription?.toString().orEmpty()
                    (t.equals("Share", true) || d.equals("Share", true)) && n.isClickable
                }
                if (share != null) {
                    clickNode(share)
                    handler.postDelayed({ findCopyUrlAndLaunch() }, 700)
                } else {
                    findCopyUrlAndLaunch()
                }
            }
        }, 700)
    }

    private fun findCopyUrlAndLaunch() {
        val root = rootInActiveWindow
        val copy = findNode(root) { isCopyLink(it) }
        if (copy != null) {
            clearClipboard()
            clickNode(copy)
        }
        launchClipboardReader()
    }

    private fun launchClipboardReader() {
        handler.postDelayed({
            val intent = Intent(this, MainActivity::class.java)
            intent.putExtra("read_clipboard", true)
            intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TOP)
            try {
                startActivity(intent)
            } catch (e: Exception) {
                Log.e("Gramiqo", "could not open Gramiqo to read link", e)
                downloading = false
            }
        }, 450)
    }

    private fun triggerDownload(mode: String) {
        Log.d("Gramiqo", "button tapped: $mode")
        if (downloading) {
            toast("Already downloading…")
            return
        }
        downloading = true
        toast("Getting video…")

        val known = getLink()
        Log.d("Gramiqo", "known link: ${known.take(80)}")
        if (known.startsWith("http")) {
            resolveAndDownload(known, mode)
        } else {
            prefs.edit().putString("pending_mode", mode).apply()
            autoShare(mode)
        }
    }

    private fun resolveAndDownload(link: String, mode: String) {
        prefs.edit().putString("last_link", link).apply()
        scope.launch {
            try {
                val res = withContext(Dispatchers.IO) { ResolveClient.resolve(link) }
                if (!res.ok || res.medias.isEmpty()) {
                    toast(res.error ?: "Could not resolve video")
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
                toast(if (mode == "mp3") "Saving audio to Gallery" else "Saving video to Gallery")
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
