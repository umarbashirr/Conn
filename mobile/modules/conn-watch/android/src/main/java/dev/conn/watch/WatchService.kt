package dev.conn.watch

import android.app.AlarmManager
import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.pm.ServiceInfo
import android.net.ConnectivityManager
import android.net.Network
import android.os.Build
import android.os.Handler
import android.os.IBinder
import android.os.Looper
import android.os.PowerManager
import android.os.SystemClock
import android.util.Log
import com.facebook.react.ReactApplication
import com.facebook.react.ReactInstanceEventListener
import com.facebook.react.bridge.Arguments
import com.facebook.react.bridge.ReactContext
import com.facebook.react.jstasks.HeadlessJsTaskConfig
import com.facebook.react.jstasks.HeadlessJsTaskContext

internal const val OPEN = "conn.open"
private const val TAG = "ConnWatch"
private const val TICK = "dev.conn.watch.TICK"
private const val TICK_MS = 15 * 60 * 1000L
private const val HOLD_MS = 90_000

/**
 * Keeps the app running with its screen off, so the link to the computer stays up. The link itself
 * is JavaScript (src/conn-live.ts), which hears the network but whose timers stop with the screen;
 * [Hold] runs them for a while. A tick asks it to look at the link: when the network changes, and
 * every quarter of an hour.
 */
class WatchService : Service() {
  private val network = object : ConnectivityManager.NetworkCallback() {
    override fun onAvailable(network: Network) = Hold.start(applicationContext, "tick")
  }

  override fun onBind(intent: Intent?): IBinder? = null

  override fun onCreate() {
    super.onCreate()
    getSystemService(ConnectivityManager::class.java).registerDefaultNetworkCallback(network)
  }

  override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
    val note = Notices.running(this)
    try {
      if (Build.VERSION.SDK_INT >= 34) startForeground(Notices.RUNNING, note, ServiceInfo.FOREGROUND_SERVICE_TYPE_REMOTE_MESSAGING)
      else startForeground(Notices.RUNNING, note)
    } catch (e: RuntimeException) {
      // Android did not allow it just now. The app starts it again on its next opening.
      Log.w(TAG, "could not start", e)
      stopSelf()
      return START_NOT_STICKY
    }
    schedule(this)
    return START_STICKY
  }

  override fun onDestroy() {
    getSystemService(ConnectivityManager::class.java).unregisterNetworkCallback(network)
    getSystemService(AlarmManager::class.java).cancel(alarm(this))
    super.onDestroy()
  }

  companion object {
    private fun kept(context: Context) = context.getSharedPreferences("conn.watch", Context.MODE_PRIVATE)

    fun isOn(context: Context) = kept(context).getBoolean("on", false)

    fun start(context: Context) {
      kept(context).edit().putBoolean("on", true).apply()
      begin(context)
    }

    fun begin(context: Context) {
      try {
        context.startForegroundService(Intent(context, WatchService::class.java))
      } catch (e: RuntimeException) {
        Log.w(TAG, "could not start", e)
      }
    }

    fun stop(context: Context) {
      kept(context).edit().putBoolean("on", false).apply()
      context.stopService(Intent(context, WatchService::class.java))
    }

    private fun alarm(context: Context): PendingIntent =
      PendingIntent.getBroadcast(context, 0, Intent(context, WatchReceiver::class.java).setAction(TICK), PendingIntent.FLAG_IMMUTABLE)

    fun schedule(context: Context) {
      context.getSystemService(AlarmManager::class.java)
        .setAndAllowWhileIdle(AlarmManager.ELAPSED_REALTIME_WAKEUP, SystemClock.elapsedRealtime() + TICK_MS, alarm(context))
    }
  }
}

/** The quarter-hour tick, and starting again after the phone restarts or the app is updated. */
class WatchReceiver : BroadcastReceiver() {
  override fun onReceive(context: Context, intent: Intent) {
    val app = context.applicationContext
    if (!WatchService.isOn(app)) return
    if (intent.action == TICK) {
      WatchService.schedule(app)
      Hold.start(app, "tick")
    } else WatchService.begin(app)
  }
}

/**
 * JavaScript with its timers running and the phone awake, for as long as the task `ConnWatch` in
 * src/watch.ts takes. Starts the app's JavaScript when there is none yet. Both end by themselves
 * after [HOLD_MS], whatever the task does.
 */
internal object Hold {
  private val main = Handler(Looper.getMainLooper())
  private var lock: PowerManager.WakeLock? = null

  fun start(context: Context, why: String) {
    main.post {
      val host = (context.applicationContext as? ReactApplication)?.reactHost ?: return@post
      if (lock == null) {
        lock = context.getSystemService(PowerManager::class.java)
          .newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "conn:watch").apply { setReferenceCounted(false) }
      }
      lock?.acquire(HOLD_MS.toLong())
      val ready = host.currentReactContext
      if (ready != null) {
        run(ready, why)
        return@post
      }
      host.addReactInstanceEventListener(object : ReactInstanceEventListener {
        override fun onReactContextInitialized(context: ReactContext) {
          host.removeReactInstanceEventListener(this)
          main.post { run(context, why) }
        }
      })
      host.start()
    }
  }

  fun release() {
    main.post { lock?.let { if (it.isHeld) it.release() } }
  }

  private fun run(context: ReactContext, why: String) {
    val data = Arguments.createMap().apply { putString("why", why) }
    HeadlessJsTaskContext.getInstance(context).startTask(HeadlessJsTaskConfig("ConnWatch", data, HOLD_MS.toLong(), true))
  }
}

internal object Notices {
  const val RUNNING = 1
  private const val TOLD = 2
  private const val QUIET = "conn.link"
  private const val LOUD = "conn.told"

  private fun manager(context: Context): NotificationManager {
    val manager = context.getSystemService(NotificationManager::class.java)
    manager.createNotificationChannel(
      NotificationChannel(QUIET, "Link to your computer", NotificationManager.IMPORTANCE_MIN).apply { setShowBadge(false) },
    )
    manager.createNotificationChannel(NotificationChannel(LOUD, "Needs you, finished, limit reset", NotificationManager.IMPORTANCE_HIGH))
    return manager
  }

  private fun openApp(context: Context, key: String, open: String?): PendingIntent? {
    val intent = context.packageManager.getLaunchIntentForPackage(context.packageName) ?: return null
    if (open != null) intent.putExtra(OPEN, open)
    return PendingIntent.getActivity(context, key.hashCode(), intent, PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT)
  }

  fun running(context: Context): Notification {
    manager(context)
    return Notification.Builder(context, QUIET)
      .setSmallIcon(R.drawable.conn_watch)
      .setContentTitle("Listening for your computer")
      .setContentText("Conn tells you when it needs you")
      .setContentIntent(openApp(context, "", null))
      .setOngoing(true)
      .setShowWhen(false)
      .build()
  }

  fun show(context: Context, key: String, title: String, body: String, open: String) {
    val note = Notification.Builder(context, LOUD)
      .setSmallIcon(R.drawable.conn_watch)
      .setContentTitle(title)
      .setContentText(body)
      .setStyle(Notification.BigTextStyle().bigText(body))
      .setContentIntent(openApp(context, key, open))
      .setAutoCancel(true)
      // What an agent wrote stays off a locked screen, if the person hides such things there.
      .setVisibility(Notification.VISIBILITY_PRIVATE)
      .build()
    manager(context).notify(key, TOLD, note)
  }

  fun clear(context: Context, key: String) = manager(context).cancel(key, TOLD)

  fun clearAll(context: Context) {
    val manager = manager(context)
    for (note in manager.activeNotifications) if (note.id == TOLD) manager.cancel(note.tag, TOLD)
  }
}
