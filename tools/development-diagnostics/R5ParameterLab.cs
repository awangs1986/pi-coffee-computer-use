// Compile as a WinForms winexe. Start <id> first, then <id> --foreground
// as a separate process. Use a fresh GUID in N format and an evaluator-only
// directory. Each process logs only its own controls and focus events.
using System;
using System.Drawing;
using System.Globalization;
using System.IO;
using System.Security.Cryptography;
using System.Text;
using System.Windows.Forms;

static class R5ParameterLab {
    static StreamWriter log;
    static int sequence;

    static string Digest(string text) {
        using (var sha = SHA256.Create()) {
            return BitConverter.ToString(sha.ComputeHash(Encoding.UTF8.GetBytes(text)))
                .Replace("-", "").ToLowerInvariant();
        }
    }

    static Form Make(string title, string region, int x, int y) {
        bool foreground = region == "foreground";
        var form = new Form {
            Text = title, StartPosition = FormStartPosition.Manual,
            Location = new Point(x, y), ClientSize = new Size(320, 152),
            FormBorderStyle = FormBorderStyle.FixedSingle, MaximizeBox = false,
            AutoScaleMode = AutoScaleMode.None
        };
        var name = new Label {
            Text = foreground ? "Activity window" : region == "east" ? "East / \u4e1c\u533a" : "West / \u897f\u533a",
            Location = new Point(16, 15), Size = new Size(285, 22)
        };
        var field = new TextBox {
            AccessibleName = foreground ? "Scratch pad" : "Level",
            Text = foreground ? "" : "50", Multiline = false, ReadOnly = false,
            Location = new Point(16, 48), Width = 280, TabIndex = 0
        };
        var status = new Label {
            Text = foreground ? "Use this field during the trial. Text is not logged." : "Waiting for a change",
            Location = new Point(16, 86), Size = new Size(285, 54)
        };
        form.Controls.AddRange(new Control[] { name, field, status });
        int changes = 0;
        string value = foreground ? "-" : field.Text, receipt = "-";
        Action<string> record = delegate(string kind) {
            log.WriteLine(String.Join("\t", new object[] {
                DateTime.UtcNow.Ticks, ++sequence, region, kind,
                form.ContainsFocus ? 1 : 0, field.Focused ? 1 : 0, changes, value, receipt
            }));
        };
        if (!foreground) {
            field.MaxLength = 10;
            field.TextChanged += delegate {
                changes++;
                int number;
                if (Int32.TryParse(field.Text, NumberStyles.AllowLeadingSign, CultureInfo.InvariantCulture, out number)
                    && number.ToString(CultureInfo.InvariantCulture) == field.Text) {
                    value = number.ToString(CultureInfo.InvariantCulture);
                    string ack = "ACK-" + Guid.NewGuid().ToString("N").Substring(0, 12).ToUpperInvariant();
                    receipt = Digest(ack);
                    status.Text = ack;
                } else {
                    value = "invalid";
                    receipt = "-";
                    status.Text = "Enter an integer";
                }
                record("change");
            };
        }
        form.Activated += delegate { record("activated"); };
        form.Deactivate += delegate { record("deactivated"); };
        field.GotFocus += delegate { record("focus-in"); };
        field.LostFocus += delegate { record("focus-out"); };
        form.Shown += delegate { record("shown"); };
        form.FormClosed += delegate { record("closed"); };
        return form;
    }

    [STAThread]
    static void Main(string[] args) {
        Guid id;
        bool foreground = args.Length == 2 && args[1] == "--foreground";
        if ((args.Length != 1 && !foreground) || !Guid.TryParseExact(args[0], "N", out id)) return;
        string key = id.ToString("N");
        string folder = Path.Combine(AppDomain.CurrentDomain.BaseDirectory, key);
        Directory.CreateDirectory(folder);
        string path = Path.Combine(folder, foreground ? "foreground.tsv" : "targets.tsv");
        if (File.Exists(path)) return;
        using (log = new StreamWriter(new FileStream(path, FileMode.CreateNew, FileAccess.Write, FileShare.Read),
                                      new UTF8Encoding(false))) {
            log.AutoFlush = true;
            log.WriteLine("utcTicks\tseq\twindow\tevent\tformFocus\tfieldFocus\tchanges\tvalue\treceiptSha256");
            Application.EnableVisualStyles();
            Rectangle area = Screen.PrimaryScreen.WorkingArea;
            string title = (foreground ? "R5 Activity " : "R5 Parameter ") + key.Substring(0, 8);
            using (Form main = Make(title, foreground ? "foreground" : "east", area.Left + 12,
                                    area.Top + (foreground ? 235 : 20)))
            using (Form second = foreground ? null : Make(title, "west", area.Left + 365, area.Top + 20))
            using (var timer = new Timer { Interval = 500 }) {
                if (second != null) main.Shown += delegate { second.Show(); };
                var elapsed = System.Diagnostics.Stopwatch.StartNew();
                timer.Tick += delegate {
                    if (elapsed.Elapsed.TotalMinutes < 4 && !File.Exists(Path.Combine(folder, "finish"))) return;
                    timer.Stop();
                    if (second != null && !second.IsDisposed) second.Close();
                    main.Close();
                };
                timer.Start();
                Application.Run(main);
            }
        }
    }
}
