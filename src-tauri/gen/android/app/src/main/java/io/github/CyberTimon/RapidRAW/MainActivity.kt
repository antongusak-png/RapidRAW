package io.github.CyberTimon.RapidRAW

import android.content.ComponentCallbacks2
import android.content.res.Configuration
import android.graphics.Color
import android.os.Build
import android.os.Bundle
import android.view.MotionEvent
import android.view.View
import android.view.WindowManager
import android.webkit.JavascriptInterface
import android.webkit.WebView
import androidx.activity.OnBackPressedCallback
import androidx.activity.SystemBarStyle
import androidx.activity.enableEdgeToEdge
import androidx.core.view.ViewCompat
import androidx.core.view.WindowCompat
import androidx.core.view.WindowInsetsCompat
import androidx.core.view.WindowInsetsControllerCompat
import java.util.Locale

class MainActivity : TauriActivity() {
  private var webView: WebView? = null
  private var insetTopCssPx: Float = 0f
  private var insetRightCssPx: Float = 0f
  private var insetBottomCssPx: Float = 0f
  private var insetLeftCssPx: Float = 0f
  private var lastPushedInsetsKey: String = ""
  private val barrelEraserPointerIds = HashSet<Int>()
  private var lastStylusBarrelPressed: Boolean = false
  @Volatile private var stylusDrawingActive: Boolean = false

  override fun onCreate(savedInstanceState: Bundle?) {
    enableEdgeToEdge(
      statusBarStyle = SystemBarStyle.auto(Color.TRANSPARENT, Color.TRANSPARENT),
      navigationBarStyle = SystemBarStyle.auto(Color.TRANSPARENT, Color.TRANSPARENT),
    )
    super.onCreate(savedInstanceState)

    WindowCompat.setDecorFitsSystemWindows(window, false)

    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
      window.attributes = window.attributes.apply {
        layoutInDisplayCutoutMode = WindowManager.LayoutParams.LAYOUT_IN_DISPLAY_CUTOUT_MODE_ALWAYS
      }
    } else if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
      window.attributes = window.attributes.apply {
        layoutInDisplayCutoutMode = WindowManager.LayoutParams.LAYOUT_IN_DISPLAY_CUTOUT_MODE_SHORT_EDGES
      }
    }

    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
      window.isNavigationBarContrastEnforced = false
      window.isStatusBarContrastEnforced = false
    }

    val isNightMode =
      (resources.configuration.uiMode and Configuration.UI_MODE_NIGHT_MASK) == Configuration.UI_MODE_NIGHT_YES
    applySystemBarAppearance(!isNightMode, if (isNightMode) Color.rgb(24, 24, 24) else Color.rgb(238, 238, 238))

    val rootView: View = findViewById(android.R.id.content)
    rootView.fitsSystemWindows = false
    rootView.setPadding(0, 0, 0, 0)

    ViewCompat.setOnApplyWindowInsetsListener(rootView) { view, insets ->
      view.setPadding(0, 0, 0, 0)
      updateInsetsFromWindowInsets(insets, false)
      insets
    }

    ViewCompat.requestApplyInsets(rootView)
    addOnMultiWindowModeChangedListener { _ -> refreshWindowInsets(true) }
  }

  override fun onResume() {
    super.onResume()
    refreshWindowInsets(false)
  }

  override fun onWindowFocusChanged(hasFocus: Boolean) {
    super.onWindowFocusChanged(hasFocus)
    if (hasFocus) {
      refreshWindowInsets(false)
    }
  }

  override fun onConfigurationChanged(newConfig: Configuration) {
    super.onConfigurationChanged(newConfig)
    refreshWindowInsets(true)
  }

  override fun onTrimMemory(level: Int) {
    super.onTrimMemory(level)
    if (level >= ComponentCallbacks2.TRIM_MEMORY_RUNNING_LOW) {
      runOnUiThread {
        webView?.evaluateJavascript(
          "window.__onAndroidTrimMemory && window.__onAndroidTrimMemory($level)",
          null,
        )
      }
    }
  }

  private fun refreshWindowInsets(force: Boolean) {
    val rootView: View? = findViewById(android.R.id.content)
    if (rootView != null) {
      ViewCompat.requestApplyInsets(rootView)
      rootView.post {
        val insets = ViewCompat.getRootWindowInsets(rootView)
        if (insets != null) {
          updateInsetsFromWindowInsets(insets, force)
        } else if (force) {
          pushInsetsToWebView(true)
        }
      }
    } else if (force) {
      pushInsetsToWebView(true)
    }
  }

  override fun onWebViewCreate(webView: WebView) {
    super.onWebViewCreate(webView)
    this.webView = webView

    webView.fitsSystemWindows = false
    webView.setBackgroundColor(Color.TRANSPARENT)
    webView.settings.useWideViewPort = true
    webView.addJavascriptInterface(AndroidSystemUiBridge(), "AndroidSystemUI")

    refreshWindowInsets(true)
    webView.postDelayed({ pushInsetsToWebView(true) }, 250)

    onBackPressedDispatcher.addCallback(this, object : OnBackPressedCallback(true) {
      override fun handleOnBackPressed() {
        this@MainActivity.webView?.evaluateJavascript(
          "window.__handleAndroidBack && window.__handleAndroidBack()",
          null,
        )
      }
    })
  }

  override fun dispatchTouchEvent(ev: MotionEvent): Boolean {
    val actionMasked = ev.actionMasked
    val hasStylus = hasStylusPointer(ev)

    if (
      hasStylus &&
      stylusDrawingActive &&
      (actionMasked == MotionEvent.ACTION_DOWN || actionMasked == MotionEvent.ACTION_POINTER_DOWN)
    ) {
      webView?.requestUnbufferedDispatch(ev)
    }

    val barrelActive = (ev.buttonState and MotionEvent.BUTTON_STYLUS_PRIMARY) != 0

    if (hasStylus) {
      if (actionMasked == MotionEvent.ACTION_DOWN || actionMasked == MotionEvent.ACTION_POINTER_DOWN) {
        val actionIndex = ev.actionIndex
        if (barrelActive && ev.getToolType(actionIndex) == MotionEvent.TOOL_TYPE_STYLUS) {
          barrelEraserPointerIds.add(ev.getPointerId(actionIndex))
        }
      }
      if (actionMasked == MotionEvent.ACTION_CANCEL) {
        notifyStylusBarrel(false)
      } else {
        notifyStylusBarrel(barrelEraserPointerIds.isNotEmpty() || (actionMasked != MotionEvent.ACTION_UP && barrelActive))
      }
    }

    val shouldRemap = hasStylus && hasPointerInSet(ev, barrelEraserPointerIds)
    val handled = if (shouldRemap) {
      val remapped = remapStylusToEraser(ev, barrelEraserPointerIds, false)
      try {
        super.dispatchTouchEvent(remapped)
      } finally {
        remapped.recycle()
      }
    } else {
      super.dispatchTouchEvent(ev)
    }

    if (actionMasked == MotionEvent.ACTION_POINTER_UP) {
      barrelEraserPointerIds.remove(ev.getPointerId(ev.actionIndex))
    } else if (actionMasked == MotionEvent.ACTION_UP || actionMasked == MotionEvent.ACTION_CANCEL) {
      barrelEraserPointerIds.clear()
      if (hasStylus) {
        notifyStylusBarrel(if (actionMasked == MotionEvent.ACTION_CANCEL) false else barrelActive)
      }
    }

    return handled
  }

  override fun dispatchGenericMotionEvent(ev: MotionEvent): Boolean {
    val hasStylus = hasStylusPointer(ev)
    if (hasStylus) {
      val actionMasked = ev.actionMasked
      val barrelActive =
        actionMasked != MotionEvent.ACTION_HOVER_EXIT &&
          (ev.buttonState and MotionEvent.BUTTON_STYLUS_PRIMARY) != 0
      notifyStylusBarrel(barrelActive)
      if (barrelActive) {
        val remapped = remapStylusToEraser(ev, barrelEraserPointerIds, true)
        try {
          return super.dispatchGenericMotionEvent(remapped)
        } finally {
          remapped.recycle()
        }
      }
    }
    return super.dispatchGenericMotionEvent(ev)
  }

  private fun hasStylusPointer(ev: MotionEvent): Boolean {
    for (i in 0 until ev.pointerCount) {
      val toolType = ev.getToolType(i)
      if (toolType == MotionEvent.TOOL_TYPE_STYLUS || toolType == MotionEvent.TOOL_TYPE_ERASER) {
        return true
      }
    }
    return false
  }

  private fun hasPointerInSet(ev: MotionEvent, ids: Set<Int>): Boolean {
    if (ids.isEmpty()) return false
    for (i in 0 until ev.pointerCount) {
      if (ids.contains(ev.getPointerId(i))) return true
    }
    return false
  }

  private fun notifyStylusBarrel(pressed: Boolean) {
    if (pressed == lastStylusBarrelPressed) return
    lastStylusBarrelPressed = pressed
    webView?.evaluateJavascript(
      "window.__onAndroidStylusBarrel && window.__onAndroidStylusBarrel($pressed)",
      null,
    )
  }

  private fun remapStylusToEraser(
    ev: MotionEvent,
    eraserIds: Set<Int>,
    forceAllStylus: Boolean,
  ): MotionEvent {
    val pointerCount = ev.pointerCount
    val remappedButtonState = ev.buttonState and MotionEvent.BUTTON_STYLUS_PRIMARY.inv()
    val props = Array(pointerCount) { index ->
      MotionEvent.PointerProperties().also { prop ->
        ev.getPointerProperties(index, prop)
        if (prop.toolType == MotionEvent.TOOL_TYPE_STYLUS && (forceAllStylus || eraserIds.contains(prop.id))) {
          prop.toolType = MotionEvent.TOOL_TYPE_ERASER
        }
      }
    }

    val historySize = ev.historySize
    val canBatch = historySize > 0 &&
      (ev.actionMasked == MotionEvent.ACTION_MOVE || ev.actionMasked == MotionEvent.ACTION_HOVER_MOVE)

    if (!canBatch) {
      val coords = Array(pointerCount) { index ->
        MotionEvent.PointerCoords().also { ev.getPointerCoords(index, it) }
      }
      return MotionEvent.obtain(
        ev.downTime,
        ev.eventTime,
        ev.action,
        pointerCount,
        props,
        coords,
        ev.metaState,
        remappedButtonState,
        ev.xPrecision,
        ev.yPrecision,
        ev.deviceId,
        ev.edgeFlags,
        ev.source,
        ev.flags,
      )
    }

    val firstCoords = Array(pointerCount) { index ->
      MotionEvent.PointerCoords().also { ev.getHistoricalPointerCoords(index, 0, it) }
    }
    val remapped = MotionEvent.obtain(
      ev.downTime,
      ev.getHistoricalEventTime(0),
      ev.action,
      pointerCount,
      props,
      firstCoords,
      ev.metaState,
      remappedButtonState,
      ev.xPrecision,
      ev.yPrecision,
      ev.deviceId,
      ev.edgeFlags,
      ev.source,
      ev.flags,
    )
    val batchCoords = Array(pointerCount) { MotionEvent.PointerCoords() }
    for (h in 1 until historySize) {
      for (index in 0 until pointerCount) {
        ev.getHistoricalPointerCoords(index, h, batchCoords[index])
      }
      remapped.addBatch(ev.getHistoricalEventTime(h), batchCoords, ev.metaState)
    }
    for (index in 0 until pointerCount) {
      ev.getPointerCoords(index, batchCoords[index])
    }
    remapped.addBatch(ev.eventTime, batchCoords, ev.metaState)
    return remapped
  }

  private fun applySystemBarAppearance(isLight: Boolean, bgColor: Int) {
    window.decorView.setBackgroundColor(bgColor)
    findViewById<View>(android.R.id.content)?.setBackgroundColor(bgColor)
    val controller = WindowInsetsControllerCompat(window, window.decorView)
    controller.isAppearanceLightStatusBars = isLight
    controller.isAppearanceLightNavigationBars = isLight
  }

  private fun updateInsetsFromWindowInsets(insets: WindowInsetsCompat, force: Boolean) {
    val safeBars = insets.getInsets(
      WindowInsetsCompat.Type.systemBars() or WindowInsetsCompat.Type.displayCutout(),
    )
    val ime = insets.getInsets(WindowInsetsCompat.Type.ime())
    val bottomPx = maxOf(
      safeBars.bottom,
      if (insets.isVisible(WindowInsetsCompat.Type.ime())) ime.bottom else 0,
    )
    val density = resources.displayMetrics.density.coerceAtLeast(1f)
    insetTopCssPx = safeBars.top / density
    insetRightCssPx = safeBars.right / density
    insetBottomCssPx = bottomPx / density
    insetLeftCssPx = safeBars.left / density
    pushInsetsToWebView(force)
  }

  private fun pushInsetsToWebView(force: Boolean) {
    val view = webView ?: return
    val top = String.format(Locale.US, "%.2fpx", insetTopCssPx)
    val right = String.format(Locale.US, "%.2fpx", insetRightCssPx)
    val bottom = String.format(Locale.US, "%.2fpx", insetBottomCssPx)
    val left = String.format(Locale.US, "%.2fpx", insetLeftCssPx)
    val key = "$top|$right|$bottom|$left"
    if (!force && key == lastPushedInsetsKey) return
    lastPushedInsetsKey = key
    val js =
      "(function(){var r=document.documentElement;if(!r)return;var s=r.style;" +
        "s.setProperty('--safe-area-inset-top','$top');" +
        "s.setProperty('--safe-area-inset-right','$right');" +
        "s.setProperty('--safe-area-inset-bottom','$bottom');" +
        "s.setProperty('--safe-area-inset-left','$left');})()"
    view.evaluateJavascript(js, null)
  }

  inner class AndroidSystemUiBridge {
    @JavascriptInterface
    fun syncTheme(isLight: Boolean, bgColorHex: String) {
      val parsedColor = try {
        Color.parseColor(bgColorHex)
      } catch (_: IllegalArgumentException) {
        if (isLight) Color.rgb(238, 238, 238) else Color.rgb(24, 24, 24)
      }
      runOnUiThread {
        applySystemBarAppearance(isLight, parsedColor)
        pushInsetsToWebView(true)
      }
    }

    @JavascriptInterface
    fun requestInsets() {
      runOnUiThread {
        refreshWindowInsets(true)
      }
    }

    @JavascriptInterface
    fun setStylusDrawingActive(active: Boolean) {
      stylusDrawingActive = active
    }

    @JavascriptInterface
    fun moveTaskToBack() {
      runOnUiThread {
        this@MainActivity.moveTaskToBack(true)
      }
    }
  }
}
