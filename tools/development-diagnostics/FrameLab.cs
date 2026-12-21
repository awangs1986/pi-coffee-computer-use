// Windows-only disposable GDI / D3D11 comparison. Adapted from the repository's
// test/DxHarness.cs. No input handling, injection, window activation or capture.
using System;
using System.Diagnostics;
using System.Drawing;
using System.IO;
using System.Runtime.InteropServices;
using System.Windows.Forms;
using P = System.IntPtr;
sealed class FrameLab : Form {
    const int W=400,H=312,X=22,Y=148;
    readonly string root;
    readonly Timer tick=new Timer();
    readonly Stopwatch age=Stopwatch.StartNew();
    readonly int salt=Guid.NewGuid().ToByteArray()[0];
    int frames,mark,prior=-1;
    readonly bool dx;
    readonly uint[] pixels=new uint[W*H];
    P chain,device,ctx,surface;
    string renderer="gdi";
    [DllImport("user32.dll")] static extern bool SetProcessDpiAwarenessContext(P mode);
    [DllImport("kernel32.dll")] static extern uint SetErrorMode(uint mode);
    [StructLayout(LayoutKind.Sequential)] struct Desc {
        public uint w,h,num,den,format,order,scale,samples,quality,usage,buffers;
        public P window;
        public int windowed,swap,flags;
    }
    [DllImport("d3d11.dll")] static extern int D3D11CreateDeviceAndSwapChain(P adapter,int type,P soft,uint flags,P levels,uint count,uint sdk,ref Desc d,out P swap,out P dev,out uint level,out P ctx);
    delegate int Buffer(P self,uint index,ref Guid id,out P target);
    delegate int Present(P self,uint interval,uint flags);
    delegate void Upload(P self,P surface,uint slot,P box,P src,uint pitch,uint depth);
    static T Fn<T>(P p,int i) where T:class {
        return (T)(object)Marshal.GetDelegateForFunctionPointer(Marshal.ReadIntPtr(Marshal.ReadIntPtr(p),i*P.Size),typeof(T));
    }
    void Record(string path,string line){File.AppendAllText(Path.Combine(root,path),line+"\n");}
    void StartGpu(){
        uint level;
        Desc d=new Desc{w=W,h=H,den=1,format=28,samples=1,usage=32,buffers=2,window=Handle,windowed=1,swap=4};
        renderer="hardware";
        int hr=D3D11CreateDeviceAndSwapChain(P.Zero,1,P.Zero,0,P.Zero,0,7,ref d,out chain,out device,out level,out ctx);
        if(hr<0){
            Record("device.tsv","hardware\t"+hr.ToString("X8"));
            renderer="warp";
            hr=D3D11CreateDeviceAndSwapChain(P.Zero,5,P.Zero,0,P.Zero,0,7,ref d,out chain,out device,out level,out ctx);
        }
        Marshal.ThrowExceptionForHR(hr);
        Record("device.tsv",renderer+"\t"+level.ToString("X"));
        Guid iid=new Guid("6f15aaf2-d208-4e89-9ab4-489535d34f9c");
        Marshal.ThrowExceptionForHR(Fn<Buffer>(chain,9)(chain,0,ref iid,out surface));
    }
    void Box(Graphics g,int x,int y,int w,int h,Color c){
        if(g!=null){using(var b=new SolidBrush(c))g.FillRectangle(b,x,y,w,h);return;}
        uint v=0xff000000u|((uint)c.B<<16)|((uint)c.G<<8)|c.R;
        for(int j=y;j<y+h;j++)for(int i=x;i<x+w;i++)pixels[j*W+i]=v;
    }
    void Draw(Graphics g){
        Box(g,0,0,W,H,Color.White);
        Box(g,340,139,45,135,Color.Magenta);
        Box(g,X,Y,284,118,Color.Navy);
        Box(g,X+30,Y+70,42,32,Color.Lime);
        Box(g,X+182,Y+70,42,32,Color.Orange);
        for(int i=0;i<8;i++) Box(g,X+16+i*32,Y+13,24,32,
                                  (mark&(1<<i))!=0 ? Color.White : Color.Red);
    }
    protected override void OnPaint(PaintEventArgs e){
        if(!dx)Draw(e.Graphics);
    }
    protected override void OnPaintBackground(PaintEventArgs e){}
    protected override void WndProc(ref Message message){
        // A window may receive WM_PRINT or WM_PRINTCLIENT when PrintWindow
        // runs. Recording the current marker is independent of image decoding.
        if(frames>0 && (message.Msg==0x317 || message.Msg==0x318))
            Record("printed.tsv",DateTime.UtcNow.Ticks+"\t"+frames+"\t"+mark);
        base.WndProc(ref message);
    }
    void Frame(){
        if(age.ElapsedMilliseconds>180000||File.Exists(Path.Combine(root,"finish"))){Close();return;}
        mark=(salt+(int)(age.ElapsedMilliseconds/1350)*73)&255;
        if(dx){
            Draw(null);
            var pin=GCHandle.Alloc(pixels,GCHandleType.Pinned);
            try{Fn<Upload>(ctx,48)(ctx,surface,0,P.Zero,pin.AddrOfPinnedObject(),W*4,0);}
            finally{pin.Free();}
            int hr=Fn<Present>(chain,8)(chain,1,0);
            Marshal.ThrowExceptionForHR(hr);
            if(hr!=0){Record("present.tsv",hr.ToString("X8"));return;}
        }else Refresh();
        frames++;
        if(mark!=prior || frames%5==0){
            Record("frames.tsv",DateTime.UtcNow.Ticks+"\t"+frames+"\t"+mark);
            prior=mark;
        }
    }
    protected override void OnShown(EventArgs e){
        base.OnShown(e);
        if(dx)StartGpu();
        Rectangle r=RectangleToScreen(ClientRectangle);
        Record("layout.tsv",String.Join("\t",new object[]{renderer,r.X-Left+X,r.Y-Top+Y,284,118,Width,Height,Screen.AllScreens.Length}));
        Frame();tick.Start();
    }
    FrameLab(string dir,bool useDx,string id){
        root=dir;dx=useDx;
        Text="Coffee "+(dx?"D3D11":"GDI")+" "+id.Substring(0,8);
        FormBorderStyle=FormBorderStyle.FixedSingle;MaximizeBox=false;MinimizeBox=false;
        StartPosition=FormStartPosition.Manual;Location=new Point(15,42);
        AutoScaleMode=AutoScaleMode.None;ClientSize=new Size(W,H);
        tick.Interval=90;tick.Tick+=delegate{Frame();};
    }
    protected override void Dispose(bool disposing){
        if(disposing){
            tick.Dispose();
            foreach(P v in new[]{surface,ctx,chain,device})if(v!=P.Zero)Marshal.Release(v);
            surface=ctx=chain=device=P.Zero;
        }
        base.Dispose(disposing);
    }
    [STAThread] static void Main(string[] args){
        SetErrorMode(3);SetProcessDpiAwarenessContext(new P(-4));
        Application.SetUnhandledExceptionMode(UnhandledExceptionMode.ThrowException);
        Guid id;
        if(args.Length!=2||!Guid.TryParseExact(args[0],"N",out id)||(args[1]!="gdi"&&args[1]!="dx11"))return;
        string dir=Path.Combine(AppDomain.CurrentDomain.BaseDirectory,id.ToString("N"));
        if(Directory.Exists(dir))return;
        Directory.CreateDirectory(dir);
        try{
            Application.EnableVisualStyles();
            using(var stage=new FrameLab(dir,args[1]=="dx11",args[0]))Application.Run(stage);
        }catch(Exception e){File.WriteAllText(Path.Combine(dir,"error"),e.GetType().Name+" "+e.HResult.ToString("X8"));}
        finally{File.WriteAllText(Path.Combine(dir,"closed"),"closed");}
    }
}
