using System;
using System.Drawing;
using System.Drawing.Drawing2D;
using System.Runtime.InteropServices;
using System.Windows.Forms;
using Microsoft.Win32;

namespace TBrowser
{
    /// <summary>Colours, fonts and drawing helpers shared by the custom-drawn window chrome.</summary>
    internal static class Theme
    {
        public static bool Dark;
        public static Color Strip, Bar, Field, Fg, Dim, Hover, Accent, AccentSoft, Border, Page;
        public static Font Ui, UiSmall, UiBold;
        public static string IconFamily;
        public static float S = 1f;

        public static void Init(float dpiScale)
        {
            S = dpiScale;
            var pref = Settings.Theme;
            Dark = pref == "dark" || (pref == "" && WindowsUsesDark());
            if (Dark)
            {
                Strip = Hex(0x111215); Bar = Hex(0x1F2025); Field = Hex(0x2A2B31); Fg = Hex(0xEDEDF0); Dim = Hex(0x9A9DA6);
                Hover = Hex(0x2E2F35); Accent = Hex(0xFF5A52); AccentSoft = Color.FromArgb(48, 255, 90, 82); Border = Hex(0x2C2D33); Page = Hex(0x16171B);
            }
            else
            {
                Strip = Hex(0xE9EBEF); Bar = Hex(0xFFFFFF); Field = Hex(0xF1F2F5); Fg = Hex(0x1F1F23); Dim = Hex(0x6F727A);
                Hover = Hex(0xDDE0E5); Accent = Hex(0xE53935); AccentSoft = Color.FromArgb(40, 229, 57, 53); Border = Hex(0xE1E3E8); Page = Hex(0xFFFFFF);
            }
            var family = Installed("Segoe UI Variable Text") ? "Segoe UI Variable Text" : "Segoe UI";
            Ui = new Font(family, 9.75f);
            UiSmall = new Font(family, 9f);
            UiBold = new Font(family, 9.75f, FontStyle.Bold);
            IconFamily = Installed("Segoe Fluent Icons") ? "Segoe Fluent Icons" : "Segoe MDL2 Assets";
        }

        public static int D(float v) => (int)Math.Round(v * S);

        private static Color Hex(int rgb) => Color.FromArgb(255, (rgb >> 16) & 255, (rgb >> 8) & 255, rgb & 255);

        private static bool Installed(string family)
        {
            using (var f = new Font(family, 10f)) return string.Equals(f.Name, family, StringComparison.OrdinalIgnoreCase);
        }

        public static bool WindowsUsesDark()
        {
            try
            {
                using (var k = Registry.CurrentUser.OpenSubKey(@"Software\Microsoft\Windows\CurrentVersion\Themes\Personalize"))
                    return k?.GetValue("AppsUseLightTheme") is int v && v == 0;
            }
            catch { return false; }
        }

        public static GraphicsPath Round(RectangleF r, float radius, bool top = true, bool bottom = true)
        {
            var p = new GraphicsPath();
            var d = radius * 2;
            if (top) { p.AddArc(r.X, r.Y, d, d, 180, 90); p.AddArc(r.Right - d, r.Y, d, d, 270, 90); }
            else { p.AddLine(r.X, r.Y, r.Right, r.Y); }
            if (bottom) { p.AddArc(r.Right - d, r.Bottom - d, d, d, 0, 90); p.AddArc(r.X, r.Bottom - d, d, d, 90, 90); }
            else { p.AddLine(r.Right, r.Bottom, r.X, r.Bottom); }
            p.CloseFigure();
            return p;
        }

        private static readonly System.Collections.Generic.Dictionary<float, Font> IconFonts = new System.Collections.Generic.Dictionary<float, Font>();

        public static void Glyph(Graphics g, string glyph, Rectangle r, Color color, float size = 10.5f)
        {
            if (!IconFonts.TryGetValue(size, out var f)) IconFonts[size] = f = new Font(IconFamily, size);
            TextRenderer.DrawText(g, glyph, f, r, color, TextFormatFlags.HorizontalCenter | TextFormatFlags.VerticalCenter | TextFormatFlags.NoPadding);
        }

        // ---- Windows 10/11 title bar in the app's colours

        [DllImport("dwmapi.dll")]
        private static extern int DwmSetWindowAttribute(IntPtr hwnd, int attr, ref int value, int size);

        public static void TitleBar(IntPtr hwnd)
        {
            int dark = Dark ? 1 : 0;
            DwmSetWindowAttribute(hwnd, 20, ref dark, 4); // immersive dark mode
            int caption = ColorTranslator.ToWin32(Strip);
            DwmSetWindowAttribute(hwnd, 35, ref caption, 4); // caption colour (Windows 11)
            int text = ColorTranslator.ToWin32(Fg);
            DwmSetWindowAttribute(hwnd, 36, ref text, 4);
        }
    }

    /// <summary>Menu colours that follow the theme.</summary>
    internal sealed class MenuRenderer : ToolStripProfessionalRenderer
    {
        public MenuRenderer() : base(new Colors()) { RoundedEdges = true; }

        protected override void OnRenderItemText(ToolStripItemTextRenderEventArgs e)
        {
            e.TextColor = e.Item.Enabled ? Theme.Fg : Theme.Dim;
            base.OnRenderItemText(e);
        }

        protected override void OnRenderArrow(ToolStripArrowRenderEventArgs e)
        {
            e.ArrowColor = Theme.Dim;
            base.OnRenderArrow(e);
        }

        protected override void OnRenderItemCheck(ToolStripItemImageRenderEventArgs e)
        {
            var r = new Rectangle(e.ImageRectangle.X - 2, e.ImageRectangle.Y - 2, e.ImageRectangle.Width + 4, e.ImageRectangle.Height + 4);
            Theme.Glyph(e.Graphics, "\uE73E", r, Theme.Accent, 10f);
        }

        private sealed class Colors : ProfessionalColorTable
        {
            public override Color ToolStripDropDownBackground => Theme.Bar;
            public override Color ImageMarginGradientBegin => Theme.Bar;
            public override Color ImageMarginGradientMiddle => Theme.Bar;
            public override Color ImageMarginGradientEnd => Theme.Bar;
            public override Color MenuBorder => Theme.Border;
            public override Color MenuItemBorder => Theme.Hover;
            public override Color MenuItemSelected => Theme.Hover;
            public override Color MenuItemSelectedGradientBegin => Theme.Hover;
            public override Color MenuItemSelectedGradientEnd => Theme.Hover;
            public override Color SeparatorDark => Theme.Border;
            public override Color SeparatorLight => Theme.Border;
            public override Color CheckBackground => Theme.Bar;
            public override Color CheckSelectedBackground => Theme.Hover;
            public override Color CheckPressedBackground => Theme.Hover;
        }
    }
}
