package dev.expense.tracker.ui

import android.graphics.BitmapFactory
import androidx.activity.compose.BackHandler
import androidx.activity.compose.LocalActivity
import androidx.compose.foundation.*
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.saveable.rememberSaveableStateHolder
import androidx.compose.ui.Alignment
import androidx.compose.ui.BiasAlignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.ImageBitmap
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.layout.onSizeChanged
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.semantics.*
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import dev.expense.tracker.R
import dev.expense.tracker.BuildConfig
import dev.expense.tracker.sync.*
import dev.expense.tracker.data.Entry
import androidx.compose.ui.text.input.PasswordVisualTransformation
import androidx.fragment.app.FragmentActivity
import androidx.lifecycle.compose.LifecycleResumeEffect
import kotlinx.coroutines.launch
import dev.expense.tracker.TrackerViewModel
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext

enum class Tab(val icon: Int) {
    Overview(R.drawable.ic_layout_dashboard), Activity(R.drawable.ic_arrow_left_right),
    Accounts(R.drawable.ic_wallet), People(R.drawable.ic_users), Plan(R.drawable.ic_chart_pie)
}

@Composable
private fun Brand() {
    Row(Modifier.heightIn(min = 48.dp),
        verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(7.dp)) {
        Image(painterResource(R.drawable.mark), null, Modifier.size(27.dp))
        Text("Expense Tracker", fontSize = 18.sp, lineHeight = 22.sp, letterSpacing = (-0.9).sp,
            fontWeight = FontWeight.Bold)
    }
}

@Composable
private fun Themes(value: Appearance, choose: (Appearance) -> Unit) {
    Row(Modifier.background(colors.surface, corner).border(1.dp, colors.outlineVariant, corner)) {
        Appearance.entries.forEachIndexed { i, option ->
            val selected = option == value
            IconButton({ choose(option) }, Modifier.semantics { this.selected = selected }) {
                val icon = listOf(R.drawable.ic_monitor, R.drawable.ic_sun, R.drawable.ic_moon)[i]
                Icon(painterResource(icon), option.name + " theme",
                    Modifier.size(34.dp).background(if (selected) colors.primaryContainer else colors.surface, corner)
                        .padding(8.dp), if (selected) colors.primary else colors.onSurfaceVariant)
            }
        }
    }
}

@Composable
private fun Welcome(appearance: Appearance, choose: (Appearance) -> Unit, model: TrackerViewModel) {
    val resources = LocalContext.current.resources
    val sunset by produceState<ImageBitmap?>(null) {
        value = withContext(Dispatchers.IO) {
            BitmapFactory.decodeResource(resources, R.drawable.sunset_wide)?.asImageBitmap()
        }
    }
    Column(Modifier.fillMaxSize().verticalScroll(rememberScrollState()).padding(16.dp)) {
        if (largeText) {
            Brand()
            Themes(appearance, choose)
        } else Row(verticalAlignment = Alignment.CenterVertically) {
            Box(Modifier.weight(1f)) { Brand() }
            Themes(appearance, choose)
        }
        Spacer(Modifier.height(18.dp))
        Box(Modifier.fillMaxWidth().aspectRatio(2.05f).clip(panel).background(colors.surfaceVariant)) {
            sunset?.let {
                Image(it, null, Modifier.fillMaxSize(), contentScale = ContentScale.Crop, alignment = BiasAlignment(0f, -0.32f))
            }
        }
        val mobile = model.mobile
        val local = BuildConfig.DEBUG
        val scope = rememberCoroutineScope()
        val activity = LocalActivity.current as? FragmentActivity
        val locked = mobile?.locked?.collectAsStateWithLifecycle()?.value == true
        var login by remember { mutableStateOf(!local) }
        var name by remember { mutableStateOf("") }
        var password by remember { mutableStateOf("") }
        var busy by remember { mutableStateOf(false) }
        Column(Modifier.padding(horizontal = 8.dp, vertical = 26.dp), verticalArrangement = Arrangement.spacedBy(14.dp)) {
            Text("Welcome back", style = MaterialTheme.typography.titleLarge)
            if (mobile != null && mobile.localSmsEnabled.collectAsStateWithLifecycle(false).value) {
                Note("Local bank SMS capture is enabled on this phone. Sign in to review drafts.")
                Link("Stop local SMS capture") { mobile.stopLocalSms() }
            }
            if (locked && activity != null) {
                Action("Unlock", Modifier.fillMaxWidth()) { mobile.biometric(activity) }
                Link("Use password") { mobile.locked.value = false; login = true }
            } else if (login && mobile != null && BuildConfig.SERVER.isNotEmpty()) {
                if (local) Note("Local test server only. Use sample credentials.")
                OutlinedTextField(name, { name = it }, Modifier.fillMaxWidth().testTag("identifier"),
                    label = { Text("Email or username") }, singleLine = true, shape = corner)
                OutlinedTextField(password, { password = it }, Modifier.fillMaxWidth().testTag("password"),
                    visualTransformation = PasswordVisualTransformation(), label = { Text("Password") },
                    keyboardOptions = androidx.compose.foundation.text.KeyboardOptions(
                        keyboardType = androidx.compose.ui.text.input.KeyboardType.Password),
                    singleLine = true, shape = corner)
                Action(if (busy) "Signing in…" else "Sign in", Modifier.fillMaxWidth(),
                    enabled = name.isNotBlank() && password.isNotEmpty() && !busy) {
                    busy = true
                    scope.launch { mobile.login(name, password); password = ""; busy = false }
                }
                if (!local && !busy) {
                    val browser = androidx.compose.ui.platform.LocalUriHandler.current
                    Note("Sign in with your account at " + android.net.Uri.parse(BuildConfig.SERVER).host)
                    Link("Forgot password? Open web sign-in") {
                        password = ""
                        runCatching { browser.openUri(BuildConfig.SERVER + "login") }.onFailure {
                            mobile.message.value = "Open " + BuildConfig.SERVER + "login in your browser."
                        }
                    }
                }
                if (local && !busy) Link("Back to demo") { login = false; password = "" }
            } else if (local) {
                Text("Explore November’s sample ledger offline. Changes reset when you sign out or the app closes.",
                    color = colors.onSurfaceVariant)
                Action("Open demo", Modifier.fillMaxWidth(), click = model::signIn)
                Link("Sign in to local server", Modifier.fillMaxWidth()) { login = true }
            } else Text("No ledger server configured.")
            mobile?.message?.collectAsStateWithLifecycle()?.value?.takeIf { it.isNotBlank() }?.let { Note(it) }
        }
    }
}

@Composable
private fun Header(title: String, appearance: Appearance, choose: (Appearance) -> Unit, privacy: () -> Unit,
                   model: TrackerViewModel, user: Profile?, online: ConnectedBook?) {
    var menu by remember { mutableStateOf(false) }
    val activity = LocalActivity.current as? FragmentActivity
    val mobile = model.mobile
    Row(Modifier.fillMaxWidth().heightIn(min = 58.dp).padding(start = 16.dp, end = 8.dp),
        verticalAlignment = Alignment.CenterVertically) {
        Image(painterResource(R.drawable.mark), null, Modifier.size(26.dp))
        Spacer(Modifier.width(9.dp))
        Text(title, Modifier.weight(1f).semantics { heading() },
            style = MaterialTheme.typography.titleMedium)
        val hidden = privateAmounts.current
        IconButton(privacy) {
            if (hidden) Glyph(R.drawable.ic_eye_off, "Show amounts") else Glyph(R.drawable.ic_eye, "Hide amounts")
        }
        Box {
            IconButton({ menu = true }, Modifier.semantics { contentDescription = "Account" }) {
                Box(Modifier.size(32.dp).background(colors.primaryContainer, CircleShape), contentAlignment = Alignment.Center) {
                    Text(user?.email?.take(1)?.uppercase() ?: "D", color = colors.primary, fontWeight = FontWeight.SemiBold)
                }
            }
            DropdownMenu(menu, { menu = false }, containerColor = colors.surface) {
                Column(Modifier.padding(horizontal = 14.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                    Text(user?.email ?: "Offline demo")
                    DividerLine()
                    Text("Theme", fontWeight = FontWeight.Medium)
                    Themes(appearance, choose)
                    if (user != null && mobile != null) {
                        online?.syncedAt?.let { Note("Last refresh · $it IST") }
                        val queue = online?.waiting.orEmpty()
                        if (queue.isNotEmpty()) Note("${queue.count { it.problem == null }} waiting · ${queue.count { it.problem != null }} need review")
                        Link("Refresh") { menu = false; mobile.resume() }
                        val supported by produceState(false, activity, user.biometric) {
                            if (!user.biometric && activity != null) {
                                value = withContext(Dispatchers.IO) { supportsUnlock(activity) }
                            }
                        }
                        if (supported && activity != null) {
                            Link("Enable biometric unlock") { menu = false; mobile.biometric(activity) }
                        }
                    }
                    Link("Sign out") {
                        menu = false
                        if (user == null) model.signOut() else mobile?.logout()
                    }
                }
            }
        }
    }
    DividerLine()
}

@OptIn(androidx.compose.ui.ExperimentalComposeUiApi::class, ExperimentalLayoutApi::class)
@Composable
fun Tracker(model: TrackerViewModel, appearance: Appearance, choose: (Appearance) -> Unit, privacy: () -> Unit,
            modifier: Modifier = Modifier) {
    val book by model.book.collectAsStateWithLifecycle()
    val board by model.dashboard.collectAsStateWithLifecycle()
    val opening by model.opening.collectAsStateWithLifecycle()
    Box(Modifier.fillMaxSize().background(colors.background).then(modifier).semantics { testTagsAsResourceId = true }) {
        val mobile = model.mobile
        val documents = if (mobile != null) rememberDocuments(mobile) else null
        val user = mobile?.profile?.collectAsStateWithLifecycle()?.value
        val data = book
        val starting = mobile?.opening?.collectAsStateWithLifecycle()?.value == true
        if (user == null && data == null && !opening && !starting) {
            if (mobile != null) androidx.activity.compose.ReportDrawnWhen { true }
            Welcome(appearance, choose, model)
            return@Box
        }
        key(user?.generation ?: "demo") {
            val online = if (mobile != null && user != null) {
                LifecycleResumeEffect(user.generation) {
                    mobile.resume()
                    onPauseOrDispose {}
                }
                remember(user) { mobile.books(user) }.collectAsStateWithLifecycle(null).value
            } else null
            val dashboard = if (user != null) online?.board else board
            if (mobile != null) androidx.activity.compose.ReportDrawnWhen {
                dashboard != null && (user != null || data != null) && !starting
            }
            if (dashboard == null || (user == null && data == null)) {
                Column(Modifier.align(Alignment.Center), horizontalAlignment = Alignment.CenterHorizontally) {
                    val issue = mobile?.message?.collectAsStateWithLifecycle()?.value.orEmpty()
                    Text(issue.ifEmpty { "Opening ledger…" }, Modifier.semantics { liveRegion = LiveRegionMode.Polite })
                    if (user != null) {
                        if (issue.isNotEmpty()) Link("Retry") { mobile.resume() }
                        Link("Sign out") { mobile.logout() }
                    }
                }
            } else {
                LedgerScreens(model, user, dashboard, online, appearance, choose, privacy, documents)
            }
        }
    }
}

@Composable
private fun LedgerScreens(model: TrackerViewModel, user: Profile?, dashboard: dev.expense.tracker.Dashboard,
                          online: ConnectedBook?, appearance: Appearance, choose: (Appearance) -> Unit, privacy: () -> Unit,
                          documents: DocumentPicker?) {
    val mobile = model.mobile
    val data by model.book.collectAsStateWithLifecycle()
    var tab by rememberSaveable { mutableStateOf(Tab.Overview) }
    var inbox by rememberSaveable { mutableStateOf(false) }
    var editor by rememberSaveable { mutableStateOf<String?>(null) }
    var task by remember { mutableStateOf<LedgerTask?>(null) }
    val desk = if (online != null && mobile != null && user != null) Desk(online, mobile, user, requireNotNull(documents)) {
        task = it
        editor = "ledger"
    } else null
    if (desk != null) LaunchedEffect(desk.documents.result) {
        desk.documents.result?.let { (owner, request) ->
            desk.documents.result = null
            if (owner == desk.user.generation) {
                tab = Tab.Activity
                inbox = false
                desk.open(request)
            }
        }
    }
    LaunchedEffect(model.shared) {
        val (owner, file) = model.shared ?: return@LaunchedEffect
        model.shared = null
        if (desk != null && desk.user.generation == owner && editor == null) {
            tab = Tab.Activity
            inbox = false
            desk.open(if (file.image) Scan(file.uri) else ImportFile(file = file.uri))
        } else mobile?.message?.value = "Close the editor and share again from your ledger."
    }
    val pages = rememberSaveableStateHolder()
    val scope = rememberCoroutineScope()
    val drafts = if (user == null) data?.inbox.orEmpty() else online?.inbox?.drafts.orEmpty()
    val entries = online?.rows ?: data?.entries.orEmpty()
    fun navigate(next: Tab, showInbox: Boolean = false) {
        tab = next
        inbox = showInbox
        editor = null
    }
    val back = {
        when {
            editor != null -> { editor = null; task = null }
            inbox -> inbox = false
            else -> navigate(Tab.Overview)
        }
    }
    BackHandler(editor != null || tab != Tab.Overview, onBack = back)
    val add = { editor = if (online?.accounts?.isEmpty() == true) "account" else "new" }
    LaunchedEffect(model.shortcut) {
        if (editor == null) when (model.shortcut) {
            "plan" -> navigate(Tab.Plan)
            "add" -> add()
        }
        model.shortcut = null
    }
    val openInbox = { navigate(Tab.Activity, true) }
    val row: @Composable (Entry) -> Unit = { entry ->
        EntryRow(entry, online?.categories.orEmpty(), desk) { category ->
            if (mobile != null && user != null && entry.remote != null) scope.launch {
                mobile.categorize(user, entry.id, entry.remote.revision, entry.merchant, category)
            }
        }
    }
    Column(Modifier.fillMaxSize()) {
        if (editor == null) Header(tab.name, appearance, choose, privacy, model, user, online)
        if (editor == null && online != null && mobile != null) {
            val issue by mobile.message.collectAsStateWithLifecycle()
            val queue = online.waiting
            when {
                queue.isNotEmpty() && tab != Tab.Activity -> Link(
                    if (queue.any { it.problem != null }) "Review changes in Activity" else "${queue.size} waiting to sync",
                    Modifier.padding(start = 12.dp)
                ) { navigate(Tab.Activity) }
                issue.isNotBlank() -> Link("$issue · Retry", Modifier.padding(horizontal = 12.dp)
                    .semantics { liveRegion = LiveRegionMode.Polite }) { mobile.resume() }
            }
        }
        val density = LocalDensity.current
        val showAdd = editor == null && !inbox && WindowInsets.ime.getBottom(density) == 0
        var buttonHeight by remember { mutableStateOf(48.dp) }
        // Only the end of each scrollable needs clearance. Rows can pass behind Add.
        val endPadding = if (showAdd) buttonHeight + 14.dp else 0.dp
        Box(Modifier.weight(1f)) {
            val id = editor
            val active = task
            if (id == "ledger" && active is RecordBill && desk != null) {
                TransactionForm(null, dashboard.summary.owed, model::save, model::dismiss, back, privacy,
                    online, user, mobile, bill = active.bill)
            } else if (id == "ledger" && active != null && desk != null) {
                key(active) { LedgerEditor(desk, active, back, privacy) }
            } else if (id == "account" && mobile != null && user != null) {
                AccountForm(mobile, user, privacy, back)
            } else if (id != null) {
                val draft = drafts.find { it.id == id }
                if (id == "new" || id == "income" || draft != null) {
                    TransactionForm(draft, dashboard.summary.owed, model::save, model::dismiss, back, privacy,
                        online, user, mobile, incomeSetup = id == "income")
                } else LaunchedEffect(id) { editor = null }
            } else pages.SaveableStateProvider(if (inbox) "inbox" else tab.name) {
                when (tab) {
                    Tab.Overview -> BoxWithConstraints(Modifier.fillMaxSize()) {
                        Overview(dashboard, drafts.size, maxHeight - endPadding < 550.dp, endPadding,
                            { if (online != null) mobile?.choose(it) else model.choose(it) }, openInbox, online, row, user?.id) { navigate(it) }
                    }
                    Tab.Activity -> if (inbox) Inbox(drafts, model, user == null, back, user, online) { editor = it }
                        else ActivityPage(model, entries, drafts.size, openInbox, online, row, endPadding, desk)
                    else -> if (desk != null) LedgerTab(tab, desk, endPadding, { editor = "account" }, { editor = "income" })
                        else Secondary(tab, dashboard, entries, row, endPadding)
                }
            }
            if (showAdd) {
                val background = colors.background
                Spacer(Modifier.align(Alignment.BottomCenter).fillMaxWidth().height(endPadding)
                    .background(Brush.verticalGradient(listOf(
                        background.copy(alpha = 0f), background.copy(alpha = .78f)
                    ))))
                FloatingAdd(online?.accounts?.isEmpty() == true, add,
                    Modifier.align(Alignment.BottomCenter).padding(horizontal = 12.dp, vertical = 4.dp)
                        .onSizeChanged { buttonHeight = with(density) { it.height.toDp() } })
            }
        }
        if (editor == null) FloatingNavigation(tab) { navigate(it) }
    }
}
