using System;
using System.Diagnostics;
using System.IO;
using System.Reflection;
using System.Runtime.CompilerServices;
using System.Runtime.InteropServices;
using System.Threading;
using System.Windows.Forms;

namespace TBrowser
{
    /// <summary>
    /// Start-up: unpack the embedded libraries, install to %LocalAppData%\Programs\TBrowser with a
    /// Desktop and Start menu shortcut on first run, then open the browser window.
    /// This class must not touch WebView2 types: they load only after the resolver is in place.
    /// </summary>
    internal static class Program
    {
        public static readonly string DataDir = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "TBrowser");
        public static readonly string InstallDir = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "Programs", "TBrowser");
        public static string LibDir;
        public static string AssetsDir;
        public static string Version => Assembly.GetExecutingAssembly().GetName().Version.ToString(3);

        [STAThread]
        private static void Main(string[] args)
        {
            Application.EnableVisualStyles();
            Application.SetCompatibleTextRenderingDefault(false);

            WaitForPrevious(args);
            if (InstallIfNeeded(args)) return;

            Unpack();
            AppDomain.CurrentDomain.AssemblyResolve += (s, e) =>
            {
                var name = new AssemblyName(e.Name).Name + ".dll";
                var path = Path.Combine(LibDir, name);
                return File.Exists(path) ? Assembly.LoadFrom(path) : null;
            };
            Run(args);
        }

        /// <summary>"--restart=PID": wait until the old window (and its browser engine) has gone.</summary>
        private static void WaitForPrevious(string[] args)
        {
            foreach (var a in args)
            {
                if (!a.StartsWith("--restart=") || !int.TryParse(a.Substring(10), out var pid)) continue;
                try { Process.GetProcessById(pid).WaitForExit(15000); } catch { }
                Thread.Sleep(1200);
            }
        }

        [MethodImpl(MethodImplOptions.NoInlining)]
        private static void Run(string[] args)
        {
            var url = args.Length > 0 && !args[0].StartsWith("--") ? args[0] : null;
            Application.Run(new MainForm(url));
        }

        /// <summary>Copy the embedded libraries and assets of this version next to the user data.</summary>
        private static void Unpack()
        {
            LibDir = Path.Combine(DataDir, "bin", Version);
            AssetsDir = Path.Combine(DataDir, "bin", Version, "assets");
            Directory.CreateDirectory(AssetsDir);
            var asm = Assembly.GetExecutingAssembly();
            var arch = RuntimeInformation.ProcessArchitecture == Architecture.Arm64 ? "arm64"
                : Environment.Is64BitProcess ? "x64" : "x86";
            foreach (var res in asm.GetManifestResourceNames())
            {
                string target = null;
                if (res.StartsWith("lib/")) target = Path.Combine(LibDir, res.Substring(4));
                else if (res == "native/" + arch + "/WebView2Loader.dll") target = Path.Combine(LibDir, "WebView2Loader.dll");
                else if (res.StartsWith("assets/")) target = Path.Combine(AssetsDir, res.Substring(7));
                if (target == null) continue;
                using (var input = asm.GetManifestResourceStream(res))
                {
                    if (File.Exists(target) && new FileInfo(target).Length == input.Length) continue;
                    try
                    {
                        using (var output = File.Create(target)) input.CopyTo(output);
                    }
                    catch (IOException) { /* in use by another window of the same version */ }
                }
            }
            // Old versions' folders are no longer needed.
            try
            {
                foreach (var dir in Directory.GetDirectories(Path.Combine(DataDir, "bin")))
                    if (!string.Equals(Path.GetFileName(dir), Version, StringComparison.OrdinalIgnoreCase))
                        try { Directory.Delete(dir, true); } catch { }
            }
            catch { }
        }

        /// <summary>
        /// First run from anywhere else (e.g. Downloads): copy the exe into the install folder, add
        /// shortcuts and start the installed copy. Returns true when this process should exit.
        /// </summary>
        private static bool InstallIfNeeded(string[] args)
        {
            try
            {
                var self = Assembly.GetExecutingAssembly().Location;
                var installed = Path.Combine(InstallDir, "TBrowser.exe");
                if (string.Equals(Path.GetFullPath(self), Path.GetFullPath(installed), StringComparison.OrdinalIgnoreCase))
                {
                    EnsureShortcuts(installed, false);
                    return false;
                }
                if (Array.IndexOf(args, "--portable") >= 0) return false;
                Directory.CreateDirectory(InstallDir);
                File.Copy(self, installed, true);
                DeleteFile(installed + ":Zone.Identifier"); // no second "downloaded from the Internet" prompt
                EnsureShortcuts(installed, true);
                Process.Start(new ProcessStartInfo(installed) { UseShellExecute = true, Arguments = args.Length > 0 ? QuoteAll(args) : "" });
                return true;
            }
            catch
            {
                // Could not install (e.g. the file is open): just run from where we are.
                return false;
            }
        }

        [DllImport("kernel32.dll", CharSet = CharSet.Unicode)]
        private static extern bool DeleteFile(string path);

        private static string QuoteAll(string[] args)
        {
            var parts = new string[args.Length];
            for (int i = 0; i < args.Length; i++) parts[i] = "\"" + args[i].Replace("\"", "") + "\"";
            return string.Join(" ", parts);
        }

        /// <summary>Desktop and Start menu shortcuts; [force] recreates them, otherwise only if missing.</summary>
        public static void EnsureShortcuts(string exe, bool force)
        {
            var desktop = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.DesktopDirectory), "TBrowser.lnk");
            var start = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.Programs), "TBrowser.lnk");
            var marker = Path.Combine(DataDir, "shortcuts.done");
            if (!force && File.Exists(marker)) return;
            CreateShortcut(desktop, exe);
            CreateShortcut(start, exe);
            try { Directory.CreateDirectory(DataDir); File.WriteAllText(marker, Version); } catch { }
        }

        private static void CreateShortcut(string path, string target)
        {
            try
            {
                var shellType = Type.GetTypeFromProgID("WScript.Shell");
                var shell = Activator.CreateInstance(shellType);
                var link = shellType.InvokeMember("CreateShortcut", BindingFlags.InvokeMethod, null, shell, new object[] { path });
                var t = link.GetType();
                t.InvokeMember("TargetPath", BindingFlags.SetProperty, null, link, new object[] { target });
                t.InvokeMember("WorkingDirectory", BindingFlags.SetProperty, null, link, new object[] { Path.GetDirectoryName(target) });
                t.InvokeMember("IconLocation", BindingFlags.SetProperty, null, link, new object[] { target + ",0" });
                t.InvokeMember("Description", BindingFlags.SetProperty, null, link, new object[] { "TBrowser - trình duyệt nhẹ" });
                t.InvokeMember("Save", BindingFlags.InvokeMethod, null, link, null);
                Marshal.FinalReleaseComObject(link);
                Marshal.FinalReleaseComObject(shell);
            }
            catch { }
        }
    }
}
