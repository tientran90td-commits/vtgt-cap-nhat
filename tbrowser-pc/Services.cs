using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.IO;
using System.Linq;
using System.Net;
using System.Net.Http;
using System.Net.Sockets;
using System.Reflection;
using System.Text;
using System.Threading;
using System.Threading.Tasks;
using System.Web.Script.Serialization;
using System.Drawing;
using System.Windows.Forms;

namespace TBrowser
{
    /// <summary>Settings in %LocalAppData%\TBrowser\settings.ini (key=value).</summary>
    internal static class Settings
    {
        private static readonly string FilePath = Path.Combine(Program.DataDir, "settings.ini");
        private static readonly Dictionary<string, string> Values = Load();

        private static Dictionary<string, string> Load()
        {
            var d = new Dictionary<string, string>();
            try
            {
                foreach (var line in File.ReadAllLines(FilePath))
                {
                    var i = line.IndexOf('=');
                    if (i > 0) d[line.Substring(0, i)] = line.Substring(i + 1);
                }
            }
            catch { }
            return d;
        }

        private static void Save()
        {
            try
            {
                Directory.CreateDirectory(Program.DataDir);
                File.WriteAllLines(FilePath, Values.Select(kv => kv.Key + "=" + kv.Value.Replace("\r", "").Replace("\n", " ")));
            }
            catch { }
        }

        private static bool Bool(string key, bool def) => Values.TryGetValue(key, out var v) ? v == "1" : def;
        private static void SetBool(string key, bool value) { Values[key] = value ? "1" : "0"; Save(); }

        public static bool AdBlock { get => Bool("adblock", true); set => SetBool("adblock", value); }
        public static bool Bypass { get => Bool("bypass", true); set => SetBool("bypass", value); }
        public static bool SaveRam { get => Bool("save_ram", true); set => SetBool("save_ram", value); }
        /// <summary>Videos play only after a click on the page.</summary>
        public static bool NoAutoplay { get => Bool("no_autoplay", false); set => SetBool("no_autoplay", value); }
        /// <summary>"light", "dark" or "" to follow Windows.</summary>
        public static string Theme { get => Values.TryGetValue("theme", out var v) ? v : ""; set { Values["theme"] = value; Save(); } }
        public static string SkippedVersion { get => Values.TryGetValue("skip", out var v) ? v : ""; set { Values["skip"] = value; Save(); } }
        public static string[] Tabs
        {
            get => Values.TryGetValue("tabs", out var v) && v.Length > 0 ? v.Split('\t') : new string[0];
            set { Values["tabs"] = string.Join("\t", value); Save(); }
        }
        public static int TabIndex
        {
            get => Values.TryGetValue("tab_index", out var v) && int.TryParse(v, out var i) ? i : 0;
            set { Values["tab_index"] = value.ToString(); Save(); }
        }
        public static Rectangle? Bounds
        {
            get
            {
                if (!Values.TryGetValue("bounds", out var v)) return null;
                var p = v.Split(',').Select(x => int.TryParse(x, out var n) ? n : -1).ToArray();
                return p.Length == 4 && p[2] > 200 && p[3] > 200 ? new Rectangle(p[0], p[1], p[2], p[3]) : (Rectangle?)null;
            }
            set { if (value.HasValue) { var r = value.Value; Values["bounds"] = $"{r.X},{r.Y},{r.Width},{r.Height}"; Save(); } }
        }
        public static bool Maximized { get => Bool("maximized", false); set => SetBool("maximized", value); }
    }

    internal static class Json
    {
        private static readonly JavaScriptSerializer Serializer = new JavaScriptSerializer { MaxJsonLength = int.MaxValue };
        public static object Parse(string s) => Serializer.DeserializeObject(s);
        public static string Write(object o) => Serializer.Serialize(o);
    }

    /// <summary>Host-based ad and tracker blocking with StevenBlack's hosts list (MIT).</summary>
    internal static class AdBlock
    {
        private static HashSet<string> hosts = new HashSet<string>();
        public static int Count => hosts.Count;

        public static void Load()
        {
            Task.Run(() =>
            {
                var set = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
                try
                {
                    foreach (var raw in File.ReadLines(Path.Combine(Program.AssetsDir, "hosts.txt")))
                    {
                        var hash = raw.IndexOf('#');
                        var line = (hash >= 0 ? raw.Substring(0, hash) : raw).Trim();
                        if (line.Length == 0) continue;
                        var parts = line.Split(new[] { ' ', '\t' }, StringSplitOptions.RemoveEmptyEntries);
                        if (parts.Length < 2 || (parts[0] != "0.0.0.0" && parts[0] != "127.0.0.1")) continue;
                        var host = parts[1];
                        if (host == "localhost" || host == "0.0.0.0" || !host.Contains('.')) continue;
                        set.Add(host);
                    }
                }
                catch { }
                hosts = set;
                LoadCosmetic();
            });
        }

        // ---- element hiding (EasyList + ABPVN rules, see tbrowser/filters/build_filters.py)

        private static List<string> generic = new List<string>();
        private static string genericJson = "[]";
        private static Dictionary<string, List<string>> siteHide = new Dictionary<string, List<string>>();
        private static Dictionary<string, HashSet<string>> siteKeep = new Dictionary<string, HashSet<string>>();
        private static readonly Dictionary<string, string> Scripts = new Dictionary<string, string>();

        private const string Template =
            "(function(g,s){if(window.__tbcos)return;window.__tbcos=1;var e=document.createElement('style');e.id='__tbcos';" +
            "(document.head||document.documentElement).appendChild(e);var sh=e.sheet;" +
            "function add(l){try{sh.insertRule(l.join(',')+'{display:none!important}',sh.cssRules.length);return 1}catch(x){return 0}}" +
            "function all(a){for(var i=0;i<a.length;i+=300){var c=a.slice(i,i+300);if(!add(c))for(var j=0;j<c.length;j++)add([c[j]])}}" +
            "all(s);all(g)})(";

        private static void LoadCosmetic()
        {
            var gen = new List<string>();
            var hide = new Dictionary<string, List<string>>(StringComparer.OrdinalIgnoreCase);
            var keep = new Dictionary<string, HashSet<string>>(StringComparer.OrdinalIgnoreCase);
            try
            {
                foreach (var line in File.ReadLines(Path.Combine(Program.AssetsDir, "cosmetic.txt")))
                {
                    if (line.StartsWith("##")) { gen.Add(line.Substring(2)); continue; }
                    var exc = line.IndexOf("#@#", StringComparison.Ordinal);
                    var at = exc >= 0 ? exc : line.IndexOf("##", StringComparison.Ordinal);
                    if (at <= 0) continue;
                    var selector = line.Substring(at + (exc >= 0 ? 3 : 2));
                    foreach (var domain in line.Substring(0, at).Split(','))
                    {
                        if (exc >= 0)
                        {
                            if (!keep.TryGetValue(domain, out var set)) keep[domain] = set = new HashSet<string>();
                            set.Add(selector);
                        }
                        else
                        {
                            if (!hide.TryGetValue(domain, out var list)) hide[domain] = list = new List<string>();
                            list.Add(selector);
                        }
                    }
                }
            }
            catch { }
            generic = gen;
            genericJson = Json.Write(gen);
            siteHide = hide;
            siteKeep = keep;
            lock (Scripts) Scripts.Clear();
        }

        /// <summary>Script that hides ad elements on a page of this host.</summary>
        public static string CosmeticScript(string host)
        {
            if (string.IsNullOrEmpty(host)) return null;
            lock (Scripts) if (Scripts.TryGetValue(host, out var cached)) return cached;
            var add = new List<string>();
            var skip = new HashSet<string>();
            var h = host.ToLowerInvariant();
            while (true)
            {
                if (siteHide.TryGetValue(h, out var list)) add.AddRange(list);
                if (siteKeep.TryGetValue(h, out var set)) skip.UnionWith(set);
                var dot = h.IndexOf('.');
                if (dot < 0 || dot == h.LastIndexOf('.')) break;
                h = h.Substring(dot + 1);
            }
            string gen = skip.Contains("*") ? "[]" : skip.Count == 0 ? genericJson : Json.Write(generic.Where(x => !skip.Contains(x)).ToList());
            var script = Template + gen + "," + Json.Write(add.Where(x => !skip.Contains(x)).ToList()) + ")";
            lock (Scripts)
            {
                if (Scripts.Count > 64) Scripts.Clear();
                Scripts[host] = script;
            }
            return script;
        }

        public static bool IsBlocked(string host)
        {
            var list = hosts;
            if (string.IsNullOrEmpty(host) || list.Count == 0) return false;
            var h = host;
            while (true)
            {
                if (list.Contains(h)) return true;
                var dot = h.IndexOf('.');
                if (dot < 0 || dot == h.LastIndexOf('.')) return false;
                h = h.Substring(dot + 1);
            }
        }
    }

    /// <summary>
    /// Local proxy the browser sends all traffic through. It blocks ad and tracker hosts here, in
    /// the network path (no per-request call into the window, so pages are not slowed down), and,
    /// when "Chống chặn web" is on, resolves names with DNS-over-HTTPS and splits the TLS
    /// ClientHello inside the site name, so filters that act on DNS or on the name in the
    /// handshake (ERR_CONNECTION_RESET) do not see it. Fully asynchronous: an open connection holds
    /// no thread.
    /// </summary>
    internal static class LocalProxy
    {
        public static int Port { get; private set; }
        public static bool Running => listener != null;
        /// <summary>Raised on a worker thread with the blocked host name.</summary>
        public static event Action<string> Blocked;

        private static TcpListener listener;
        private static HttpClient doh;
        private static readonly Dictionary<string, Tuple<DateTime, IPAddress[]>> Cache = new Dictionary<string, Tuple<DateTime, IPAddress[]>>(StringComparer.OrdinalIgnoreCase);
        private static readonly Dictionary<string, Task<IPAddress[]>> InFlight = new Dictionary<string, Task<IPAddress[]>>(StringComparer.OrdinalIgnoreCase);
        private static readonly HashSet<string> Allowed = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
        private static readonly byte[] Ok = Encoding.ASCII.GetBytes("HTTP/1.1 200 Connection Established\r\n\r\n");
        private static readonly byte[] Forbidden = Encoding.ASCII.GetBytes("HTTP/1.1 403 Forbidden\r\nContent-Length: 0\r\nConnection: close\r\n\r\n");
        private static readonly byte[] BadGateway = Encoding.ASCII.GetBytes("HTTP/1.1 502 Bad Gateway\r\nContent-Length: 0\r\nConnection: close\r\n\r\n");

        public static int Start()
        {
            if (listener != null) return Port;
            ServicePointManager.SecurityProtocol |= SecurityProtocolType.Tls12;
            ServicePointManager.DefaultConnectionLimit = 64;
            ThreadPool.SetMinThreads(Math.Max(16, Environment.ProcessorCount * 2), 16);
            // UseProxy = false: no slow proxy auto-detection before the first DNS query.
            doh = new HttpClient(new HttpClientHandler { UseProxy = false }) { Timeout = TimeSpan.FromSeconds(4) };
            listener = new TcpListener(IPAddress.Loopback, 0);
            listener.Start(256);
            Port = ((IPEndPoint)listener.LocalEndpoint).Port;
            Task.Run(AcceptLoop);
            if (Settings.Bypass) Task.Run(() => Resolve("www.google.com")); // open the DoH connection early
            return Port;
        }

        /// <summary>
        /// Big services that are never blocked go straight through with Windows DNS: it is cached
        /// and points at nearby servers (DoH answers often point abroad, so videos start slowly).
        /// </summary>
        private static readonly HashSet<string> Direct = new HashSet<string>(StringComparer.OrdinalIgnoreCase)
        {
            "youtube.com", "googlevideo.com", "ytimg.com", "ggpht.com", "youtu.be", "youtube-nocookie.com",
            "google.com", "google.com.vn", "gstatic.com", "googleapis.com", "googleusercontent.com", "gvt1.com", "gvt2.com",
            "googlesyndication.com", "doubleclick.net", "facebook.com", "fbcdn.net", "messenger.com", "instagram.com",
            "cdninstagram.com", "tiktok.com", "tiktokcdn.com", "tiktokv.com", "tiktokcdn-us.com", "byteoversea.com",
            "ibytedtos.com", "zalo.me", "zaloapp.com", "zadn.vn", "microsoft.com", "live.com", "bing.com", "msn.com",
            "apple.com", "icloud.com", "github.com", "githubusercontent.com", "shopee.vn", "susercontent.com",
            "lazada.vn", "netflix.com", "nflxvideo.net", "spotify.com", "scdn.co", "x.com", "twimg.com", "twitter.com",
            "discord.com", "discordapp.com", "discordapp.net", "cloudflare.com", "akamaihd.net", "akamaized.net",
            "windowsupdate.com", "msedge.net", "azureedge.net",
        };

        private static bool IsDirect(string host)
        {
            var h = host;
            while (true)
            {
                if (Direct.Contains(h)) return true;
                var dot = h.IndexOf('.');
                if (dot < 0) return false;
                h = h.Substring(dot + 1);
            }
        }

        /// <summary>The site the user is opening is never blocked, even if it is on the list.</summary>
        public static void Allow(string host)
        {
            if (string.IsNullOrEmpty(host)) return;
            lock (Allowed) Allowed.Add(host);
        }

        private static async Task AcceptLoop()
        {
            while (true)
            {
                TcpClient client;
                try { client = await listener.AcceptTcpClientAsync().ConfigureAwait(false); }
                catch { return; }
                _ = Handle(client);
            }
        }

        private static async Task Handle(TcpClient client)
        {
            TcpClient upstream = null;
            try
            {
                client.NoDelay = true;
                var cs = client.GetStream();
                var head = await ReadHead(cs).ConfigureAwait(false);
                if (head.Buffer == null) return;
                var text = Encoding.ASCII.GetString(head.Buffer, 0, head.Length);
                var first = text.Substring(0, text.IndexOf("\r\n", StringComparison.Ordinal));
                var parts = first.Split(' ');
                if (parts.Length < 3) return;
                var connect = parts[0].Equals("CONNECT", StringComparison.OrdinalIgnoreCase);
                string host;
                int port;
                Uri uri = null;
                if (connect)
                {
                    var colon = parts[1].LastIndexOf(':');
                    host = parts[1].Substring(0, colon).Trim('[', ']');
                    port = int.Parse(parts[1].Substring(colon + 1));
                }
                else
                {
                    uri = new Uri(parts[1]);
                    host = uri.Host;
                    port = uri.Port;
                }

                if (Settings.AdBlock && AdBlock.IsBlocked(host))
                {
                    bool allowed;
                    lock (Allowed) allowed = Allowed.Contains(host);
                    if (!allowed)
                    {
                        await cs.WriteAsync(Forbidden, 0, Forbidden.Length).ConfigureAwait(false);
                        Blocked?.Invoke(host);
                        return;
                    }
                }

                var bypass = Settings.Bypass && !IsDirect(host);
                try { upstream = await Connect(host, port, bypass).ConfigureAwait(false); }
                catch
                {
                    await cs.WriteAsync(BadGateway, 0, BadGateway.Length).ConfigureAwait(false);
                    return;
                }
                var us = upstream.GetStream();
                if (connect)
                {
                    await cs.WriteAsync(Ok, 0, Ok.Length).ConfigureAwait(false);
                    var hello = new byte[16 * 1024 + 5];
                    var n = await cs.ReadAsync(hello, 0, hello.Length).ConfigureAwait(false);
                    if (n <= 0) return;
                    // Read the whole first TLS record (large ClientHellos can arrive in pieces).
                    if (bypass && n >= 5 && hello[0] == 0x16)
                    {
                        var need = Math.Min(hello.Length, 5 + ((hello[3] << 8) | hello[4]));
                        while (n < need)
                        {
                            var m = await cs.ReadAsync(hello, n, need - n).ConfigureAwait(false);
                            if (m <= 0) break;
                            n += m;
                        }
                    }
                    if (bypass) await WriteSplitHello(us, hello, n, host).ConfigureAwait(false);
                    else await us.WriteAsync(hello, 0, n).ConfigureAwait(false);
                }
                else
                {
                    var lines = text.Substring(0, head.Length).Split(new[] { "\r\n" }, StringSplitOptions.None).Skip(1)
                        .Where(l => l.Length > 0 && !l.StartsWith("Proxy-", StringComparison.OrdinalIgnoreCase) && !l.StartsWith("Connection:", StringComparison.OrdinalIgnoreCase));
                    var request = parts[0] + " " + uri.PathAndQuery + " " + parts[2] + "\r\n" + string.Join("\r\n", lines) + "\r\nConnection: close\r\n\r\n";
                    var bytes = Encoding.ASCII.GetBytes(request);
                    var cut = bypass ? request.IndexOf("Host:", StringComparison.OrdinalIgnoreCase) : -1;
                    if (cut > 0)
                    {
                        await us.WriteAsync(bytes, 0, cut + 2).ConfigureAwait(false);
                        await us.WriteAsync(bytes, cut + 2, bytes.Length - cut - 2).ConfigureAwait(false);
                    }
                    else await us.WriteAsync(bytes, 0, bytes.Length).ConfigureAwait(false);
                    if (head.Total > head.Length) // request body bytes already read
                        await us.WriteAsync(head.Buffer, head.Length, head.Total - head.Length).ConfigureAwait(false);
                }

                var up = Pump(cs, us, upstream);
                var down = Pump(us, cs, client);
                var done = await Task.WhenAny(up, down).ConfigureAwait(false);
                await Task.WhenAny(done == up ? down : up, Task.Delay(30_000)).ConfigureAwait(false);
            }
            catch { }
            finally
            {
                try { upstream?.Close(); } catch { }
                try { client.Close(); } catch { }
            }
        }

        private struct Head { public byte[] Buffer; public int Length, Total; }

        private static async Task<Head> ReadHead(NetworkStream s)
        {
            var buf = new byte[16 * 1024];
            int total = 0;
            while (total < buf.Length)
            {
                var n = await s.ReadAsync(buf, total, buf.Length - total).ConfigureAwait(false);
                if (n <= 0) return default;
                var from = Math.Max(0, total - 3);
                total += n;
                for (int i = from; i + 3 < total; i++)
                    if (buf[i] == '\r' && buf[i + 1] == '\n' && buf[i + 2] == '\r' && buf[i + 3] == '\n')
                        return new Head { Buffer = buf, Length = i + 4, Total = total };
            }
            return default;
        }

        private static async Task Pump(NetworkStream from, NetworkStream to, TcpClient toClient)
        {
            try { await from.CopyToAsync(to, 64 * 1024).ConfigureAwait(false); } catch { }
            try { toClient.Client.Shutdown(SocketShutdown.Send); } catch { }
        }

        private static async Task<TcpClient> Connect(string host, int port, bool secureDns)
        {
            IPAddress[] addresses;
            if (IPAddress.TryParse(host, out var ip)) addresses = new[] { ip };
            else if (secureDns) addresses = await Resolve(host).ConfigureAwait(false);
            else addresses = await Dns.GetHostAddressesAsync(host).ConfigureAwait(false);
            // IPv4 first: a missing IPv6 route can otherwise stall each connection.
            foreach (var address in addresses.OrderBy(a => a.AddressFamily == AddressFamily.InterNetwork ? 0 : 1).Take(3))
            {
                var c = new TcpClient(address.AddressFamily) { NoDelay = true };
                var task = c.ConnectAsync(address, port);
                if (await Task.WhenAny(task, Task.Delay(6000)).ConfigureAwait(false) == task && task.Status == TaskStatus.RanToCompletion)
                    return c;
                c.Close();
            }
            throw new IOException("cannot connect to " + host);
        }

        /// <summary>DNS-over-HTTPS (Cloudflare and Google asked at once), cached, falls back to Windows DNS.</summary>
        public static Task<IPAddress[]> Resolve(string host)
        {
            lock (Cache)
            {
                if (Cache.TryGetValue(host, out var c) && DateTime.UtcNow - c.Item1 < TimeSpan.FromMinutes(30)) return Task.FromResult(c.Item2);
                if (InFlight.TryGetValue(host, out var pending)) return pending;
                var t = ResolveNow(host);
                if (!t.IsCompleted) InFlight[host] = t;
                return t;
            }
        }

        private static async Task<IPAddress[]> ResolveNow(string host)
        {
            try
            {
                using (var cts = new CancellationTokenSource(2500))
                {
                    var queries = new List<Task<IPAddress[]>>
                    {
                        Query("https://1.1.1.1/dns-query?name=", host, cts.Token),
                        Query("https://8.8.8.8/resolve?name=", host, cts.Token),
                    };
                    while (queries.Count > 0)
                    {
                        var done = await Task.WhenAny(queries).ConfigureAwait(false);
                        queries.Remove(done);
                        if (done.Status == TaskStatus.RanToCompletion && done.Result != null && done.Result.Length > 0)
                        {
                            cts.Cancel();
                            lock (Cache) Cache[host] = Tuple.Create(DateTime.UtcNow, done.Result);
                            return done.Result;
                        }
                    }
                }
            }
            catch { }
            finally
            {
                lock (Cache) InFlight.Remove(host);
            }
            return await Dns.GetHostAddressesAsync(host).ConfigureAwait(false);
        }

        private static async Task<IPAddress[]> Query(string endpoint, string host, CancellationToken token)
        {
            var req = new HttpRequestMessage(HttpMethod.Get, endpoint + Uri.EscapeDataString(host) + "&type=A");
            req.Headers.Add("Accept", "application/dns-json");
            using (var res = await doh.SendAsync(req, token).ConfigureAwait(false))
            {
                var text = await res.Content.ReadAsStringAsync().ConfigureAwait(false);
                var root = Json.Parse(text) as Dictionary<string, object>;
                if (root == null || !root.TryGetValue("Answer", out var answers) || !(answers is object[] arr)) return null;
                return arr.OfType<Dictionary<string, object>>()
                    .Where(a => Convert.ToInt32(a["type"]) == 1)
                    .Select(a => IPAddress.TryParse(a["data"] as string, out var x) ? x : null)
                    .Where(x => x != null).ToArray();
            }
        }

        private static async Task WriteSplitHello(NetworkStream o, byte[] data, int n, string host)
        {
            int len = n > 5 && data[0] == 0x16 ? (data[3] << 8) | data[4] : 0;
            if (len < 8 || len + 5 > n) { await o.WriteAsync(data, 0, n).ConfigureAwait(false); return; }
            var payload = new byte[len];
            Buffer.BlockCopy(data, 5, payload, 0, len);
            var name = Encoding.ASCII.GetBytes(host);
            int at = IndexOf(payload, name);
            int cut = Math.Max(1, Math.Min(len - 1, at >= 0 ? at + name.Length / 2 : len / 2));
            byte[] Record(int from, int to)
            {
                var r = new byte[5 + to - from];
                r[0] = 0x16; r[1] = data[1]; r[2] = data[2]; r[3] = (byte)((to - from) >> 8); r[4] = (byte)(to - from);
                Buffer.BlockCopy(payload, from, r, 5, to - from);
                return r;
            }
            // Separate writes on a NoDelay socket leave as separate TCP segments.
            var firstRec = Record(0, cut);
            await o.WriteAsync(firstRec, 0, firstRec.Length).ConfigureAwait(false);
            var second = Record(cut, len);
            await o.WriteAsync(second, 0, second.Length).ConfigureAwait(false);
            if (n > 5 + len) await o.WriteAsync(data, 5 + len, n - 5 - len).ConfigureAwait(false);
        }

        private static int IndexOf(byte[] hay, byte[] needle)
        {
            for (int i = 0; i <= hay.Length - needle.Length; i++)
            {
                int j = 0;
                while (j < needle.Length && hay[i + j] == needle[j]) j++;
                if (j == needle.Length) return i;
            }
            return -1;
        }
    }

    /// <summary>Translation to Vietnamese with Google Translate's public endpoint.</summary>
    internal static class Translator
    {
        private static readonly HttpClient Http = new HttpClient(new HttpClientHandler { UseProxy = false }) { Timeout = TimeSpan.FromSeconds(20) };

        public static List<string> ToVietnamese(List<string> texts)
        {
            var output = new List<string>();
            var group = new List<string>();
            int size = 0;
            bool Flush()
            {
                if (group.Count == 0) return true;
                var res = Request(group);
                if (res == null) return false;
                output.AddRange(res);
                group = new List<string>();
                size = 0;
                return true;
            }
            foreach (var t in texts)
            {
                var line = t.Replace('\n', ' ');
                if (size + line.Length > 1800 && !Flush()) return null;
                group.Add(line);
                size += line.Length + 1;
            }
            if (!Flush()) return null;
            return output.Count == texts.Count ? output : null;
        }

        private static List<string> Request(List<string> lines)
        {
            try
            {
                var url = "https://translate.googleapis.com/translate_a/single?client=gtx&sl=auto&tl=vi&dt=t&q=" +
                          Uri.EscapeDataString(string.Join("\n", lines));
                var text = Http.GetStringAsync(url).Result;
                var root = Json.Parse(text) as object[];
                var segs = root?[0] as object[];
                if (segs == null) return null;
                var sb = new StringBuilder();
                foreach (var seg in segs) if (seg is object[] s && s.Length > 0 && s[0] is string part) sb.Append(part);
                var result = sb.ToString().Split('\n').ToList();
                if (result.Count == lines.Count) return result;
                if (lines.Count == 1) return new List<string> { sb.ToString().Replace('\n', ' ') };
                var each = new List<string>();
                foreach (var l in lines)
                {
                    var one = Request(new List<string> { l });
                    if (one == null) return null;
                    each.Add(one[0]);
                }
                return each;
            }
            catch { return null; }
        }
    }

    /// <summary>Updates from GitHub releases tagged "tbrowser-pc-v1.0.N" (asset TBrowser.exe).</summary>
    internal static class Updates
    {
        private const string Api = "https://api.github.com/repos/tientran90td-commits/vtgt-cap-nhat/releases?per_page=100";
        private const string Prefix = "tbrowser-pc-v";

        public static async void Check(Form owner, bool manual)
        {
            string version = null, url = null;
            await Task.Run(() =>
            {
                try
                {
                    using (var http = new HttpClient())
                    {
                        http.DefaultRequestHeaders.UserAgent.ParseAdd("TBrowser");
                        var arr = Json.Parse(http.GetStringAsync(Api).Result) as object[];
                        foreach (var r in arr.OfType<Dictionary<string, object>>())
                        {
                            var tag = r["tag_name"] as string ?? "";
                            if (!tag.StartsWith(Prefix)) continue;
                            var v = tag.Substring(Prefix.Length);
                            var asset = (r["assets"] as object[])?.OfType<Dictionary<string, object>>()
                                .FirstOrDefault(a => ((string)a["name"]).EndsWith(".exe", StringComparison.OrdinalIgnoreCase));
                            if (asset == null) continue;
                            if (version == null || Compare(v, version) > 0) { version = v; url = (string)asset["browser_download_url"]; }
                        }
                    }
                }
                catch { }
            });
            if (owner.IsDisposed) return;
            if (version == null) { if (manual) MessageBox.Show(owner, "Không kiểm tra được bản cập nhật.", "TBrowser"); return; }
            if (Compare(version, Program.Version) <= 0) { if (manual) MessageBox.Show(owner, $"Bạn đang dùng bản mới nhất ({Program.Version}).", "TBrowser"); return; }
            if (!manual && Settings.SkippedVersion == version) return;
            var answer = MessageBox.Show(owner,
                $"Có bản TBrowser mới: {version}\nBạn đang dùng bản {Program.Version}.\n\nYes: Cập nhật ngay   ·   No: Để sau   ·   Cancel: Bỏ qua bản này",
                "Cập nhật TBrowser", MessageBoxButtons.YesNoCancel, MessageBoxIcon.Information);
            if (answer == DialogResult.Cancel) { Settings.SkippedVersion = version; return; }
            if (answer != DialogResult.Yes) return;
            await Install(owner, url);
        }

        private static async Task Install(Form owner, string url)
        {
            var temp = Path.Combine(Path.GetTempPath(), "TBrowser-update.exe");
            try
            {
                await Task.Run(() =>
                {
                    using (var http = new HttpClient())
                    using (var input = http.GetStreamAsync(url).Result)
                    using (var output = File.Create(temp))
                        input.CopyTo(output);
                });
            }
            catch
            {
                MessageBox.Show(owner, "Tải bản cập nhật thất bại, thử lại sau.", "TBrowser");
                return;
            }
            var exe = Assembly.GetExecutingAssembly().Location;
            var script = Path.Combine(Path.GetTempPath(), "tbrowser-update.cmd");
            File.WriteAllText(script,
                "@echo off\r\n" +
                "ping -n 3 127.0.0.1 >nul\r\n" +
                $"move /y \"{temp}\" \"{exe}\" >nul\r\n" +
                $"start \"\" \"{exe}\"\r\n" +
                "del \"%~f0\"\r\n");
            Process.Start(new ProcessStartInfo("cmd.exe", "/c \"" + script + "\"") { WindowStyle = ProcessWindowStyle.Hidden, CreateNoWindow = true });
            Application.Exit();
        }

        private static int Compare(string a, string b)
        {
            var x = a.Split('.').Select(s => int.TryParse(s, out var n) ? n : 0).ToArray();
            var y = b.Split('.').Select(s => int.TryParse(s, out var n) ? n : 0).ToArray();
            for (int i = 0; i < Math.Max(x.Length, y.Length); i++)
            {
                var d = (i < x.Length ? x[i] : 0) - (i < y.Length ? y[i] : 0);
                if (d != 0) return d;
            }
            return 0;
        }
    }
}
