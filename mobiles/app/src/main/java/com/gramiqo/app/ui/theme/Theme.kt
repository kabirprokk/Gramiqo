package com.gramiqo.app.ui.theme

import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.darkColorScheme
import androidx.compose.runtime.Composable

private val DarkScheme = darkColorScheme(
    primary = Accent,
    onPrimary = Ink,
    background = GlassBg,
    onBackground = Ink,
    surface = GlassCard,
    onSurface = Ink,
    surfaceVariant = GlassSurface,
    onSurfaceVariant = Ink2,
    outline = GlassBorder,
)

@Composable
fun GramiqoTheme(content: @Composable () -> Unit) {
    MaterialTheme(colorScheme = DarkScheme, typography = GramiqoTypography, content = content)
}
