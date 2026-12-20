using System;
using System.Diagnostics;
using System.Runtime.InteropServices;
using Nefarius.ViGEm.Client.Targets.Xbox360;
using System.Collections.Generic;
using System.Collections.Concurrent;
using System.Threading;
using System.Web.Script.Serialization;
using Nefarius.ViGEm.Client;
using Nefarius.ViGEm.Client.Targets;

public sealed class CoffeePads : IDisposable {
    readonly List<IXbox360Controller> pads = new List<IXbox360Controller>();
    ViGEmClient client;
    readonly List<int> indices = new List<int>();
    public class Request { public string action; public int count; public long handle; public Frame[] frames; }
    public class Frame { public int ms; public Report[] pads; }
    [StructLayout(LayoutKind.Sequential)]
    public struct Report {
        public ushort buttons;
        public byte lt, rt;
        public short lx, ly, rx, ry;
    }
    [StructLayout(LayoutKind.Sequential)]
    struct State { public uint packet; public Report report; }
    [DllImport("xinput1_4.dll")] static extern uint XInputGetState(int index, out State state);
    [DllImport("user32.dll")] static extern IntPtr GetForegroundWindow();
    [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr handle, out uint pid);
    [DllImport("user32.dll")] static extern bool IsIconic(IntPtr handle);
    [DllImport("user32.dll")] static extern bool IsWindowVisible(IntPtr handle);

    void Set(int i,Report r) {
        var pad=pads[i];
        pad.ResetReport();
        pad.SetButtonsFull(r.buttons);
        pad.SetAxisValue(Xbox360Axis.LeftThumbX,r.lx);
        pad.SetAxisValue(Xbox360Axis.LeftThumbY,r.ly);
        pad.SetAxisValue(Xbox360Axis.RightThumbX,r.rx);
        pad.SetAxisValue(Xbox360Axis.RightThumbY,r.ry);
        pad.SetSliderValue(Xbox360Slider.LeftTrigger,r.lt);
        pad.SetSliderValue(Xbox360Slider.RightTrigger,r.rt);
        pad.SubmitReport();
    }
    bool Matches(Report[] reports) {
        for(int i=0;i<pads.Count;i++){
            State state;
            if(XInputGetState(indices[i],out state)!=0 ||
               !state.report.Equals(i<reports.Length ? reports[i] : new Report()))return false;
        }
        return true;
    }
    void Neutral(int attempts=50) {
        for(int i=0;i<pads.Count;i++)Set(i,new Report());
        for(int attempt=0;attempt<attempts;attempt++){
            if(Matches(new Report[0]))return;
            if(attempt==10)for(int i=0;i<pads.Count;i++)Set(i,new Report());
            Thread.Sleep(2);
        }
        throw new InvalidOperationException("release_unconfirmed");
    }
    public object Play(Frame[] frames,Func<bool> active) {
        if(pads.Count==0||frames==null||frames.Length<1||frames.Length>64)throw new InvalidOperationException();
        int duration=0;
        foreach(var frame in frames){
            if(frame.pads==null||frame.pads.Length<1||frame.pads.Length>pads.Count||
                frame.ms<16||frame.ms>750||(duration+=frame.ms)>15000)throw new InvalidOperationException();
        }
        var clock=Stopwatch.StartNew();
        double maxSkew=0;
        int end=0;
        try {
            foreach(var frame in frames){
                end+=frame.ms;
                if(clock.ElapsedMilliseconds>=end)throw new TimeoutException();
                double start=clock.Elapsed.TotalMilliseconds;
                for(int i=0;i<pads.Count;i++){
                    if(!active())throw new OperationCanceledException();
                    Set(i,i<frame.pads.Length ? frame.pads[i] : new Report());
                }
                maxSkew=Math.Max(maxSkew,clock.Elapsed.TotalMilliseconds-start);
                bool read=false;
                do {
                    if(!active())throw new OperationCanceledException();
                    if(!read)read=Matches(frame.pads);
                    Thread.Sleep(1);
                }while(clock.ElapsedMilliseconds<end);
                if(!read)throw new InvalidOperationException("xinput_mismatch");
            }
        } finally {Neutral();}
        return new {indices,neutral=true,framesRead=frames.Length,maxDispatchSpanMs=Math.Round(maxSkew,3)};
    }
    object Dispatch(Request req) {
        if(req.action=="open")return new {indices=Connect(req.count),neutral=true};
        var target=new IntPtr(req.handle);
        uint pid;
        if(req.action!="play"||target==IntPtr.Zero||GetWindowThreadProcessId(target,out pid)==0)
            throw new InvalidOperationException();
        return Play(req.frames,delegate {
            uint current;
            return GetForegroundWindow()==target && IsWindowVisible(target) && !IsIconic(target) &&
                GetWindowThreadProcessId(target,out current)!=0 && pid==current;
        });
    }

    public List<int> Connect(int count) {
        if (count < 1 || count > 2 || client != null) throw new InvalidOperationException();
        client = new ViGEmClient();

        for (int i=0; i<count; ++i) {
            var pad = client.CreateXbox360Controller();
            pad.AutoSubmitReport = false;
            pad.Connect();
            pads.Add(pad);
            int index;
            for (int attempt=0;;attempt++) {
                try { index = pad.UserIndex; break; }
                catch { if (attempt >= 40) throw; Thread.Sleep(25); }
            }
            if (index<0 || index>3 || indices.Contains(index)) throw new InvalidOperationException();
            indices.Add(index);
        }
        // ViGEm suppresses the initial zero report despite nonzero startup axes.
        // Change one least-significant stick bit before verifying exact neutral.
        for(int i=0;i<count;i++)Set(i,new Report{lx=1});
        Neutral();
        return indices;
    }
    public void Dispose() {
        foreach (var pad in pads) {
            try { pad.ResetReport(); pad.SubmitReport(); } catch {}
            try { pad.Disconnect(); } catch {}
        }
        if (client != null) client.Dispose();
    }
    public static void Serve() {
        var json = new JavaScriptSerializer();
        using (var claim = new Mutex(false, @"Global\PiCoffee.Xbox360.v1"))
        using (var session = new CoffeePads()) {
            try {
                if (!claim.WaitOne(0)) {
                    Console.WriteLine(json.Serialize(new { error="gamepad_busy" }));
                    return;
                }
            } catch (AbandonedMutexException) { /* the previous owner exited */ }
            var input=new BlockingCollection<string>(1);
            var clock=Stopwatch.StartNew();
            long heartbeat=0;
            var reader=new Thread(delegate(){
                try {
                    string line;
                    while ((line=Console.ReadLine())!=null){
                        Interlocked.Exchange(ref heartbeat,clock.ElapsedMilliseconds);
                        if(line.Length>0 && !input.TryAdd(line))break;
                    }
                } finally {input.CompleteAdding();}
            });
            reader.IsBackground=true;
            reader.Start();
            // The pipe can remain open while the owner is hung. The bus
            // also disconnects the devices on hard process termination.
            using (var watchdog=new Timer(delegate {
                if(clock.ElapsedMilliseconds-Interlocked.Read(ref heartbeat)>2000)Process.GetCurrentProcess().Kill();
            },null,100,100)) {
                foreach(var line in input.GetConsumingEnumerable()){
                    var req=json.Deserialize<Request>(line);
                    try { Console.WriteLine(json.Serialize(session.Dispatch(req))); }
                    catch {
                        if(req.action!="open")throw;
                        Console.WriteLine(json.Serialize(new { error="gamepad_open_failed" }));
                        break;
                    }
                }
            }
        }
    }
}
