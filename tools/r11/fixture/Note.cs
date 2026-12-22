// Isolated acceptance fixture. Only this form's own edit and save events matter.
using System;
using System.Drawing;
using System.IO;
using System.Text;
using System.Windows.Forms;

sealed class NoteFixture : Form {
    static readonly UTF8Encoding Utf8 = new UTF8Encoding(false, true);
    readonly string path;
    readonly bool reopened;
    readonly TextBox note = new TextBox {
        Name = "Note", AccessibleName = "Note", Multiline = false,
        Location = new Point(24, 44), Size = new Size(552, 32), TabIndex = 0
    };
    readonly Label status = new Label {
        Location = new Point(24, 96), Size = new Size(552, 40)
    };
    readonly Timer timeout = new Timer { Interval = 240000 };
    readonly Timer afterSave = new Timer { Interval = 20000 };
    int saves;

    void Record(string state) {
        File.AppendAllText(path + ".log", state + "|saves=" + saves + Environment.NewLine, Utf8);
    }

    NoteFixture(string title, string file) {
        path = file;
        reopened = File.Exists(path);
        string journal = path + ".log";
        if (reopened && File.Exists(journal)) {
            if (!File.ReadAllText(journal, Utf8).StartsWith("draft|saves=0" + Environment.NewLine, StringComparison.Ordinal))
                throw new IOException("Foreign log");
        } else {
            using (File.Open(journal, FileMode.CreateNew, FileAccess.Write, FileShare.None)) { }
        }
        Text = title;
        StartPosition = FormStartPosition.CenterScreen;
        FormBorderStyle = FormBorderStyle.FixedSingle;
        MaximizeBox = false;
        ClientSize = new Size(600, 148);
        Font = new Font("Segoe UI", 12);
        note.ReadOnly = reopened;
        note.Text = reopened ? File.ReadAllText(path, Utf8) : "Draft";
        status.Text = reopened ? "Reopened from disk (read only)" : "Ctrl+S to save";
        Controls.Add(note);
        Controls.Add(status);
        timeout.Tick += delegate { Close(); };
        afterSave.Tick += delegate { Close(); };
        Shown += delegate {
            Record(reopened ? "reopened" : "draft");
            if (reopened) timeout.Interval = 90000;
            timeout.Start();
        };
        FormClosed += delegate {
            timeout.Dispose();
            afterSave.Dispose();
            Record(reopened ? "closed-readonly" : "closed");
        };
    }

    protected override bool ProcessCmdKey(ref Message msg, Keys keyData) {
        if (keyData != (Keys.Control | Keys.S)) return base.ProcessCmdKey(ref msg, keyData);
        if (reopened || note.ReadOnly) return true;
        try {
            byte[] contents = Utf8.GetBytes(note.Text);
            using (var file = new FileStream(path, FileMode.CreateNew, FileAccess.Write, FileShare.None)) {
                file.Write(contents, 0, contents.Length);
                file.Flush(true);
            }
            saves++;
            note.ReadOnly = true;
            afterSave.Start();
            status.Text = "Saved (read only)";
            Record("saved");
        } catch (IOException) {
            note.ReadOnly = true;
            status.Text = "Write or log failed";
            Record("write-or-log-failed");
        } catch (UnauthorizedAccessException) {
            note.ReadOnly = true;
            status.Text = "Access denied";
            Record("denied");
        }
        return true;
    }

    [STAThread]
    static int Main(string[] args) {
        if (args.Length != 2 || String.IsNullOrWhiteSpace(args[0]) || String.IsNullOrWhiteSpace(args[1])) return 2;
        try {
            Application.EnableVisualStyles();
            Application.SetUnhandledExceptionMode(UnhandledExceptionMode.ThrowException);
            using (var form = new NoteFixture(args[0], Path.GetFullPath(args[1]))) Application.Run(form);
            return 0;
        } catch (Exception) { return 1; }
    }
}
