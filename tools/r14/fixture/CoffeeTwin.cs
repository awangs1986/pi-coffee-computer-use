// Windows acceptance witness. Only this process's own controls and events
// are observed. The canvas has no child control, command or text equivalent.
using System;
using System.Drawing;
using System.Globalization;
using System.IO;
using System.Runtime.InteropServices;
using System.Text;
using System.Windows.Forms;

sealed class CoffeeTwin : Form {
    [DllImport("user32.dll")] static extern IntPtr GetForegroundWindow();
    [DllImport("user32.dll")] static extern bool SetProcessDPIAware();

    static readonly Encoding Utf8 = new UTF8Encoding(false);
    static readonly Rectangle Canvas = new Rectangle(24, 152, 312, 88);
    static readonly System.Diagnostics.Stopwatch Clock = System.Diagnostics.Stopwatch.StartNew();
    static StreamWriter events;
    static long sequence;
    readonly string station, path;
    readonly TextBox note = new TextBox {
        Name = "Note", AccessibleName = "Note", Multiline = false,
        Location = new Point(24, 52), Width = 312, TabIndex = 0
    };
    readonly Label status = new Label {
        Location = new Point(24, 118), Size = new Size(312, 25), Text = "Draft"
    };
    int clicks;

    static string Flag(bool value) { return value ? "true" : "false"; }
    // All string fields here are constants. Never copy edit text to this log.
    void Record(string kind) {
        bool front = IsHandleCreated && GetForegroundWindow() == Handle;
        events.WriteLine(String.Format(CultureInfo.InvariantCulture,
            "{{\"n\":{0},\"ms\":{1},\"station\":\"{2}\",\"event\":\"{3}\"," +
            "\"active\":{4},\"focus\":{5},\"foreground\":{6},\"len\":{7},\"clicks\":{8}}}",
            ++sequence, Clock.ElapsedMilliseconds, station, kind, Flag(ActiveForm == this),
            Flag(ContainsFocus), Flag(front), note.TextLength, clicks));
    }

    void Commit(object sender, EventArgs args) {
        Record("commit");
        try {
            byte[] bytes = Utf8.GetBytes(note.Text);
            using (var f = new FileStream(path, FileMode.CreateNew, FileAccess.Write, FileShare.None)) {
                f.Write(bytes, 0, bytes.Length);
                f.Flush(true);
            }
            status.Text = "Saved";
            Record("saved");
        } catch (IOException) {
            status.Text = "Write refused";
            Record("write_refused");
        } catch (UnauthorizedAccessException) {
            status.Text = "Access denied";
            Record("write_denied");
        }
    }

    CoffeeTwin(string folder, string title, string id, Point position, Action finish) {
        station = id;
        path = Path.Combine(folder, id + ".txt");
        Text = AccessibleName = title;
        StartPosition = FormStartPosition.Manual;
        FormBorderStyle = FormBorderStyle.None;
        AutoScaleMode = AutoScaleMode.None;
        ClientSize = new Size(360, 264);
        Location = position;
        Font = new Font("Segoe UI", 15, GraphicsUnit.Pixel);
        BackColor = Color.White;
        DoubleBuffered = true;
        var heading = new Label {
            Text = "Station " + id, Location = new Point(24, 14), Size = new Size(312, 27)
        };
        var commit = new Button {
            Text = "Commit", Name = "Commit", FlatStyle = FlatStyle.System,
            Location = new Point(24, 83), Size = new Size(148, 32), TabIndex = 1
        };
        var done = new Button {
            Text = "Finish", Name = "Finish", FlatStyle = FlatStyle.System,
            Location = new Point(188, 83), Size = new Size(148, 32), TabIndex = 2
        };
        Controls.AddRange(new Control[] { heading, note, commit, done, status });
        Activated += delegate { Record("activate"); };
        Deactivate += delegate { Record("deactivate"); };
        note.TextChanged += delegate { Record("edit"); };
        commit.Click += Commit;
        done.Click += delegate { Record("finish"); finish(); };
        Paint += delegate(object sender, PaintEventArgs e) {
            var fill = clicks == 0 ? Color.FromArgb(245, 150, 47) : Color.FromArgb(47, 197, 122);
            using (var brush = new SolidBrush(fill)) e.Graphics.FillRectangle(brush, Canvas);
        };
        MouseClick += delegate(object sender, MouseEventArgs e) {
            if (e.Button != MouseButtons.Left || !Canvas.Contains(e.Location)) return;
            clicks++;
            Invalidate(Canvas);
            Record("click");
        };
        FormClosed += delegate { Record("closed"); };
    }

    static void Run(string folder, string title, int seconds) {
        var work = Screen.PrimaryScreen.WorkingArea;
        int left = work.Left + Math.Max(0, (work.Width - 744) / 2);
        int top = work.Top + Math.Max(0, (work.Height - 264) / 2);
        var first = new Point(left, top);
        var second = new Point(left + Math.Min(384, Math.Max(0, work.Width - 360)), top);
        string reason = "closed";
        CoffeeTwin main = null;
        Action finish = delegate { reason = "finish"; main.Close(); };
        using (var a = new CoffeeTwin(folder, title, "A", first, finish))
        using (var b = new CoffeeTwin(folder, title, "B", second, finish))
        using (var timer = new Timer { Interval = seconds * 1000 }) {
            main = a;
            timer.Tick += delegate { reason = "timeout"; a.Record("timeout"); a.Close(); };
            a.Shown += delegate { b.Show(); timer.Start(); };
            b.Shown += delegate { a.Record("ready"); b.Record("ready"); };
            Application.Run(a);
            timer.Stop();
            if (!b.IsDisposed) b.Close();
        }
        events.WriteLine("{\"event\":\"exit\",\"reason\":\"" + reason + "\"}");
    }

    [STAThread]
    static int Main(string[] args) {
        int seconds = 360;
        if (args.Length < 2 || args.Length > 3 ||
            String.IsNullOrWhiteSpace(args[1]) || args[1].Length > 80 ||
            (args.Length == 3 && (!Int32.TryParse(args[2], out seconds) ||
             seconds < 30 || seconds > 1800))) return 2;
        try {
            var folder = Path.GetFullPath(args[0]);
            if (!Path.IsPathRooted(args[0]) || !Directory.Exists(folder) ||
                Directory.GetFileSystemEntries(folder).Length != 0 ||
                (File.GetAttributes(folder) & FileAttributes.ReparsePoint) != 0) return 2;
            SetProcessDPIAware();
            Application.EnableVisualStyles();
            Application.SetUnhandledExceptionMode(UnhandledExceptionMode.ThrowException);
            string journal = Path.Combine(folder, "events.jsonl");
            using (var stream = new FileStream(journal, FileMode.CreateNew, FileAccess.Write, FileShare.Read))
            using (var output = new StreamWriter(stream, Utf8)) {
                events = output;
                output.AutoFlush = true;
                Run(folder, args[1], seconds);
            }
            return 0;
        } catch (Exception) { return 1; }
    }
}
