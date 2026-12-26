using System;
using System.Collections.Generic;
using System.Drawing;
using System.IO;
using System.Linq;
using System.Threading.Tasks;
using System.Windows.Forms;
using Microsoft.Web.WebView2.Core;
using Microsoft.Web.WebView2.WinForms;

namespace TBrowser
{
    /// <summary>
    /// The browser window. All tabs share one WebView2 environment (one browser process). To keep
    /// memory low, restored tabs load only when opened, hidden tabs ask the engine to use less
    /// memory, and tabs hidden for a while are suspended (unless they play sound).
    /// </summary>
    internal sealed class MainForm : Form
    {
        private const string Home = "https://tbrowser.home/home.html";

        private sealed class Tab
        {
            public WebView2 Web;
            public bool Incognito;
            public string Url = "";
            public string Host;
            public string PendingUrl;
            public bool Translated;
            public int Blocked;
            public DateTime HiddenAt = DateTime.MaxValue;
            public Task<bool> Ready;
            public string YouTubeScript;
            public string MediaScript;
            public readonly TabStrip.Item Item = new TabStrip.Item();
            public CoreWebView2 Core => Web?.CoreWebView2;
        }

        private readonly List<Tab> tabs = new List<Tab>();
        private Tab current;
        private CoreWebView2Environment env;
        private readonly string startUrl;
        private string translateScript, youtubeScript;
        private int blockedPending, blockedPosted;

        private readonly ToolTip tips = new ToolTip();
        private readonly TabStrip strip = new TabStrip();
        private readonly Panel toolbar = new Panel();
        private readonly ProgressLine progress = new ProgressLine();
        private readonly Panel content = new Panel();
        private readonly AddressBar address = new AddressBar();
        private IconButton back, forward, reload, home, translate, menu;
        private readonly Timer housekeeping = new Timer { Interval = 30_000 };
        private FormWindowState stateBeforeFullscreen;
        private bool fullscreen;

        public MainForm(string url)
        {
            startUrl = url;
            AutoScaleMode = AutoScaleMode.None;
            using (var g = Graphics.FromHwnd(IntPtr.Zero)) Theme.Init(g.DpiX / 96f);
            Text = "TBrowser";
            Icon = new Icon(typeof(MainForm).Assembly.GetManifestResourceStream("app.ico"));
            MinimumSize = new Size(Theme.D(520), Theme.D(360));
            var saved = Settings.Bounds;
            if (saved.HasValue && Screen.AllScreens.Any(s => s.WorkingArea.IntersectsWith(saved.Value)))
            {
                StartPosition = FormStartPosition.Manual;
                Bounds = saved.Value;
            }
            else
            {
                Size = new Size(Theme.D(1280), Theme.D(800));
                StartPosition = FormStartPosition.CenterScreen;
            }
            if (Settings.Maximized) WindowState = FormWindowState.Maximized;

            BuildChrome();
            ApplyTheme();
            AdBlock.Load();
            housekeeping.Tick += (s, e) => SaveMemory();
            housekeeping.Start();
        }

        // ------------------------------------------------------------------ chrome

        private void BuildChrome()
        {
            strip.Dock = DockStyle.Top;
            strip.Height = Theme.D(42);
            strip.SelectRequested += item => Select((Tab)item.Tag);
            strip.CloseRequested += item => CloseTab((Tab)item.Tag);
            strip.NewRequested += () => NewTab(Home, false);

            toolbar.Dock = DockStyle.Top;
            toolbar.Height = Theme.D(46);
            back = Button("\uE72B", "Quay lại (Alt+←)", () => { if (current?.Core?.CanGoBack == true) current.Core.GoBack(); });
            forward = Button("\uE72A", "Tiến (Alt+→)", () => { if (current?.Core?.CanGoForward == true) current.Core.GoForward(); });
            reload = Button("\uE72C", "Tải lại (F5)", () =>
            {
                if (current?.Core == null) return;
                if (current.Item.Loading) current.Core.Stop(); else current.Core.Reload();
            });
            home = Button("\uE80F", "Trang chủ", () => Navigate(Home));
            translate = Button("\uE775", "Dịch trang sang tiếng Việt", () => TranslatePage());
            menu = Button("\uE712", "Menu", () => ShowMenu());
            toolbar.Controls.AddRange(new Control[] { back, forward, reload, home, address, translate, menu });
            toolbar.Resize += (s, e) => LayoutToolbar();

            address.Box.KeyDown += (s, e) =>
            {
                if (e.KeyCode == Keys.Enter)
                {
                    e.SuppressKeyPress = true;
                    Navigate(ToUrl(address.Box.Text));
                    current?.Web?.Focus();
                }
                else if (e.KeyCode == Keys.Escape)
                {
                    e.SuppressKeyPress = true;
                    UpdateChrome();
                    current?.Web?.Focus();
                }
            };
            address.Box.Enter += (s, e) =>
            {
                if (current != null) address.Box.Text = IsHome(current.Url) ? "" : current.Url;
                BeginInvoke((Action)(() => address.Box.SelectAll()));
            };
            address.Box.Leave += (s, e) => UpdateChrome();
            address.BadgeClicked += () =>
                MessageBox.Show(this, $"Đã chặn {current?.Blocked} quảng cáo / theo dõi trên trang này.", "Chặn quảng cáo");

            progress.Dock = DockStyle.Top;
            progress.Height = Math.Max(2, Theme.D(2));
            content.Dock = DockStyle.Fill;

            Controls.Add(content);
            Controls.Add(progress);
            Controls.Add(toolbar);
            Controls.Add(strip);
        }

        private IconButton Button(string glyph, string tip, Action click)
        {
            var b = new IconButton(glyph, tip, tips) { Size = new Size(Theme.D(36), Theme.D(36)) };
            b.Click += (s, e) => click();
            return b;
        }

        private void LayoutToolbar()
        {
            int y = (toolbar.Height - Theme.D(36)) / 2, x = Theme.D(8), gap = Theme.D(2);
            foreach (var b in new[] { back, forward, reload, home })
            {
                b.Location = new Point(x, y);
                x += b.Width + gap;
            }
            int right = toolbar.Width - Theme.D(8);
            menu.Location = new Point(right - menu.Width, y);
            translate.Location = new Point(menu.Left - gap - translate.Width, y);
            var h = Theme.D(34);
            address.SetBounds(x + Theme.D(6), (toolbar.Height - h) / 2, Math.Max(Theme.D(120), translate.Left - x - Theme.D(14)), h);
        }

        private void ApplyTheme()
        {
            BackColor = Theme.Bar;
            toolbar.BackColor = Theme.Bar;
            content.BackColor = Theme.Page;
            tips.BackColor = Theme.Bar;
            address.Restyle();
            if (IsHandleCreated) Theme.TitleBar(Handle);
            foreach (Control c in toolbar.Controls) c.Invalidate();
            strip.Invalidate();
            progress.Invalidate();
            LayoutToolbar();
        }

        protected override void OnHandleCreated(EventArgs e)
        {
            base.OnHandleCreated(e);
            Theme.TitleBar(Handle);
        }

        private void UpdateChrome()
        {
            var tab = current;
            if (tab == null) return;
            if (!address.Box.Focused) address.Box.Text = DisplayUrl(tab.Url);
            address.IconGlyph = tab.Incognito ? "\uE727" : tab.Url.StartsWith("https://") && !IsHome(tab.Url) ? "\uE72E" : "\uE721";
            address.IconColor = tab.Incognito ? Theme.Accent : Theme.Dim;
            address.SetBlocked(Settings.AdBlock ? tab.Blocked : 0);
            back.Dimmed = tab.Core?.CanGoBack != true;
            forward.Dimmed = tab.Core?.CanGoForward != true;
            reload.Glyph = tab.Item.Loading ? "\uE711" : "\uE72C";
            translate.Tint = tab.Translated ? Theme.Accent : (Color?)null;
            foreach (Control c in toolbar.Controls) c.Invalidate();
            Text = string.IsNullOrEmpty(tab.Item.Title) || tab.Item.Title == "Tab mới" ? "TBrowser" : tab.Item.Title + " – TBrowser";
            strip.Refresh2();
        }

        private static bool IsHome(string url) => string.IsNullOrEmpty(url) || url.StartsWith(Home) || url == "about:blank";

        private static string DisplayUrl(string url)
        {
            if (IsHome(url)) return "";
            var s = url;
            if (s.StartsWith("https://")) s = s.Substring(8);
            else if (s.StartsWith("http://")) s = s.Substring(7);
            if (s.StartsWith("www.")) s = s.Substring(4);
            return s.TrimEnd('/');
        }

        private static string ToUrl(string input)
        {
            var t = (input ?? "").Trim();
            if (t.Length == 0) return Home;
            if (System.Text.RegularExpressions.Regex.IsMatch(t, "^[a-zA-Z][a-zA-Z0-9+.-]*://") || t.StartsWith("about:")) return t;
            if (!t.Contains(' ') && (t.StartsWith("localhost") || System.Text.RegularExpressions.Regex.IsMatch(t, @"^[\w-]+(\.[\w-]+)+(:\d+)?(/.*)?$")))
                return "https://" + t;
            return "https://www.google.com/search?q=" + Uri.EscapeDataString(t);
        }

        // ------------------------------------------------------------------ start-up

        protected override async void OnShown(EventArgs e)
        {
            base.OnShown(e);
            try
            {
                CoreWebView2Environment.SetLoaderDllFolderPath(Program.LibDir);
                // Fewer renderer processes: tabs of the same site share one.
                var args = "--disable-features=msSmartScreenProtection";
                if (Settings.AdBlock || Settings.Bypass)
                {
                    args += " --proxy-server=127.0.0.1:" + LocalProxy.Start();
                    LocalProxy.Blocked += OnBlocked;
                }
                var options = new CoreWebView2EnvironmentOptions(args);
                env = await CoreWebView2Environment.CreateAsync(null, Path.Combine(Program.DataDir, "Profile"), options);
            }
            catch (WebView2RuntimeNotFoundException)
            {
                if (MessageBox.Show(this, "Máy chưa có Microsoft Edge WebView2 Runtime (Windows 10/11 thường có sẵn).\nMở trang tải về?",
                        "TBrowser", MessageBoxButtons.YesNo, MessageBoxIcon.Warning) == DialogResult.Yes)
                    System.Diagnostics.Process.Start("https://go.microsoft.com/fwlink/p/?LinkId=2124703");
                Close();
                return;
            }
            translateScript = File.ReadAllText(Path.Combine(Program.AssetsDir, "translate.js"));
            youtubeScript = File.ReadAllText(Path.Combine(Program.AssetsDir, "youtube-ads.js"));
            mediaScript = File.ReadAllText(Path.Combine(Program.AssetsDir, "media.js"));
            sleepTimer.Tick += (s, e) => SleepFinished();

            var saved = Settings.Tabs;
            foreach (var url in saved) NewTab(url, false, select: false);
            if (tabs.Count > 0) Select(tabs[Math.Max(0, Math.Min(tabs.Count - 1, Settings.TabIndex))]);
            if (startUrl != null || tabs.Count == 0) NewTab(startUrl ?? Home, false);

            var updateTimer = new Timer { Interval = 5000 };
            updateTimer.Tick += (s, ev) => { updateTimer.Stop(); Updates.Check(this, false); };
            updateTimer.Start();
        }

        protected override void OnFormClosing(FormClosingEventArgs e)
        {
            SaveSession();
            Settings.Maximized = WindowState == FormWindowState.Maximized;
            if (WindowState == FormWindowState.Normal && !fullscreen) Settings.Bounds = Bounds;
            else if (!RestoreBounds.IsEmpty) Settings.Bounds = RestoreBounds;
            base.OnFormClosing(e);
        }

        protected override void OnResize(EventArgs e)
        {
            base.OnResize(e);
            if (WindowState == FormWindowState.Minimized)
            {
                if (Settings.SaveRam)
                    foreach (var t in tabs)
                        if (t.Core != null) t.Core.MemoryUsageTargetLevel = CoreWebView2MemoryUsageTargetLevel.Low;
            }
            else if (current?.Core != null)
            {
                current.Core.MemoryUsageTargetLevel = CoreWebView2MemoryUsageTargetLevel.Normal;
            }
        }

        private void SaveSession()
        {
            var normal = tabs.Where(t => !t.Incognito).ToList();
            Settings.Tabs = normal.Select(t => t.PendingUrl ?? t.Url).Where(u => !string.IsNullOrEmpty(u)).ToArray();
            Settings.TabIndex = Math.Max(0, normal.IndexOf(current));
        }

        // ------------------------------------------------------------------ tabs

        private Tab NewTab(string url, bool incognito, bool select = true, Tab after = null)
        {
            var tab = new Tab { Incognito = incognito, PendingUrl = url, Url = url ?? "" };
            tab.Item.Tag = tab;
            tab.Item.Incognito = incognito;
            tab.Item.Title = incognito ? "Tab ẩn danh" : IsHome(url) ? "Trang chủ" : DisplayUrl(url ?? "");
            var at = after != null ? tabs.IndexOf(after) + 1 : tabs.Count;
            if (at <= 0) at = tabs.Count;
            tabs.Insert(at, tab);
            strip.Items.Insert(at, tab.Item);
            if (select) Select(tab);
            strip.Refresh2();
            return tab;
        }

        /// <summary>Create the tab's WebView2 once; later calls wait for the same start-up.</summary>
        private Task<bool> Init(Tab tab) => tab.Ready ?? (tab.Ready = InitCore(tab));

        private async Task<bool> InitCore(Tab tab)
        {
            var web = new WebView2 { Dock = DockStyle.Fill, DefaultBackgroundColor = Theme.Page, Visible = tab == current };
            tab.Web = web;
            content.Controls.Add(web);
            var options = env.CreateCoreWebView2ControllerOptions();
            options.ProfileName = tab.Incognito ? "incognito" : "main";
            options.IsInPrivateModeEnabled = tab.Incognito;
            try
            {
                await web.EnsureCoreWebView2Async(env, options);
            }
            catch
            {
                return false;
            }
            var core = web.CoreWebView2;
            core.Settings.IsStatusBarEnabled = true;
            core.Settings.AreDefaultContextMenusEnabled = true;
            core.Profile.PreferredColorScheme = Theme.Dark ? CoreWebView2PreferredColorScheme.Dark : CoreWebView2PreferredColorScheme.Light;
            core.SetVirtualHostNameToFolderMapping("tbrowser.home", Program.AssetsDir, CoreWebView2HostResourceAccessKind.Allow);
            if (Settings.AdBlock) tab.YouTubeScript = await core.AddScriptToExecuteOnDocumentCreatedAsync(youtubeScript);
            tab.MediaScript = await core.AddScriptToExecuteOnDocumentCreatedAsync(MediaScriptText());
            core.NavigationStarting += (s, e) =>
            {
                tab.Url = e.Uri;
                tab.Host = Uri.TryCreate(e.Uri, UriKind.Absolute, out var u) ? u.Host : null;
                LocalProxy.Allow(tab.Host);
                if (e.IsRedirected) return;
                tab.Blocked = 0;
                tab.Translated = false;
                tab.Item.Loading = true;
                if (tab == current) { progress.Set(0); UpdateChrome(); }
            };
            core.ContentLoading += (s, e) => { if (tab == current) progress.Set(0.55f); };
            core.DOMContentLoaded += async (s, e) =>
            {
                if (tab == current) progress.Set(0.85f);
                if (!Settings.AdBlock || IsHome(tab.Url)) return;
                var host = tab.Host;
                var script = await Task.Run(() => AdBlock.CosmeticScript(host));
                try { if (script != null) await core.ExecuteScriptAsync(script); }
                catch { }
            };
            core.SourceChanged += (s, e) =>
            {
                tab.Url = core.Source;
                tab.Host = Uri.TryCreate(core.Source, UriKind.Absolute, out var u) ? u.Host : null;
                if (tab == current) UpdateChrome();
            };
            core.HistoryChanged += (s, e) => { if (tab == current) UpdateChrome(); };
            core.NavigationCompleted += (s, e) =>
            {
                tab.Item.Loading = false;
                if (tab == current) { progress.Set(1f); UpdateChrome(); }
                strip.Refresh2();
            };
            core.DocumentTitleChanged += (s, e) =>
            {
                var title = core.DocumentTitle;
                tab.Item.Title = string.IsNullOrWhiteSpace(title) ? DisplayUrl(tab.Url) : title;
                if (IsHome(tab.Url)) tab.Item.Title = tab.Incognito ? "Tab ẩn danh" : "Trang chủ";
                if (tab == current) UpdateChrome(); else strip.Invalidate();
            };
            core.FaviconChanged += async (s, e) =>
            {
                try
                {
                    using (var stream = await core.GetFaviconAsync(CoreWebView2FaviconImageFormat.Png))
                    {
                        if (stream == null || stream.Length == 0) { tab.Item.Icon = null; }
                        else
                        {
                            var ms = new MemoryStream();
                            stream.CopyTo(ms);
                            ms.Position = 0;
                            using (var img = Image.FromStream(ms)) tab.Item.Icon = new Bitmap(img);
                        }
                    }
                }
                catch { tab.Item.Icon = null; }
                strip.Invalidate();
            };
            core.IsDocumentPlayingAudioChanged += (s, e) =>
            {
                tab.Item.Audio = core.IsDocumentPlayingAudio;
                strip.Invalidate();
            };
            core.NewWindowRequested += async (s, e) =>
            {
                // Pop-ups that open without a click are almost always ads.
                if (!e.IsUserInitiated && Settings.AdBlock) { e.Handled = true; return; }
                var deferral = e.GetDeferral();
                try
                {
                    var child = NewTab(null, tab.Incognito, true, tab);
                    child.PendingUrl = null;
                    if (await Init(child)) e.NewWindow = child.Core;
                    e.Handled = true;
                }
                finally { deferral.Complete(); }
            };
            core.WindowCloseRequested += (s, e) => CloseTab(tab);
            core.ContainsFullScreenElementChanged += (s, e) => SetFullscreen(core.ContainsFullScreenElement);
            core.WebMessageReceived += (s, e) => OnPageMessage(tab, e);
            core.ProcessFailed += (s, e) =>
            {
                if (e.ProcessFailedKind == CoreWebView2ProcessFailedKind.RenderProcessExited ||
                    e.ProcessFailedKind == CoreWebView2ProcessFailedKind.RenderProcessUnresponsive)
                    try { core.Reload(); } catch { }
            };
            return true;
        }

        private async void Select(Tab tab)
        {
            if (tab == null) return;
            var old = current;
            current = tab;
            strip.Selected = tab.Item;
            if (old != null && old != tab && old.Web != null)
            {
                old.Web.Visible = false;
                old.HiddenAt = DateTime.UtcNow;
                if (Settings.SaveRam && old.Core != null) old.Core.MemoryUsageTargetLevel = CoreWebView2MemoryUsageTargetLevel.Low;
            }
            progress.Hide2();
            UpdateChrome();
            if (!await Init(tab) || current != tab) return;
            tab.Web.Visible = true;
            tab.Web.BringToFront();
            tab.HiddenAt = DateTime.MaxValue;
            var core = tab.Core;
            if (core.IsSuspended) core.Resume();
            core.MemoryUsageTargetLevel = CoreWebView2MemoryUsageTargetLevel.Normal;
            if (tab.PendingUrl != null)
            {
                var url = tab.PendingUrl;
                tab.PendingUrl = null;
                core.Navigate(url);
            }
            if (IsHome(tab.Url) && !address.Box.Focused) address.Box.Focus();
            else tab.Web.Focus();
            UpdateChrome();
        }

        private void CloseTab(Tab tab)
        {
            var index = tabs.IndexOf(tab);
            if (index < 0) return;
            tabs.RemoveAt(index);
            strip.Items.Remove(tab.Item);
            if (tab.Web != null)
            {
                content.Controls.Remove(tab.Web);
                tab.Web.Dispose();
            }
            if (current == tab)
            {
                current = null;
                if (tabs.Count == 0) NewTab(Home, false);
                else Select(tabs[Math.Min(index, tabs.Count - 1)]);
            }
            strip.Refresh2();
        }

        /// <summary>Suspend tabs hidden for 2+ minutes that are not playing sound.</summary>
        private async void SaveMemory()
        {
            if (!Settings.SaveRam) return;
            foreach (var t in tabs.ToList())
            {
                if (t == current || t.Core == null || t.Core.IsSuspended || t.Core.IsDocumentPlayingAudio) continue;
                if (DateTime.UtcNow - t.HiddenAt < TimeSpan.FromMinutes(2)) continue;
                try { await t.Core.TrySuspendAsync(); } catch { }
            }
        }

        private void Navigate(string url)
        {
            var tab = current;
            if (tab == null) return;
            if (tab.Core == null) { tab.PendingUrl = url; tab.Url = url; return; }
            tab.Core.Navigate(url);
        }

        /// <summary>YouTube serves ads from its own servers: a page script removes them (assets/youtube-ads.js).</summary>
        private async void SyncYouTubeScripts()
        {
            foreach (var t in tabs.ToList())
            {
                var core = t.Core;
                if (core == null) continue;
                try
                {
                    if (Settings.AdBlock && t.YouTubeScript == null)
                        t.YouTubeScript = await core.AddScriptToExecuteOnDocumentCreatedAsync(youtubeScript);
                    else if (!Settings.AdBlock && t.YouTubeScript != null)
                    {
                        core.RemoveScriptToExecuteOnDocumentCreated(t.YouTubeScript);
                        t.YouTubeScript = null;
                    }
                }
                catch { }
            }
        }

        /// <summary>Count hosts the proxy blocked; shown on the current tab, batched to one UI update.</summary>
        private void OnBlocked(string host)
        {
            System.Threading.Interlocked.Increment(ref blockedPending);
            if (System.Threading.Interlocked.Exchange(ref blockedPosted, 1) == 1 || !IsHandleCreated) return;
            BeginInvoke((Action)(() =>
            {
                System.Threading.Interlocked.Exchange(ref blockedPosted, 0);
                var n = System.Threading.Interlocked.Exchange(ref blockedPending, 0);
                if (current == null) return;
                current.Blocked += n;
                address.SetBlocked(Settings.AdBlock ? current.Blocked : 0);
            }));
        }

        // ------------------------------------------------------------------ full screen video

        private void SetFullscreen(bool on)
        {
            if (on == fullscreen) return;
            fullscreen = on;
            SuspendLayout();
            if (on)
            {
                stateBeforeFullscreen = WindowState;
                strip.Visible = toolbar.Visible = progress.Visible = false;
                FormBorderStyle = FormBorderStyle.None;
                if (WindowState == FormWindowState.Maximized) WindowState = FormWindowState.Normal;
                WindowState = FormWindowState.Maximized;
            }
            else
            {
                FormBorderStyle = FormBorderStyle.Sizable;
                WindowState = stateBeforeFullscreen;
                strip.Visible = toolbar.Visible = progress.Visible = true;
                Theme.TitleBar(Handle);
            }
            ResumeLayout();
        }

        // ------------------------------------------------------------------ translation

        private async void TranslatePage()
        {
            var tab = current;
            if (tab?.Core == null || IsHome(tab.Url)) return;
            if (tab.Translated)
            {
                tab.Translated = false;
                await tab.Core.ExecuteScriptAsync("window.__tbTrRestore&&window.__tbTrRestore()");
            }
            else
            {
                tab.Translated = true;
                await tab.Core.ExecuteScriptAsync(translateScript + "\n;window.__tbTranslate()");
            }
            UpdateChrome();
        }

        private void OnPageMessage(Tab tab, CoreWebView2WebMessageReceivedEventArgs e)
        {
            string text;
            try { text = e.TryGetWebMessageAsString(); } catch { return; }
            if (!(Json.Parse(text) is Dictionary<string, object> msg) || !msg.TryGetValue("k", out var k)) return;
            if ((string)k == "sleepDone")
            {
                if (sleepAtEnd) SleepFinished();
                return;
            }
            if ((string)k != "tr") return;
            var id = Convert.ToInt32(msg["id"]);
            var list = (Json.Parse((string)msg["json"]) as object[])?.Select(o => o as string ?? "").ToList();
            if (list == null) return;
            Task.Run(() =>
            {
                var vi = Translator.ToVietnamese(list);
                if (vi == null) return;
                BeginInvoke((Action)(async () =>
                {
                    try { if (tab.Core != null) await tab.Core.ExecuteScriptAsync($"window.__tbTrApply&&window.__tbTrApply({id},{Json.Write(vi)})"); } catch { }
                }));
            });
        }

        // ------------------------------------------------------------------ videos: autoplay, sleep timer

        private string mediaScript;
        private string MediaScriptText() => "window.__tbNoAuto=" + (Settings.NoAutoplay ? "true" : "false") + ";\n" + mediaScript;

        private async void SetNoAutoplay(bool on)
        {
            Settings.NoAutoplay = on;
            foreach (var t in tabs.ToList())
            {
                var core = t.Core;
                if (core == null) continue;
                try
                {
                    if (t.MediaScript != null) core.RemoveScriptToExecuteOnDocumentCreated(t.MediaScript);
                    t.MediaScript = await core.AddScriptToExecuteOnDocumentCreatedAsync(MediaScriptText());
                    await core.ExecuteScriptAsync($"window.__tbNoAutoplay&&window.__tbNoAutoplay({(on ? "true" : "false")})");
                }
                catch { }
            }
        }

        private readonly Timer sleepTimer = new Timer();
        private DateTime sleepAt = DateTime.MinValue;
        private bool sleepAtEnd;

        private string SleepLabel()
        {
            if (sleepAtEnd) return "khi hết video này";
            if (sleepAt == DateTime.MinValue) return null;
            var left = Math.Max(1, (int)Math.Ceiling((sleepAt - DateTime.Now).TotalMinutes));
            return $"còn {left} phút";
        }

        private async void RunEverywhere(string js)
        {
            foreach (var t in tabs.ToList())
            {
                try { if (t.Core != null) await t.Core.ExecuteScriptAsync(js); } catch { }
            }
        }

        private void CancelSleep()
        {
            sleepTimer.Stop();
            if (sleepAtEnd) RunEverywhere("window.__tbStopAtEnd&&window.__tbStopAtEnd(false)");
            sleepAt = DateTime.MinValue;
            sleepAtEnd = false;
        }

        private void StartSleep(int minutes)
        {
            CancelSleep();
            if (minutes < 0)
            {
                sleepAtEnd = true;
                RunEverywhere("window.__tbStopAtEnd&&window.__tbStopAtEnd(true)");
                return;
            }
            sleepAt = DateTime.Now.AddMinutes(minutes);
            sleepTimer.Interval = minutes * 60_000;
            sleepTimer.Start();
        }

        /// <summary>Time is up: every video and sound in every tab stops.</summary>
        private void SleepFinished()
        {
            sleepTimer.Stop();
            sleepAt = DateTime.MinValue;
            sleepAtEnd = false;
            RunEverywhere("window.__tbStopAtEnd&&window.__tbStopAtEnd(false);window.__tbPauseAll&&window.__tbPauseAll()");
        }

        // ------------------------------------------------------------------ menu

        private void ShowMenu()
        {
            var m = new ContextMenuStrip { Renderer = new MenuRenderer(), Font = Theme.Ui, ShowImageMargin = true, Padding = new Padding(Theme.D(4)) };
            ToolStripMenuItem Item(string text, string keys, Action act, bool? check = null)
            {
                var it = new ToolStripMenuItem(text) { ShortcutKeyDisplayString = keys, Padding = new Padding(0, Theme.D(4), 0, Theme.D(4)) };
                if (check.HasValue) it.Checked = check.Value;
                it.Click += (s, e) => act();
                return it;
            }
            var tab = current;
            m.Items.Add(Item("Tab mới", "Ctrl+T", () => NewTab(Home, false)));
            m.Items.Add(Item("Tab ẩn danh", "Ctrl+Shift+N", () => NewTab(Home, true)));
            m.Items.Add(new ToolStripSeparator());
            m.Items.Add(Item(tab?.Translated == true ? "Xem bản gốc" : "Dịch trang sang tiếng Việt", "", TranslatePage));
            m.Items.Add(Item("Tải xuống", "Ctrl+J", () => current?.Core?.OpenDefaultDownloadDialog()));
            m.Items.Add(Item("In trang…", "Ctrl+P", () => current?.Core?.ShowPrintUI(CoreWebView2PrintDialogKind.Browser)));
            m.Items.Add(new ToolStripSeparator());
            m.Items.Add(Item("Chặn quảng cáo" + (AdBlock.Count > 0 ? $"  ({AdBlock.Count / 1000}k tên miền)" : ""), "", () =>
            {
                Settings.AdBlock = !Settings.AdBlock;
                SyncYouTubeScripts();
                if (Settings.AdBlock && !LocalProxy.Running) AskRestart("Chặn quảng cáo");
                else current?.Core?.Reload();
            }, Settings.AdBlock));
            m.Items.Add(Item("Chống chặn web (DNS bảo mật + tách gói)", "", () =>
            {
                Settings.Bypass = !Settings.Bypass;
                if (Settings.Bypass && !LocalProxy.Running) AskRestart("Chống chặn web");
                else current?.Core?.Reload();
            }, Settings.Bypass));
            m.Items.Add(Item("Tiết kiệm RAM (cho tab không dùng ngủ)", "", () => Settings.SaveRam = !Settings.SaveRam, Settings.SaveRam));
            m.Items.Add(Item("Chặn video tự phát (chỉ phát khi bấm)", "", () => SetNoAutoplay(!Settings.NoAutoplay), Settings.NoAutoplay));
            var label = SleepLabel();
            var sleepMenu = new ToolStripMenuItem("Hẹn giờ dừng phát" + (label != null ? $" ({label})" : "")) { Padding = new Padding(0, Theme.D(4), 0, Theme.D(4)), Checked = label != null };
            sleepMenu.DropDown.Renderer = new MenuRenderer();
            sleepMenu.DropDownItems.Add(Item("Khi hết video này", "", () => StartSleep(-1), sleepAtEnd));
            foreach (var minutes in new[] { 15, 30, 45, 60, 90, 120 })
                sleepMenu.DropDownItems.Add(Item($"Sau {minutes} phút", "", () => StartSleep(minutes)));
            if (label != null) sleepMenu.DropDownItems.Add(Item("Tắt hẹn giờ", "", CancelSleep));
            m.Items.Add(sleepMenu);
            var themeMenu = new ToolStripMenuItem("Giao diện") { Padding = new Padding(0, Theme.D(4), 0, Theme.D(4)) };
            themeMenu.DropDown.Renderer = new MenuRenderer();
            themeMenu.DropDownItems.Add(Item("Theo Windows", "", () => SetTheme(""), Settings.Theme == ""));
            themeMenu.DropDownItems.Add(Item("Sáng", "", () => SetTheme("light"), Settings.Theme == "light"));
            themeMenu.DropDownItems.Add(Item("Tối", "", () => SetTheme("dark"), Settings.Theme == "dark"));
            m.Items.Add(themeMenu);
            m.Items.Add(new ToolStripSeparator());
            m.Items.Add(Item("Xóa dữ liệu duyệt web…", "", ClearData));
            m.Items.Add(Item("Kiểm tra cập nhật", "", () => Updates.Check(this, true)));
            m.Items.Add(Item($"Giới thiệu TBrowser {Program.Version}", "", () =>
                MessageBox.Show(this, $"TBrowser {Program.Version}\nTrình duyệt nhẹ của Tiền: chặn quảng cáo, chống chặn web, tab ẩn danh, dịch trang, tiết kiệm RAM.\n\nDùng Microsoft Edge WebView2.", "TBrowser")));
            m.Show(menu, new Point(menu.Width - m.PreferredSize.Width, menu.Height));
        }

        private void SetTheme(string value)
        {
            Settings.Theme = value;
            using (var g = CreateGraphics()) Theme.Init(g.DpiX / 96f);
            ApplyTheme();
            foreach (var t in tabs)
            {
                if (t.Core != null) t.Core.Profile.PreferredColorScheme = Theme.Dark ? CoreWebView2PreferredColorScheme.Dark : CoreWebView2PreferredColorScheme.Light;
                if (t.Web != null) t.Web.DefaultBackgroundColor = Theme.Page;
            }
            UpdateChrome();
        }

        private void AskRestart(string what)
        {
            if (MessageBox.Show(this, $"Cần mở lại TBrowser để áp dụng \"{what}\". Mở lại ngay?", "TBrowser", MessageBoxButtons.YesNo) == DialogResult.Yes)
            {
                SaveSession();
                System.Diagnostics.Process.Start(Application.ExecutablePath, "--restart=" + System.Diagnostics.Process.GetCurrentProcess().Id);
                Close();
            }
        }

        private async void ClearData()
        {
            if (MessageBox.Show(this, "Xóa lịch sử, cookie (sẽ phải đăng nhập lại), bộ nhớ đệm và dữ liệu trang web?", "Xóa dữ liệu duyệt web",
                    MessageBoxButtons.OKCancel, MessageBoxIcon.Question) != DialogResult.OK) return;
            var profile = tabs.FirstOrDefault(t => !t.Incognito && t.Core != null)?.Core?.Profile;
            if (profile != null) await profile.ClearBrowsingDataAsync();
            MessageBox.Show(this, "Đã xóa dữ liệu duyệt web.", "TBrowser");
        }

        // ------------------------------------------------------------------ keyboard

        protected override bool ProcessCmdKey(ref Message msg, Keys keyData)
        {
            switch (keyData)
            {
                case Keys.Control | Keys.T: NewTab(Home, false); return true;
                case Keys.Control | Keys.Shift | Keys.N: NewTab(Home, true); return true;
                case Keys.Control | Keys.W: case Keys.Control | Keys.F4: if (current != null) CloseTab(current); return true;
                case Keys.Control | Keys.L: case Keys.Alt | Keys.D: case Keys.F6: address.Box.Focus(); address.Box.SelectAll(); return true;
                case Keys.F5: case Keys.Control | Keys.R: current?.Core?.Reload(); return true;
                case Keys.Alt | Keys.Left: if (current?.Core?.CanGoBack == true) current.Core.GoBack(); return true;
                case Keys.Alt | Keys.Right: if (current?.Core?.CanGoForward == true) current.Core.GoForward(); return true;
                case Keys.Alt | Keys.Home: Navigate(Home); return true;
                case Keys.Control | Keys.J: current?.Core?.OpenDefaultDownloadDialog(); return true;
                case Keys.Control | Keys.Tab: SwitchTab(1); return true;
                case Keys.Control | Keys.Shift | Keys.Tab: SwitchTab(-1); return true;
            }
            var digit = keyData & ~Keys.Control;
            if ((keyData & Keys.Control) == Keys.Control && digit >= Keys.D1 && digit <= Keys.D9 && (keyData & (Keys.Shift | Keys.Alt)) == 0)
            {
                var n = digit - Keys.D1;
                if (tabs.Count > 0) Select(digit == Keys.D9 ? tabs[tabs.Count - 1] : tabs[Math.Min(n, tabs.Count - 1)]);
                return true;
            }
            return base.ProcessCmdKey(ref msg, keyData);
        }

        private void SwitchTab(int step)
        {
            if (tabs.Count < 2 || current == null) return;
            var i = (tabs.IndexOf(current) + step + tabs.Count) % tabs.Count;
            Select(tabs[i]);
        }
    }
}
