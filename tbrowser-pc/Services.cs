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

        public const string HideCss =
            "ins.adsbygoogle,.adsbygoogle,[id^='google_ads_'],[id^='div-gpt-ad'],iframe[src*='doubleclick.net']," +
            "iframe[src*='googlesyndication'],[data-ad-slot],[data-google-query-id],.ad-banner,.ad-container," +
            "amp-ad,amp-embed{display:none!important}";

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
            });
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
    /// "Chống chặn web": a local proxy for the browser. Names are resolved with DNS-over-HTTPS and
    /// the TLS ClientHello is split into two records cut inside the site name, so equipment that
    /// filters by DNS or by the name in the handshake (ERR_CONNECTION_RESET) no longer sees it.
    /// </summary>
    internal static class Bypass
    {
        public static int Port { get; private set; }
        private static TcpListener listener;
        private static readonly HttpClient Doh = new HttpClient { Timeout = TimeSpan.FromSeconds(6) };
        private static readonly Dictionary<string, Tuple<DateTime, IPAddress[]>> Cache = new Dictionary<string, Tuple<DateTime, IPAddress[]>>();

        public static int Start()
        {
            if (listener != null) return Port;
            ServicePointManager.SecurityProtocol |= SecurityProtocolType.Tls12;
            listener = new TcpListener(IPAddress.Loopback, 0);
            listener.Start(128);
            Port = ((IPEndPoint)listener.LocalEndpoint).Port;
            new Thread(() =>
            {
                while (true)
                {
                    TcpClient client;
                    try { client = listener.AcceptTcpClient(); } catch { return; }
                    ThreadPool.QueueUserWorkItem(_ => Handle(client));
                }
            }) { IsBackground = true, Name = "bypass" }.Start();
            return Port;
        }

        public static IPAddress[] Resolve(string host)
        {
            if (IPAddress.TryParse(host, out var ip)) return new[] { ip };
            lock (Cache)
                if (Cache.TryGetValue(host, out var c) && DateTime.UtcNow - c.Item1 < TimeSpan.FromMinutes(10)) return c.Item2;
            foreach (var url in new[] { "https://1.1.1.1/dns-query?name=", "https://8.8.8.8/resolve?name=" })
            {
                try
                {
                    var req = new HttpRequestMessage(HttpMethod.Get, url + Uri.EscapeDataString(host) + "&type=A");
                    req.Headers.Add("Accept", "application/dns-json");
                    var text = Doh.SendAsync(req).Result.Content.ReadAsStringAsync().Result;
                    var root = Json.Parse(text) as Dictionary<string, object>;
                    if (root != null && root.TryGetValue("Answer", out var answers) && answers is object[] arr)
                    {
                        var found = arr.OfType<Dictionary<string, object>>()
                            .Where(a => Convert.ToInt32(a["type"]) == 1)
                            .Select(a => IPAddress.TryParse(a["data"] as string, out var x) ? x : null)
                            .Where(x => x != null).ToArray();
                        if (found.Length > 0)
                        {
                            lock (Cache) Cache[host] = Tuple.Create(DateTime.UtcNow, found);
                            return found;
                        }
                    }
                }
                catch { }
            }
            return Dns.GetHostAddresses(host);
        }

        private static void Handle(TcpClient client)
        {
            TcpClient upstream = null;
            try
            {
                client.NoDelay = true;
                var cs = client.GetStream();
                var head = ReadHead(cs);
                if (head == null) return;
                var text = Encoding.ASCII.GetString(head);
                var first = text.Substring(0, text.IndexOf("\r\n", StringComparison.Ordinal));
                var parts = first.Split(' ');
                if (parts.Length < 3) return;
                if (parts[0].Equals("CONNECT", StringComparison.OrdinalIgnoreCase))
                {
                    var colon = parts[1].LastIndexOf(':');
                    var host = parts[1].Substring(0, colon).Trim('[', ']');
                    var port = int.Parse(parts[1].Substring(colon + 1));
                    upstream = Connect(host, port);
                    var ok = Encoding.ASCII.GetBytes("HTTP/1.1 200 Connection Established\r\n\r\n");
                    cs.Write(ok, 0, ok.Length);
                    var buf = new byte[16384];
                    var n = cs.Read(buf, 0, buf.Length);
                    if (n <= 0) return;
                    WriteSplitHello(upstream.GetStream(), buf, n, host);
                }
                else
                {
                    var uri = new Uri(parts[1]);
                    var lines = text.Split(new[] { "\r\n" }, StringSplitOptions.None).Skip(1)
                        .Where(l => l.Length > 0 && !l.StartsWith("Proxy-", StringComparison.OrdinalIgnoreCase) && !l.StartsWith("Connection:", StringComparison.OrdinalIgnoreCase));
                    var request = parts[0] + " " + uri.PathAndQuery + " " + parts[2] + "\r\n" + string.Join("\r\n", lines) + "\r\nConnection: close\r\n\r\n";
                    upstream = Connect(uri.Host, uri.Port);
                    var us = upstream.GetStream();
                    var bytes = Encoding.ASCII.GetBytes(request);
                    var cut = request.IndexOf("Host:", StringComparison.OrdinalIgnoreCase);
                    cut = cut < 0 ? 2 : cut + 2;
                    us.Write(bytes, 0, cut); us.Flush();
                    Thread.Sleep(5);
                    us.Write(bytes, cut, bytes.Length - cut); us.Flush();
                }
                Pipe(client, upstream);
            }
            catch { }
            finally
            {
                try { upstream?.Close(); } catch { }
                try { client.Close(); } catch { }
            }
        }

        private static byte[] ReadHead(Stream s)
        {
            var ms = new MemoryStream();
            int matched = 0;
            while (ms.Length < 32768)
            {
                var b = s.ReadByte();
                if (b < 0) return null;
                ms.WriteByte((byte)b);
                if (b == '\r' && (matched == 0 || matched == 2)) matched++;
                else if (b == '\n' && (matched == 1 || matched == 3)) matched++;
                else matched = 0;
                if (matched == 4) return ms.ToArray();
            }
            return null;
        }

        private static TcpClient Connect(string host, int port)
        {
            Exception last = null;
            foreach (var address in Resolve(host).Take(4))
            {
                var c = new TcpClient(address.AddressFamily) { NoDelay = true };
                try
                {
                    var task = c.ConnectAsync(address, port);
                    if (!task.Wait(8000)) throw new TimeoutException();
                    return c;
                }
                catch (Exception e) { last = e; c.Close(); }
            }
            throw last ?? new IOException("no address");
        }

        private static void WriteSplitHello(NetworkStream o, byte[] data, int n, string host)
        {
            int len = n > 5 && data[0] == 0x16 ? (data[3] << 8) | data[4] : 0;
            if (len < 8 || len + 5 > n) { o.Write(data, 0, n); o.Flush(); return; }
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
            var firstRec = Record(0, cut);
            o.Write(firstRec, 0, 3); o.Flush(); Thread.Sleep(3);
            o.Write(firstRec, 3, firstRec.Length - 3); o.Flush(); Thread.Sleep(3);
            var second = Record(cut, len);
            o.Write(second, 0, second.Length);
            if (n > 5 + len) o.Write(data, 5 + len, n - 5 - len);
            o.Flush();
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

        private static void Pipe(TcpClient a, TcpClient b)
        {
            var back = Task.Run(() => Copy(b.GetStream(), a.GetStream(), a));
            Copy(a.GetStream(), b.GetStream(), b);
            back.Wait(TimeSpan.FromMinutes(2));
        }

        private static void Copy(NetworkStream from, NetworkStream to, TcpClient toClient)
        {
            var buf = new byte[32768];
            try
            {
                int n;
                while ((n = from.Read(buf, 0, buf.Length)) > 0) to.Write(buf, 0, n);
            }
            catch { }
            try { toClient.Client.Shutdown(SocketShutdown.Send); } catch { }
        }
    }

    /// <summary>Translation to Vietnamese with Google Translate's public endpoint.</summary>
    internal static class Translator
    {
        private static readonly HttpClient Http = new HttpClient { Timeout = TimeSpan.FromSeconds(20) };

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
