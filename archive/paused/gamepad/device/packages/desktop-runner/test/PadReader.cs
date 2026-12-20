// Device-only acceptance. The runner executes this in its noninteractive session.
// Sample XInput from a separate thread, independently of the worker's receipts.
using System;
using System.Diagnostics;
using System.Runtime.InteropServices;
using System.Threading;
using System.Web.Script.Serialization;

public static class PadReader {
    [StructLayout(LayoutKind.Sequential)]
    public struct State {
        public uint packet;
        public ushort buttons;
        public byte lt, rt;
        public short lx, ly, rx, ry;
    }
    [DllImport("xinput1_4.dll")] static extern uint XInputGetState(int index, out State state);
    static State Read(int i){
        State s;
        if (XInputGetState(i,out s)!=0) throw new Exception("Disconnected");
        return s;
    }
    public static void Check(){
        if (Process.GetCurrentProcess().SessionId!=0) throw new Exception("Isolated runner required");
        var json=new JavaScriptSerializer();
        using(var pads=new CoffeePads()){
            var slots=pads.Connect(2);
            bool first=false,second=false;
            var stop=new ManualResetEvent(false);
            var sampler=new Thread(delegate(){
                while(!stop.WaitOne(3)){
                    var a=Read(slots[0]);
                    var b=Read(slots[1]);
                    if(a.buttons==4096 && a.lx==12345 && a.rt==0 && b.buttons==8192 && b.rt==190 && b.lx==0) first=true;
                    if(first && a.buttons==0 && a.lx==0 && b.buttons==0 && b.rt==0 && b.ly==-555) second=true;
                }
            });
            sampler.Start();
            var frames=json.Deserialize<CoffeePads.Frame[]>(@"[{""ms"":170,""pads"":[{""buttons"":4096,""lx"":12345},{""buttons"":8192,""rt"":190}]},
                {""ms"":100,""pads"":[{},{""ly"":-555}]}]");
            try {Console.WriteLine(json.Serialize(pads.Play(frames,()=>true)));}
            finally {stop.Set();sampler.Join();}
            if(!first||!second||Read(slots[1]).ly!=0)throw new Exception("XInput sequence failed");
            Console.WriteLine("Dual XInput independent motion and release passed");
        }
    }
}
