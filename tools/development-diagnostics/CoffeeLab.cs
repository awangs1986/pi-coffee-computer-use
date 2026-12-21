// Disposable 153 sample. The only editable value is internal to this process.
// It does not send input, read other windows, change system audio or store answers.
using System;
using System.IO;
using System.Drawing;
using System.Text;
using System.Security.Cryptography;
using System.Diagnostics;
using System.Runtime.InteropServices;
using System.Windows.Forms;

static class CoffeeLab {
    [DllImport("user32.dll")] static extern IntPtr GetForegroundWindow();
    [DllImport("user32.dll")] static extern bool SetProcessDpiAwarenessContext(IntPtr mode);
    static string folder, title;
    static Form east, west;
    static int eCount, wCount, eValue=50, wValue=50, focusChanges, pointerChanges;
    static string receipt="";
    static bool armed, westAtStart, westAtEvent, eastAtEvent;
    static Point lastPoint;
    static IntPtr lastForeground;
    static readonly Stopwatch elapsed=Stopwatch.StartNew();
    static readonly string[] colors={"BLUE","GREEN","ORANGE","PURPLE","YELLOW","RED"};
    static string Hash(string value) {
        using(var sha=SHA256.Create()){
            return BitConverter.ToString(sha.ComputeHash(Encoding.UTF8.GetBytes(value))).Replace("-","").ToLowerInvariant();
        }
    }
    static string RandomText(int n){return Guid.NewGuid().ToString("N").Substring(0,n).ToUpperInvariant();}
    static void Emit(string kind, string value){
        File.AppendAllText(Path.Combine(folder,kind),value+"\n",new UTF8Encoding(false));
    }
    static int B(bool v){return v?1:0;}
    static void Sample() {
        var pointer=Cursor.Position;
        var front=GetForegroundWindow();
        if(armed){
            if(pointer!=lastPoint)pointerChanges++;
            if(front!=lastForeground)focusChanges++;
        }
        lastPoint=pointer;lastForeground=front;
    }
    static void Snapshot(string phase){
        Sample();
        Emit("events.tsv",String.Join("\t",new object[]{phase,elapsed.ElapsedMilliseconds,eCount,wCount,eValue,wValue,
            B(westAtStart),B(westAtEvent),B(eastAtEvent),B(GetForegroundWindow()==west.Handle),focusChanges,pointerChanges,
            receipt==""?"-":Hash(receipt)}));
    }
    static Label Label(Form f,string text,int x,int y,int w,int h){
        var item=new Label{Text=text,Location=new Point(x,y),Size=new Size(w,h),
            TextAlign=ContentAlignment.MiddleLeft};
        f.Controls.Add(item);return item;
    }
    static Form Make(bool isEast,int color){
        var f=new Form{Text=title,FormBorderStyle=FormBorderStyle.FixedSingle,MaximizeBox=false,MinimizeBox=false,
           AutoScaleMode=AutoScaleMode.None,ClientSize=new Size(400,312),StartPosition=FormStartPosition.Manual,
           BackColor=Color.White,ForeColor=Color.FromArgb(16,43,66),Font=new Font("Microsoft YaHei UI",11.0f)};
        int gap=Screen.PrimaryScreen.WorkingArea.Width/2;
        f.Location=new Point(isEast?15:gap+4,42);
        string region=isEast?"东区":"西区";
        string code=RandomText(10);
        var swatch=colors[color];
        var signature=region+"|"+code+"|"+swatch;
        Emit("challenge.tsv",(isEast?"east":"west")+"\t"+Hash(signature));
        Label(f,region+"    "+code+"    "+swatch,16,8,370,36);
        var volume=Label(f,"Volume 50",16,47,180,32);
        var button=new Button{Text="Lower one step",Location=new Point(194,45),Size=new Size(186,38)};
        f.Controls.Add(button);
        var note=Label(f,"Waiting",16,90,362,30);
        button.Click+=delegate{
            if(isEast){eCount++;eValue--;}else{wCount++;wValue--;}
            westAtEvent=GetForegroundWindow()==west.Handle;
            eastAtEvent=GetForegroundWindow()==east.Handle;
            volume.Text="Volume "+(isEast?eValue:wValue);
            receipt="ACK-"+RandomText(10);
            note.Text=receipt;
            Snapshot(isEast?"east-click":"west-click");
        };
        string visual="LOT"+RandomText(5);
        Emit("visual.tsv",(isEast?"east":"west")+"\t"+Hash(visual));
        // Drawn-only text with no accessible name. Magenta is outside the requested ROI.
        f.Paint+=delegate(object sender,PaintEventArgs e){
            var g=e.Graphics;
            g.FillRectangle(Brushes.Magenta,340,139,45,135);
            g.FillRectangle(Brushes.Navy,22,148,284,118);
            using(var font=new Font("Consolas",24,FontStyle.Bold))
                g.DrawString(visual,font,Brushes.White,26,152);
            g.FillRectangle(Brushes.Lime,52,218,42,32);
            g.FillRectangle(Brushes.Orange,204,218,42,32);
        };
        f.Shown+=delegate{
            var r=f.RectangleToScreen(f.ClientRectangle);
            var b=f.Bounds;
            Emit("layout.tsv",String.Join("\t",new object[]{isEast?"east":"west",r.X-b.X+22,r.Y-b.Y+148,284,118,b.Width,b.Height,Screen.AllScreens.Length}));
        };
        return f;
    }
    [STAThread]static void Main(string[] args){
        Guid id;if(args.Length!=1 || !Guid.TryParseExact(args[0],"N",out id))return;
        folder=Path.Combine(AppDomain.CurrentDomain.BaseDirectory,id.ToString("N"));
        if(Directory.Exists(folder))return;
        Directory.CreateDirectory(folder);
        title="远端核对 "+args[0].Substring(0,8);
        SetProcessDpiAwarenessContext(new IntPtr(-4));
        Application.EnableVisualStyles();
        int idx=Guid.NewGuid().ToByteArray()[0]%colors.Length;
        east=Make(true,idx);west=Make(false,(idx+3)%colors.Length);
        var clock=new Timer{Interval=40};
        clock.Tick+=delegate{
            if(!armed&&elapsed.ElapsedMilliseconds>1500){
                Sample();westAtStart=lastForeground==west.Handle;armed=true;Snapshot("ready");
            }
            if(armed)Sample();
            if(File.Exists(Path.Combine(folder,"sample"))){
                File.Delete(Path.Combine(folder,"sample"));Snapshot("observed");
            }
            if(elapsed.ElapsedMilliseconds>240000||File.Exists(Path.Combine(folder,"finish"))){
                clock.Stop();Snapshot("end");west.Close();east.Close();
            }
        };
        east.Shown+=delegate{west.Show();clock.Start();};
        Application.Run(east);
        clock.Dispose();File.WriteAllText(Path.Combine(folder,"closed"),"closed");
    }
}
