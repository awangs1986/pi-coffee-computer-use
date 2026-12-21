// Interactive acceptance fixture. The form observes only events addressed to
// its own controls. No external input, window messaging or automation APIs.
using System;
using System.Windows.Forms;
using System.Drawing;
using System.Globalization;
using System.IO;

sealed class Cover : Form {
  protected override bool ShowWithoutActivation { get {return true;} }
  public Cover(Point point) {
    StartPosition=FormStartPosition.Manual;
    Text="Overlay";Location=point;ClientSize=new Size(130,75);ShowInTaskbar=false;
    FormBorderStyle=FormBorderStyle.FixedToolWindow;TopMost=true;
    Controls.Add(new Label {Text="Other window", Dock=DockStyle.Fill,TextAlign=ContentAlignment.MiddleCenter});
  }
}
sealed class CanvasStudy: Form {
  string value="0",draft="";
  bool editing;
  int clicks,changes;
  readonly string output;
  readonly Rectangle field=new Rectangle(40,92,240,68);
  readonly Timer ttl = new Timer {Interval=900000};
  readonly TextBox edit = new TextBox {Name="Note",AccessibleName="Note",Text="Original",Location=new Point(40,208),Size=new Size(240,30)};
  void Record() {
    var status=String.Join("|",new string[]{clicks.ToString(),changes.ToString(),value,editing?"editing":"idle",edit.Text=="Reviewed"?"reviewed":"unchanged"});
    File.AppendAllText(output,status+Environment.NewLine);
    Invalidate();
  }
  public CanvasStudy(string title,string path) {
    output=path;
    StartPosition=FormStartPosition.Manual;
    Text=title;Location=new Point(120,130);
    AutoScaleMode=AutoScaleMode.None; ClientSize=new Size(650,320);
    FormBorderStyle=FormBorderStyle.FixedSingle;DoubleBuffered=true;
    BackColor=Color.FromArgb(239,243,245);
    Controls.Add(edit);
    edit.TextChanged+=delegate{Record();};
    Shown+=delegate {
      new Cover(PointToScreen(new Point(440,52))).Show(this);
      ttl.Tick+=delegate{ Close(); };ttl.Start();Record();
    };
    KeyPreview=true;
    MouseClick+=delegate(object sender,MouseEventArgs e){
      if(!field.Contains(e.Location)||e.Button!=MouseButtons.Left)return;
      ActiveControl=null;Focus();clicks++;draft="";editing=true;Record();
    };
    KeyDown+=delegate(object sender,KeyEventArgs e){
      if(!editing)return;
      if(e.KeyCode==Keys.Escape){editing=false;Record();e.SuppressKeyPress=true;return;}
      if(e.KeyCode==Keys.Enter) {
        decimal parsed;
        if(decimal.TryParse(draft,NumberStyles.AllowLeadingSign|NumberStyles.AllowDecimalPoint,CultureInfo.InvariantCulture,out parsed)){
           changes++; value=parsed.ToString(CultureInfo.InvariantCulture);
        }
        editing=false;Record();e.SuppressKeyPress=true;
      }
    };
    KeyPress+=delegate(object sender,KeyPressEventArgs e){
      if(!editing)return;
      if(draft.Length<20 && "0123456789.-".IndexOf(e.KeyChar)>=0){draft+=e.KeyChar;Invalidate();}
      e.Handled=true;
    };
  }
  protected override void OnPaint(PaintEventArgs e) {
    base.OnPaint(e);
    using(Font heading=new Font("Segoe UI",15))
    using(Font amount=new Font("Consolas",21)){
      Graphics g=e.Graphics;
      g.DrawString("Custom painted number",heading,Brushes.Black,40,42);
      g.FillRectangle(editing?Brushes.Navy:Brushes.Teal,field);
      g.DrawString(editing?"Edit "+draft:value,amount,Brushes.White,50,108);
      g.DrawString("Note",heading,Brushes.Black,40,170);
      g.DrawString("Click the colored field. Type a decimal. Press Enter.",heading,Brushes.Black,40,260);
    }
  }
  [STAThread] static void Main(string[] args){
    if(args.Length!=2||File.Exists(args[1]))return;
    Application.EnableVisualStyles();
    Application.Run(new CanvasStudy(args[0],args[1]));
  }
}
