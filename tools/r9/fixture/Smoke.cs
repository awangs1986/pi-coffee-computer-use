// Disposable Windows 2D scene. Only its own mouse events advance the page.
// Renderer selection is explicit. A failed backend never falls back to GDI.
using System;
using System.Diagnostics;
using System.Drawing;
using System.Drawing.Imaging;
using System.IO;
using System.Runtime.InteropServices;
using System.Windows.Forms;

sealed class Smoke : Form {
    const int W=640,H=360;
    readonly Bitmap canvas=new Bitmap(W,H,PixelFormat.Format32bppArgb);
    readonly byte[] pixels=new byte[4*W*H];
    readonly Timer timer=new Timer { Interval=110 };
    readonly Stopwatch ttl=Stopwatch.StartNew();
    readonly string backend,log;
    readonly bool rejectPrint;
    readonly Rectangle button;
    readonly int startCode,endCode;
    readonly Font title=new Font("Segoe UI",20,FontStyle.Bold);
    readonly Font number=new Font("Consolas",22,FontStyle.Bold);
    readonly Font label=new Font("Segoe UI",12,FontStyle.Bold);
    int frame,clicks,hits;
    IDisposable device;
    Action<byte[]> draw;
    [DllImport("user32.dll")] static extern bool SetProcessDpiAwarenessContext(IntPtr mode);
    [DllImport("kernel32.dll")] static extern uint SetErrorMode(uint mode);
    protected override CreateParams CreateParams {
        get { var c=base.CreateParams; c.ClassStyle|=0x20;return c; }
    }
    void Record(string state){ File.AppendAllText(log,state+Environment.NewLine); }
    // Reproduce a surface that presents content but does not implement
    // WM_PRINT. This only affects the disposable sample's own message loop.
    protected override void WndProc(ref Message m){
        if(rejectPrint && (m.Msg==0x317||m.Msg==0x318)){m.Result=IntPtr.Zero;return;}
        base.WndProc(ref m);
    }
    Smoke(string api,string id,bool noPrint) {
        rejectPrint=noPrint;
        backend=api;log=Path.GetFullPath(id+".log");
        using(File.Open(log,FileMode.CreateNew,FileAccess.Write)){}
        var rnd=new Random(Guid.NewGuid().GetHashCode());
        startCode=rnd.Next(100,500);endCode=rnd.Next(500,1000);
        button=new Rectangle(rnd.Next(178,302),191,192,66);
        Text="Orbit Lab "+id;
        AutoScaleMode=AutoScaleMode.None;StartPosition=FormStartPosition.Manual;
        Location=new Point(150+rnd.Next(0,330),90+rnd.Next(0,230));
        FormBorderStyle=FormBorderStyle.FixedSingle;
        MaximizeBox=false; ClientSize=new Size(W,H);
        SetStyle(ControlStyles.Opaque|ControlStyles.UserPaint|ControlStyles.AllPaintingInWmPaint,true);
        timer.Tick+=delegate{
            if(ttl.Elapsed.TotalMinutes>18){Close();return;}
            PaintFrame();
        };
    }
    protected override void OnShown(EventArgs e){
        base.OnShown(e);
        if(ClientSize!=new Size(W,H))throw new Exception("client-size");
        string info;
        switch(backend){
            case "dx11":var a=new Dx11(Handle,W,H);device=a;draw=a.Draw;info=a.Info;break;
            case "dx12":var b=new Dx12(Handle,W,H);device=b;draw=b.Draw;info=b.Info;break;
            case "gl":var c=new OpenGL(Handle,W,H);device=c;draw=c.Draw;info=c.Info;break;
            case "vk":var d=new Vulkan(Handle,W,H);device=d;draw=d.Draw;info=d.Info;break;
            case "2d":info="GDI+";draw=delegate{Invalidate();Update();};break;
            default:throw new ArgumentException();
        }
        PaintFrame();
        Record("ready|"+backend+"|"+info+(rejectPrint?" WM_PRINT disabled":"")+"|"+startCode);
        timer.Start();
    }
    protected override void OnPaint(PaintEventArgs e){
        if(backend=="2d")e.Graphics.DrawImageUnscaled(canvas,0,0);
    }
    protected override void OnMouseDown(MouseEventArgs e) {
        if(e.Button!=MouseButtons.Left)return;
        clicks++;
        if(hits==0 && button.Contains(e.Location))hits++;
        PaintFrame();
        Record("press|"+clicks+"|"+hits+"|"+(hits>0?endCode:startCode)+"|"+frame);
    }
    protected override void OnMouseUp(MouseEventArgs e){
        if(e.Button==MouseButtons.Left)Record("release|"+clicks+"|"+hits);
    }
    void PaintFrame() {
        bool done=hits>0;frame++;
        using(var g=Graphics.FromImage(canvas)){
            g.Clear(Color.FromArgb(13,22,43));
            for(int i=0;i<53;i++){
                int x=(i*287+13)%W,y=(i*53+41)%H;
                g.FillRectangle(Brushes.CadetBlue,x,y,2,2);
            }
            g.DrawString("ORBIT   /   02",label,Brushes.LightSteelBlue,26,20);
            g.DrawString(done?"DECK OPEN":"FLIGHT DECK",title,Brushes.White,189,69);
            g.DrawString("CODE  "+(done?endCode:startCode),number,Brushes.Gold,213,119);
            g.FillRectangle(done?Brushes.LightGreen:Brushes.Turquoise,button);
            g.DrawString(done?"READY":"START",title,Brushes.MidnightBlue,button.X+46,button.Y+13);
            g.FillRectangle(Brushes.DarkSlateGray,105,282,440,7);
            g.FillRectangle(Brushes.Orange,105+(frame*11)%395,282,45,7);
            g.DrawString("SECTOR   4",label,Brushes.LightSteelBlue,496,314);
        }
        var data=canvas.LockBits(new Rectangle(0,0,W,H),ImageLockMode.ReadOnly,PixelFormat.Format32bppArgb);
        try{Marshal.Copy(data.Scan0,pixels,0,pixels.Length);}finally{canvas.UnlockBits(data);}
        var dx=device as Dx11;
        bool hidden=dx!=null && dx.Occluded;
        draw(pixels);
        if(dx!=null && hidden!=dx.Occluded)Record(dx.Occluded?"display|occluded":"display|visible");
    }
    protected override void OnFormClosed(FormClosedEventArgs e){
        timer.Stop();timer.Dispose();if(device!=null)device.Dispose();
        canvas.Dispose();title.Dispose();number.Dispose();label.Dispose();base.OnFormClosed(e);
    }
    [STAThread] static int Main(string[] args){
        if((args.Length!=2 && (args.Length!=3||args[2]!="noPrint"))||!System.Text.RegularExpressions.Regex.IsMatch(args[1],"^[A-Za-z0-9]{2,20}$")||File.Exists(args[1]+".log"))return 2;
        SetErrorMode(3);SetProcessDpiAwarenessContext(new IntPtr(-4));
        Application.SetUnhandledExceptionMode(UnhandledExceptionMode.ThrowException);
        if(args[0]=="gl"){
            Environment.SetEnvironmentVariable("GALLIUM_DRIVER","llvmpipe");
            Environment.SetEnvironmentVariable("LP_NUM_THREADS","2");
        }
        if(args[0]=="vk"){
            string manifest=Path.GetFullPath("lvp_icd.x86_64.json");
            if(File.Exists(manifest)){
                Environment.SetEnvironmentVariable("VK_ICD_FILENAMES",manifest);
                Environment.SetEnvironmentVariable("VK_DRIVER_FILES",manifest);
                Environment.SetEnvironmentVariable("LP_NUM_THREADS","2");
            }
        }
        try{Application.Run(new Smoke(args[0],args[1],args.Length==3));return 0;}
        catch(Exception e){File.AppendAllText(args[1]+".log","error|"+e.GetType().Name+"|"+e.Message+"\n");return 1;}
    }
}
