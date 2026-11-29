package com.gramiqo.app

import android.os.Bundle
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.material3.Surface
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.navigation.NavType
import androidx.navigation.compose.NavHost
import androidx.navigation.compose.composable
import androidx.navigation.compose.rememberNavController
import androidx.navigation.navArgument
import com.gramiqo.app.ui.screens.BrowserScreen
import com.gramiqo.app.ui.screens.DownloadsScreen
import com.gramiqo.app.ui.screens.HomeScreen
import com.gramiqo.app.ui.screens.SaverScreen
import com.gramiqo.app.ui.screens.SettingsScreen
import com.gramiqo.app.ui.theme.GramiqoTheme

class MainActivity : ComponentActivity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        setContent {
            GramiqoTheme {
                Surface(modifier = Modifier.fillMaxSize()) {
                    GramiqoNavHost()
                }
            }
        }
    }
}

@Composable
fun GramiqoNavHost() {
    val nav = rememberNavController()
    NavHost(navController = nav, startDestination = "home") {
        composable("home") { HomeScreen(nav) }
        composable("browser") { BrowserScreen(nav) }
        composable("saver") { SaverScreen(nav) }
        composable("downloads") { DownloadsScreen(nav) }
        composable("settings") { SettingsScreen(nav) }
        composable(
            "browser?url={url}",
            arguments = listOf(navArgument("url") { type = NavType.StringType; defaultValue = "" })
        ) { back ->
            BrowserScreen(nav, back.arguments?.getString("url"))
        }
    }
}
