package com.gramiqo.app.data

import okhttp3.OkHttpClient
import okhttp3.Request
import org.json.JSONObject
import java.util.concurrent.TimeUnit

data class MediaItem(val url: String, val kind: String, val quality: String, val width: Int, val videoOnly: Boolean)

data class ResolveResult(
    val ok: Boolean,
    val type: String,
    val title: String,
    val medias: List<MediaItem>,
    val error: String? = null
)

object ResolveClient {
    private val http = OkHttpClient.Builder()
        .connectTimeout(20, TimeUnit.SECONDS)
        .readTimeout(60, TimeUnit.SECONDS)
        .build()

    fun resolve(link: String): ResolveResult {
        return try {
            val url = "https://gramiqo.vercel.app/api/resolve?url=" + java.net.URLEncoder.encode(link, "UTF-8")
            val req = Request.Builder().url(url).header("Accept", "application/json").build()
            http.newCall(req).execute().use { resp ->
                if (!resp.isSuccessful) return ResolveResult(false, "", "", emptyList(), "HTTP ${resp.code}")
                val body = resp.body?.string() ?: return ResolveResult(false, "", "", emptyList(), "empty")
                val j = JSONObject(body)
                if (!j.optBoolean("ok", false)) return ResolveResult(false, "", "", emptyList(), j.optString("error"))
                val medias = mutableListOf<MediaItem>()
                val arr = j.optJSONArray("medias")
                if (arr != null) for (i in 0 until arr.length()) {
                    val m = arr.getJSONObject(i)
                    medias.add(MediaItem(
                        url = m.optString("url"),
                        kind = m.optString("kind", "video"),
                        quality = m.optString("quality", ""),
                        width = m.optInt("width", 0),
                        videoOnly = m.optBoolean("videoOnly", false)
                    ))
                }
                ResolveResult(true, j.optString("type", "video"), j.optString("title", "Gramiqo"), medias)
            }
        } catch (e: Exception) {
            ResolveResult(false, "", "", emptyList(), e.message)
        }
    }
}
