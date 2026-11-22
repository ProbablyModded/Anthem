package app.anthem.signage

import android.annotation.SuppressLint
import android.content.Context
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.webkit.RenderProcessGoneDetail
import android.view.View
import android.view.WindowManager
import android.webkit.WebChromeClient
import android.webkit.WebResourceError
import android.webkit.WebResourceRequest
import android.webkit.WebSettings
import android.webkit.WebView
import android.webkit.WebViewClient
import android.widget.Button
import android.widget.EditText
import android.widget.FrameLayout
import android.widget.LinearLayout
import android.widget.ProgressBar
import android.widget.ScrollView
import android.widget.TextView
import androidx.appcompat.app.AppCompatActivity
import org.json.JSONObject
import java.net.HttpURLConnection
import java.net.URL
import java.util.concurrent.Executors

class MainActivity : AppCompatActivity() {
    private lateinit var webView: WebView
    private lateinit var setupPanel: ScrollView
    private lateinit var errorOverlay: LinearLayout
    private lateinit var errorText: TextView
    private lateinit var serverInput: EditText
    private lateinit var codeInput: EditText
    private lateinit var connectButton: Button
    private lateinit var setupProgress: ProgressBar
    private lateinit var setupStatus: TextView
    private val executor = Executors.newSingleThreadExecutor()
    private val prefs by lazy { getSharedPreferences("anthem-signage", Context.MODE_PRIVATE) }
    private val handler = Handler(Looper.getMainLooper())
    private var offlineMode = false

    // While offline, try the live server again every 30 seconds.
    private val retryOnline = object : Runnable {
        override fun run() {
            if (offlineMode && setupPanel.visibility != View.VISIBLE) {
                offlineMode = false
                webView.settings.cacheMode = WebSettings.LOAD_DEFAULT
                reloadSignage()
            }
        }
    }

    @SuppressLint("SetJavaScriptEnabled")
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        setContentView(R.layout.activity_main)
        window.addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)

        webView = findViewById(R.id.signage_web)
        setupPanel = findViewById(R.id.setup_panel)
        errorOverlay = findViewById(R.id.error_overlay)
        errorText = findViewById(R.id.error_text)
        serverInput = findViewById(R.id.server_input)
        codeInput = findViewById(R.id.code_input)
        connectButton = findViewById(R.id.connect_button)
        setupProgress = findViewById(R.id.setup_progress)
        setupStatus = findViewById(R.id.setup_status)
        findViewById<Button>(R.id.retry_button).setOnClickListener { reloadSignage() }

        webView.settings.apply {
            javaScriptEnabled = true
            domStorageEnabled = true
            mediaPlaybackRequiresUserGesture = false
            mixedContentMode = WebSettings.MIXED_CONTENT_ALWAYS_ALLOW
            cacheMode = WebSettings.LOAD_DEFAULT
            allowFileAccess = false
            allowContentAccess = false
        }
        webView.webChromeClient = WebChromeClient()
        webView.webViewClient = object : WebViewClient() {
            override fun onPageFinished(view: WebView?, url: String?) {
                errorOverlay.visibility = View.GONE
            }

            // A crashed renderer would leave a frozen screen: start again cleanly.
            override fun onRenderProcessGone(view: WebView?, detail: RenderProcessGoneDetail?): Boolean {
                recreate()
                return true
            }

            override fun onReceivedError(
                view: WebView?,
                request: WebResourceRequest?,
                error: WebResourceError?,
            ) {
                if (request?.isForMainFrame != true) return
                if (!offlineMode) {
                    // The server is unreachable: play the last downloaded sign from the cache.
                    // The page keeps its last manifest and resumes live updates on its own.
                    offlineMode = true
                    webView.settings.cacheMode = WebSettings.LOAD_CACHE_ELSE_NETWORK
                    reloadSignage()
                } else {
                    errorText.text = getString(R.string.offline)
                    errorOverlay.visibility = View.VISIBLE
                }
                handler.removeCallbacks(retryOnline)
                handler.postDelayed(retryOnline, 30_000)
            }
        }

        connectButton.setOnClickListener { pairAndPlay() }
        codeInput.setOnEditorActionListener { _, _, _ ->
            pairAndPlay()
            true
        }

        val server = prefs.getString("server", "").orEmpty()
        val token = prefs.getString("token", "").orEmpty()
        if (server.isNotBlank() && token.isNotBlank()) {
            playSignage(server, token)
        } else {
            showSetup()
        }
    }

    private fun pairAndPlay() {
        val server = serverInput.text.toString().trim().trimEnd('/')
        val code = codeInput.text.toString().filter { it.isDigit() }.take(6)
        if (server.isBlank() || code.length != 6) {
            setupStatus.text = getString(R.string.setup_hint)
            return
        }
        setupProgress.visibility = View.VISIBLE
        connectButton.isEnabled = false
        setupStatus.text = getString(R.string.connecting)
        executor.execute {
            try {
                val url = URL("$server/api/signage/pair")
                val connection = (url.openConnection() as HttpURLConnection).apply {
                    requestMethod = "POST"
                    connectTimeout = 10_000
                    readTimeout = 10_000
                    doOutput = true
                    setRequestProperty("Content-Type", "application/json")
                }
                connection.outputStream.use { it.write(JSONObject().put("code", code).toString().toByteArray()) }
                val body = if (connection.responseCode in 200..299) {
                    connection.inputStream.bufferedReader().readText()
                } else {
                    connection.errorStream?.bufferedReader()?.readText().orEmpty()
                }
                connection.disconnect()
                val json = JSONObject(body)
                if (json.has("token")) {
                    val token = json.getString("token")
                    prefs.edit().putString("server", server).putString("token", token).apply()
                    runOnUiThread {
                        setupProgress.visibility = View.GONE
                        connectButton.isEnabled = true
                        setupStatus.text = ""
                        playSignage(server, token)
                    }
                } else {
                    runOnUiThread {
                        setupProgress.visibility = View.GONE
                        connectButton.isEnabled = true
                        setupStatus.text = json.optString("error", getString(R.string.could_not_connect))
                    }
                }
            } catch (error: Exception) {
                runOnUiThread {
                    setupProgress.visibility = View.GONE
                    connectButton.isEnabled = true
                    setupStatus.text = error.message ?: getString(R.string.could_not_connect)
                }
            }
        }
    }

    private fun playSignage(server: String, token: String) {
        setupPanel.visibility = View.GONE
        errorOverlay.visibility = View.GONE
        webView.visibility = View.VISIBLE
        webView.loadUrl("$server/signage/$token?tv=1")
    }

    private fun reloadSignage() {
        val server = prefs.getString("server", "").orEmpty()
        val token = prefs.getString("token", "").orEmpty()
        if (server.isNotBlank() && token.isNotBlank()) {
            errorOverlay.visibility = View.GONE
            playSignage(server, token)
        } else {
            showSetup()
        }
    }

    private fun showSetup() {
        webView.visibility = View.GONE
        errorOverlay.visibility = View.GONE
        setupPanel.visibility = View.VISIBLE
        serverInput.setText(prefs.getString("server", "").orEmpty())
        codeInput.setText("")
        serverInput.requestFocus()
        window.decorView.systemUiVisibility = View.SYSTEM_UI_FLAG_LOW_PROFILE
    }

    @Deprecated("TV remote Back opens the connection screen")
    override fun onBackPressed() {
        if (setupPanel.visibility == View.VISIBLE) {
            super.onBackPressed()
        } else {
            showSetup()
        }
    }

    override fun onResume() {
        super.onResume()
        window.decorView.systemUiVisibility =
            View.SYSTEM_UI_FLAG_IMMERSIVE_STICKY or
                View.SYSTEM_UI_FLAG_FULLSCREEN or
                View.SYSTEM_UI_FLAG_HIDE_NAVIGATION or
                View.SYSTEM_UI_FLAG_LAYOUT_STABLE or
                View.SYSTEM_UI_FLAG_LAYOUT_FULLSCREEN or
                View.SYSTEM_UI_FLAG_LAYOUT_HIDE_NAVIGATION
    }

    override fun onDestroy() {
        handler.removeCallbacksAndMessages(null)
        executor.shutdownNow()
        webView.stopLoading()
        webView.destroy()
        super.onDestroy()
    }
}
