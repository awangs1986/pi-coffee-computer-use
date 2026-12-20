// Local IPC only. The SSH process never acquires an interactive token.
// The scheduled desktop client has to match both this account and the selected login session.
using System;
using System.Diagnostics;
using System.IO;
using System.IO.Pipes;
using System.Runtime.InteropServices;
using System.Security.AccessControl;
using System.Security.Principal;
using System.Threading.Tasks;
using Microsoft.Win32.SafeHandles;

public static class CoffeePipe {
    [DllImport("kernel32.dll",SetLastError=true)]
    static extern bool GetNamedPipeClientProcessId(SafePipeHandle handle, out uint id);

    [StructLayout(LayoutKind.Sequential)]
    struct Attributes {
        public int size;
        public IntPtr descriptor;
        public int inherit;
    }
    [DllImport("kernel32.dll",EntryPoint="CreateNamedPipeW",CharSet=CharSet.Unicode,SetLastError=true)]
    static extern SafePipeHandle CreatePipe(string path,uint access,uint mode,uint instances,
        uint output,uint input,uint timeout,ref Attributes security);
    public static NamedPipeServerStream Listen(string name) {
        if(!System.Text.RegularExpressions.Regex.IsMatch(name,@"^[a-z0-9-]{1,75}$"))
            throw new ArgumentException("pipe name");
        var acl = new PipeSecurity();
        acl.SetAccessRuleProtection(true,false);
        acl.AddAccessRule(new PipeAccessRule(WindowsIdentity.GetCurrent().User,
            PipeAccessRights.FullControl,AccessControlType.Allow));
        // The SSH user itself can have a Network logon SID. Reject remote
        // transports at the pipe boundary, without denying that local user.
        var descriptor=GCHandle.Alloc(acl.GetSecurityDescriptorBinaryForm(),GCHandleType.Pinned);
        try {
            var attrs=new Attributes{size=Marshal.SizeOf(typeof(Attributes)),descriptor=descriptor.AddrOfPinnedObject()};
            const uint duplex=3, firstInstance=0x80000, overlapped=0x40000000, rejectRemote=8;
            var h=CreatePipe("\\\\.\\pipe\\"+name,duplex|firstInstance|overlapped,rejectRemote,1,32768,32768,0,ref attrs);
            if(h.IsInvalid)throw new System.ComponentModel.Win32Exception(Marshal.GetLastWin32Error());
            try{return new NamedPipeServerStream(PipeDirection.InOut,true,false,h);}
            catch{h.Dispose();throw;}
        } finally {descriptor.Free();}
    }
    public static void Validate(NamedPipeServerStream pipe,int session,int timeout) {
        var conn=pipe.BeginWaitForConnection(null,null);
        if(!conn.AsyncWaitHandle.WaitOne(timeout))throw new TimeoutException();
        pipe.EndWaitForConnection(conn);
        uint pid;
        if(!GetNamedPipeClientProcessId(pipe.SafePipeHandle,out pid))throw new UnauthorizedAccessException();
        using(var client=Process.GetProcessById(checked((int)pid))) {
            if(client.SessionId!=session)throw new UnauthorizedAccessException();
        }
    }
    [DllImport("kernel32.dll",SetLastError=true)]
    static extern IntPtr GetStdHandle(int type);
    public static void Relay(NamedPipeServerStream pipe) {
        // No line parsing, shell interpolation or console encoding on the data path.
        // Do not use the legacy console stream for a redirected SSH pipe.
        // The process owns STD_INPUT_HANDLE. Never close it through this wrapper.
        var stdin=new SafeFileHandle(GetStdHandle(-10),false);
        if(stdin.IsInvalid)throw new IOException("No SSH input stream");
        var input=new FileStream(stdin,FileAccess.Read,16384,false);
        var up=input.CopyToAsync(pipe,16384);
        var down=pipe.CopyToAsync(Console.OpenStandardOutput(),16384);
        Task.WaitAny(up,down);
    }
}
