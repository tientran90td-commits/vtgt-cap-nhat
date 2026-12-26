using System;
using System.Collections.Generic;
using System.Drawing;
using System.Drawing.Drawing2D;
using System.Windows.Forms;

namespace TBrowser
{
    /// <summary>Base for custom-drawn controls: double buffered, no flicker.</summary>
    internal class Painted : Control
    {
        public Painted()
        {
            SetStyle(ControlStyles.AllPaintingInWmPaint | ControlStyles.OptimizedDoubleBuffer | ControlStyles.UserPaint |
                     ControlStyles.ResizeRedraw | ControlStyles.SupportsTransparentBackColor, true);
        }
    }

    /// <summary>Round icon button with a hover/press highlight.</summary>
    internal sealed class IconButton : Painted
    {
        public string Glyph;
        public float GlyphSize = 11f;
        public bool Dimmed;
        public Color? Tint;
        private bool hover, down;

        public IconButton(string glyph, string tip, ToolTip tips)
        {
            Glyph = glyph;
            Cursor = Cursors.Hand;
            tips.SetToolTip(this, tip);
        }

        protected override void OnMouseEnter(EventArgs e) { hover = true; Invalidate(); base.OnMouseEnter(e); }
        protected override void OnMouseLeave(EventArgs e) { hover = false; down = false; Invalidate(); base.OnMouseLeave(e); }
        protected override void OnMouseDown(MouseEventArgs e) { down = true; Invalidate(); base.OnMouseDown(e); }
        protected override void OnMouseUp(MouseEventArgs e) { down = false; Invalidate(); base.OnMouseUp(e); }

        protected override void OnPaint(PaintEventArgs e)
        {
            var g = e.Graphics;
            g.SmoothingMode = SmoothingMode.AntiAlias;
            g.Clear(Parent?.BackColor ?? Theme.Bar);
            if ((hover || down) && !Dimmed)
            {
                using (var b = new SolidBrush(down ? Theme.Border : Theme.Hover))
                    g.FillEllipse(b, 1, 1, Width - 3, Height - 3);
            }
            var color = Dimmed ? Color.FromArgb(90, Theme.Fg) : Tint ?? Theme.Fg;
            Theme.Glyph(g, Glyph, ClientRectangle, color, GlyphSize);
        }
    }

    /// <summary>Thin page-load line under the toolbar that eases toward its target.</summary>
    internal sealed class ProgressLine : Painted
    {
        private float value, target, alpha;
        private readonly Timer timer = new Timer { Interval = 16 };

        public ProgressLine()
        {
            timer.Tick += (s, e) =>
            {
                value += (target - value) * (target >= 1f ? 0.35f : 0.06f);
                if (target >= 1f && value > 0.995f) { alpha -= 0.12f; if (alpha <= 0) { alpha = 0; value = 0; target = 0; timer.Stop(); } }
                else if (target < 1f) { target = Math.Min(0.92f, target + 0.0015f); alpha = Math.Min(1f, alpha + 0.2f); }
                Invalidate();
            };
        }

        public void Set(float t)
        {
            if (t < target && t > 0) return;
            if (t <= 0) { value = 0; target = 0.08f; alpha = 1f; }
            else target = t;
            timer.Start();
        }

        public void Hide2() { value = 0; target = 0; alpha = 0; timer.Stop(); Invalidate(); }

        protected override void OnPaint(PaintEventArgs e)
        {
            e.Graphics.Clear(Theme.Bar);
            if (alpha <= 0) return;
            using (var b = new SolidBrush(Color.FromArgb((int)(255 * alpha), Theme.Accent)))
                e.Graphics.FillRectangle(b, 0, 0, Width * value, Height);
        }
    }

    /// <summary>Rounded address field: site icon, text box and the ad-block counter.</summary>
    internal sealed class AddressBar : Painted
    {
        public readonly TextBox Box = new TextBox { BorderStyle = BorderStyle.None };
        public string IconGlyph = "\uE721";
        public Color IconColor = Color.Gray;
        public int Blocked;
        public event Action BadgeClicked;
        private Rectangle badge;

        public AddressBar()
        {
            Cursor = Cursors.IBeam;
            Controls.Add(Box);
            Box.GotFocus += (s, e) => Invalidate();
            Box.LostFocus += (s, e) => Invalidate();
            Click += (s, e) => Box.Focus();
        }

        public void Restyle()
        {
            Box.BackColor = Theme.Field;
            Box.ForeColor = Theme.Fg;
            Box.Font = new Font(Theme.Ui.FontFamily, 10.5f);
            Layout2();
            Invalidate();
        }

        protected override void OnResize(EventArgs e) { base.OnResize(e); Layout2(); }

        private void Layout2()
        {
            var left = Theme.D(40);
            var right = Blocked > 0 ? Theme.D(64) : Theme.D(16);
            Box.SetBounds(left, (Height - Box.PreferredHeight) / 2, Math.Max(10, Width - left - right), Box.PreferredHeight);
        }

        public void SetBlocked(int n)
        {
            var changed = (n > 0) != (Blocked > 0);
            Blocked = n;
            if (changed) Layout2();
            Invalidate();
        }

        protected override void OnMouseUp(MouseEventArgs e)
        {
            if (Blocked > 0 && badge.Contains(e.Location)) BadgeClicked?.Invoke();
            else Box.Focus();
            base.OnMouseUp(e);
        }

        protected override void OnPaint(PaintEventArgs e)
        {
            var g = e.Graphics;
            g.SmoothingMode = SmoothingMode.AntiAlias;
            g.Clear(Parent?.BackColor ?? Theme.Bar);
            var r = new RectangleF(0.5f, 0.5f, Width - 1.5f, Height - 1.5f);
            using (var path = Theme.Round(r, r.Height / 2))
            {
                using (var b = new SolidBrush(Theme.Field)) g.FillPath(b, path);
                if (Box.Focused) using (var p = new Pen(Theme.AccentSoft, Theme.D(2))) g.DrawPath(p, path);
            }
            Theme.Glyph(g, IconGlyph, new Rectangle(Theme.D(8), 0, Theme.D(28), Height), IconColor, 9.5f);
            if (Blocked > 0)
            {
                var text = Blocked > 999 ? "999+" : Blocked.ToString();
                var size = TextRenderer.MeasureText(text, Theme.UiSmall);
                var w = size.Width + Theme.D(26);
                badge = new Rectangle(Width - w - Theme.D(8), (Height - Theme.D(22)) / 2, w, Theme.D(22));
                using (var path = Theme.Round(badge, badge.Height / 2f))
                using (var b = new SolidBrush(Theme.AccentSoft)) g.FillPath(b, path);
                Theme.Glyph(g, "\uEA18", new Rectangle(badge.X + Theme.D(4), badge.Y, Theme.D(18), badge.Height), Theme.Accent, 8.5f);
                TextRenderer.DrawText(g, text, Theme.UiSmall, new Rectangle(badge.X + Theme.D(20), badge.Y, badge.Width - Theme.D(22), badge.Height),
                    Theme.Accent, TextFormatFlags.VerticalCenter | TextFormatFlags.Left | TextFormatFlags.NoPadding);
            }
        }
    }

    /// <summary>Chrome-like tab strip: rounded tabs, favicon, title, close button, "+" button.</summary>
    internal sealed class TabStrip : Painted
    {
        public sealed class Item
        {
            public string Title = "Tab mới";
            public Image Icon;
            public bool Incognito, Loading, Audio;
            public object Tag;
        }

        public readonly List<Item> Items = new List<Item>();
        public Item Selected;
        public event Action<Item> SelectRequested, CloseRequested;
        public event Action NewRequested;

        private int hoverIndex = -1;
        private bool hoverClose, hoverPlus;
        private readonly Timer spin = new Timer { Interval = 33 };
        private float angle;

        public TabStrip()
        {
            spin.Tick += (s, e) => { angle = (angle + 12) % 360; Invalidate(); };
        }

        private int TabWidth()
        {
            if (Items.Count == 0) return 0;
            var avail = Width - Theme.D(12) - Theme.D(44);
            return Math.Max(Theme.D(44), Math.Min(Theme.D(240), avail / Items.Count));
        }

        private Rectangle TabRect(int i)
        {
            var w = TabWidth();
            return new Rectangle(Theme.D(8) + i * w, Theme.D(6), w, Height - Theme.D(6));
        }

        private Rectangle CloseRect(Rectangle tab) =>
            new Rectangle(tab.Right - Theme.D(30), tab.Y + (tab.Height - Theme.D(22)) / 2, Theme.D(22), Theme.D(22));

        private Rectangle PlusRect()
        {
            var x = Theme.D(8) + Items.Count * TabWidth() + Theme.D(4);
            return new Rectangle(x, Theme.D(6) + (Height - Theme.D(6) - Theme.D(30)) / 2, Theme.D(30), Theme.D(30));
        }

        public void Refresh2()
        {
            var anyLoading = Items.Exists(i => i.Loading);
            if (anyLoading && !spin.Enabled) spin.Start();
            if (!anyLoading && spin.Enabled) spin.Stop();
            Invalidate();
        }

        protected override void OnMouseMove(MouseEventArgs e)
        {
            int hi = -1;
            bool hc = false;
            for (int i = 0; i < Items.Count; i++)
            {
                var r = TabRect(i);
                if (r.Contains(e.Location)) { hi = i; hc = r.Width > Theme.D(70) && CloseRect(r).Contains(e.Location); break; }
            }
            var hp = PlusRect().Contains(e.Location);
            if (hi != hoverIndex || hc != hoverClose || hp != hoverPlus)
            {
                hoverIndex = hi; hoverClose = hc; hoverPlus = hp;
                Invalidate();
            }
            base.OnMouseMove(e);
        }

        protected override void OnMouseLeave(EventArgs e)
        {
            hoverIndex = -1; hoverClose = false; hoverPlus = false;
            Invalidate();
            base.OnMouseLeave(e);
        }

        protected override void OnMouseUp(MouseEventArgs e)
        {
            if (PlusRect().Contains(e.Location) && e.Button == MouseButtons.Left) { NewRequested?.Invoke(); return; }
            for (int i = 0; i < Items.Count; i++)
            {
                var r = TabRect(i);
                if (!r.Contains(e.Location)) continue;
                var item = Items[i];
                if (e.Button == MouseButtons.Middle || (e.Button == MouseButtons.Left && r.Width > Theme.D(70) && CloseRect(r).Contains(e.Location)))
                    CloseRequested?.Invoke(item);
                else if (e.Button == MouseButtons.Left)
                    SelectRequested?.Invoke(item);
                return;
            }
            base.OnMouseUp(e);
        }

        protected override void OnMouseDoubleClick(MouseEventArgs e)
        {
            if (e.X > Theme.D(8) + Items.Count * TabWidth() + Theme.D(40)) NewRequested?.Invoke();
            base.OnMouseDoubleClick(e);
        }

        protected override void OnPaint(PaintEventArgs e)
        {
            var g = e.Graphics;
            g.SmoothingMode = SmoothingMode.AntiAlias;
            g.Clear(Theme.Strip);
            var selIndex = Items.IndexOf(Selected);
            for (int i = 0; i < Items.Count; i++)
            {
                var r = TabRect(i);
                var item = Items[i];
                var active = i == selIndex;
                if (active)
                {
                    // Selected tab flows into the toolbar below it, with small outward curves at the feet.
                    var rad = Theme.D(10);
                    using (var path = new GraphicsPath())
                    {
                        path.AddArc(r.X - rad, r.Bottom - 2 * rad, 2 * rad, 2 * rad, 90, -90);
                        path.AddArc(r.X, r.Y, 2 * rad, 2 * rad, 180, 90);
                        path.AddArc(r.Right - 2 * rad, r.Y, 2 * rad, 2 * rad, 270, 90);
                        path.AddArc(r.Right, r.Bottom - 2 * rad, 2 * rad, 2 * rad, 180, -90);
                        path.CloseFigure();
                        using (var b = new SolidBrush(Theme.Bar)) g.FillPath(b, path);
                    }
                }
                else
                {
                    if (i == hoverIndex)
                    {
                        var hr = new RectangleF(r.X + Theme.D(3), r.Y + Theme.D(2), r.Width - Theme.D(6), r.Height - Theme.D(8));
                        using (var path = Theme.Round(hr, Theme.D(8)))
                        using (var b = new SolidBrush(Theme.Hover)) g.FillPath(b, path);
                    }
                    else if (i + 1 != selIndex && i + 1 != hoverIndex && i < Items.Count - 1)
                    {
                        using (var p = new Pen(Color.FromArgb(70, Theme.Dim))) g.DrawLine(p, r.Right, r.Y + Theme.D(10), r.Right, r.Bottom - Theme.D(12));
                    }
                }

                var narrow = r.Width < Theme.D(70);
                var iconRect = new Rectangle(narrow ? r.X + (r.Width - Theme.D(16)) / 2 : r.X + Theme.D(12), r.Y + (r.Height - Theme.D(16)) / 2 - Theme.D(2), Theme.D(16), Theme.D(16));
                if (item.Loading)
                {
                    using (var p = new Pen(Theme.Accent, Theme.D(2)) { StartCap = LineCap.Round, EndCap = LineCap.Round })
                        g.DrawArc(p, iconRect.X + 1, iconRect.Y + 1, iconRect.Width - 2, iconRect.Height - 2, angle, 270);
                }
                else if (item.Incognito)
                    Theme.Glyph(g, "\uE727", iconRect, Theme.Accent, 9.5f);
                else if (item.Icon != null)
                {
                    g.InterpolationMode = InterpolationMode.HighQualityBicubic;
                    g.DrawImage(item.Icon, iconRect);
                }
                else
                    Theme.Glyph(g, "\uE774", iconRect, Theme.Dim, 9.5f);

                if (narrow) continue;
                var showClose = active || i == hoverIndex;
                var textRight = r.Right - (showClose ? Theme.D(34) : Theme.D(12)) - (item.Audio ? Theme.D(20) : 0);
                var textRect = new Rectangle(iconRect.Right + Theme.D(8), r.Y, textRight - iconRect.Right - Theme.D(8), r.Height - Theme.D(4));
                TextRenderer.DrawText(g, item.Title, Theme.Ui, textRect, active ? Theme.Fg : Theme.Dim,
                    TextFormatFlags.VerticalCenter | TextFormatFlags.Left | TextFormatFlags.EndEllipsis | TextFormatFlags.NoPrefix | TextFormatFlags.SingleLine);
                if (item.Audio)
                    Theme.Glyph(g, "\uE767", new Rectangle(textRight + Theme.D(2), r.Y, Theme.D(18), r.Height - Theme.D(4)), Theme.Dim, 9f);
                if (showClose)
                {
                    var cr = CloseRect(r);
                    if (hoverClose && i == hoverIndex)
                        using (var b = new SolidBrush(Theme.Border)) g.FillEllipse(b, cr);
                    Theme.Glyph(g, "\uE711", cr, Theme.Dim, 7.5f);
                }
            }

            var plus = PlusRect();
            if (hoverPlus) using (var b = new SolidBrush(Theme.Hover)) g.FillEllipse(b, plus);
            Theme.Glyph(g, "\uE710", plus, Theme.Fg, 10f);
        }
    }
}
