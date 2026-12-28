package dev.conn.watch

import android.content.Context
import android.content.Intent
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition

/** What src/watch.ts calls. The service and the notifications are in WatchService.kt. */
class ConnWatchModule : Module() {
  private val context: Context
    get() = requireNotNull(appContext.reactContext) { "no context" }.applicationContext

  private var tapped: String? = null

  // Android hands the same intent back when the app is opened from the recent
  // apps list, and that is not a tap.
  private fun take(intent: Intent?): String? {
    val to = intent?.getStringExtra(OPEN) ?: return null
    intent.removeExtra(OPEN)
    return if (intent.flags and Intent.FLAG_ACTIVITY_LAUNCHED_FROM_HISTORY != 0) null else to
  }

  override fun definition() = ModuleDefinition {
    Name("ConnWatch")

    Events("tapped")

    // This can come after the app has said it is on the screen.
    OnNewIntent { intent ->
      take(intent)?.let {
        tapped = it
        sendEvent("tapped")
      }
    }

    Function("start") { WatchService.start(context) }
    Function("stop") { WatchService.stop(context) }
    Function("hold") { Hold.start(context, "hold") }
    Function("release") { Hold.release() }
    Function("show") { key: String, title: String, body: String, open: String -> Notices.show(context, key, title, body, open) }
    Function("clear") { key: String -> Notices.clear(context, key) }
    Function("clearAll") { Notices.clearAll(context) }
    Function("takeTapped") {
      val to = tapped ?: take(appContext.currentActivity?.intent)
      tapped = null
      to
    }
  }
}
