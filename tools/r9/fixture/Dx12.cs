// Windows x64 fixture. The same top-down BGRA pixels as the other presenters
// go through an upload heap, a D3D12 direct queue and a flip-discard chain.
// COM dispatch follows the Windows SDK d3d12.h / dxgi1_4.h vtable order.
using System;
using System.Diagnostics;
using System.Runtime.InteropServices;
using System.Threading;
using P = System.IntPtr;

sealed class Dx12 : IDisposable
{
    const uint Bgra8 = 87, CopyDest = 0x400, PresentState = 0, GenericRead = 0xac3;
    const uint FeatureLevel11 = 0xb000;
    readonly int rowBytes, pitch, rows;
    readonly P[] buffers = new P[2];
    readonly System.Collections.Generic.List<P> owned = new System.Collections.Generic.List<P>();
    P queue, chain, allocator, list, upload, fence;
    ulong submitted;
    CopyLocation source;
    public string Info { get; private set; }

    [StructLayout(LayoutKind.Sequential)] struct SwapDesc {
        public uint Width, Height, Format, Stereo, Samples, Quality, Usage, Count, Scaling, Effect, Alpha, Flags;
    }
    [StructLayout(LayoutKind.Sequential)] struct QueueDesc {
        public uint Type, Priority, Flags, NodeMask;
    }
    [StructLayout(LayoutKind.Sequential)] struct HeapProps {
        public uint Type, PageProperty, Pool, CreationMask, VisibleMask;
    }
    [StructLayout(LayoutKind.Sequential)] struct ResourceDesc {
        public uint Dimension;
        public ulong Alignment, Width;
        public uint Height;
        public ushort DepthOrArray, MipLevels;
        public uint Format, Samples, Quality, Layout, Flags;
    }
    [StructLayout(LayoutKind.Sequential)] struct ReadRange {
        public UIntPtr Begin, End;
    }
    [StructLayout(LayoutKind.Sequential)] struct CopyLocation {
        public P Resource;
        public uint Type;
        // PlacedFootprint starts at byte 16. The destination uses the same
        // union with SubresourceIndex=0 in its first four bytes.
        public ulong Offset;
        public uint Format, Width, Height, Depth, RowPitch;
    }
    [StructLayout(LayoutKind.Sequential)] struct Barrier {
        public uint Type, Flags;
        public P Resource;
        public uint Subresource, Before, After;
    }

    [DllImport("dxgi.dll")] static extern int CreateDXGIFactory1(ref Guid iid, out P factory);
    [DllImport("d3d12.dll")] static extern int D3D12CreateDevice(P adapter, uint level, ref Guid iid, out P dev);
    delegate int EnumWarpAdapter(P factory, ref Guid iid, out P warp);
    delegate int CreateQueue(P dev, ref QueueDesc desc, ref Guid iid, out P queue);
    delegate int CreateSwapForHwnd(P factory, P queue, P hwnd, ref SwapDesc desc, P fullScreen, P output, out P swap);
    delegate int GetBuffer(P swap, uint idx, ref Guid iid, out P resource);
    delegate int CreateAllocator(P dev, uint type, ref Guid iid, out P alloc);
    delegate int CreateList(P dev, uint mask, uint type, P alloc, P pipeline, ref Guid iid, out P list);
    delegate int CreateCommittedResource(P dev, ref HeapProps props, uint flags, ref ResourceDesc desc,
                                         uint state, P clear, ref Guid iid, out P resource);
    delegate int CreateFence(P dev, ulong initial, uint flags, ref Guid iid, out P fence);
    delegate int Map(P resource, uint index, ref ReadRange readRange, out P data);
    delegate void Unmap(P resource, uint index, P writtenRange);
    delegate uint CurrentBuffer(P swap);
    delegate int NoArgs(P self);
    delegate int ResetList(P list, P alloc, P pipeline);
    delegate void ResourceBarrier(P list, uint count, ref Barrier barrier);
    delegate void CopyTextureRegion(P list, ref CopyLocation dest, uint x, uint y, uint z, ref CopyLocation src, P box);
    delegate void Execute(P queue, uint count, ref P list);
    delegate int Present(P swap, uint interval, uint flags);
    delegate int Signal(P queue, P fence, ulong value);
    delegate ulong Completed(P fence);

    static T Method<T>(P obj, int index) where T : class
    {
        P address = Marshal.ReadIntPtr(Marshal.ReadIntPtr(obj), index * P.Size);
        return (T)(object)Marshal.GetDelegateForFunctionPointer(address, typeof(T));
    }
    static void Check(int hr, string operation)
    {
        if (hr < 0) throw new COMException("D3D12 " + operation + " 0x" + hr.ToString("X8"), hr);
    }
    void Own(int hr, P value, string operation)
    {
        Check(hr, operation);
        if (value == P.Zero) throw new InvalidOperationException("D3D12 missing " + operation);
        owned.Add(value);
    }

    public Dx12(P hwnd, int w, int h)
    {
        if (P.Size != 8 || hwnd == P.Zero || w <= 0 || h <= 0) throw new ArgumentException("D3D12 x64 window");
        rowBytes = checked(w * 4);
        pitch = checked(rowBytes + 255) & ~255;
        rows = h;
        try {
            P factory, device, swap;
            var id = new Guid("1bc6ea02-ef36-464f-bf0c-21ca39e5168a"); // IDXGIFactory4
            Own(CreateDXGIFactory1(ref id, out factory), factory, "CreateDXGIFactory1");
            id = new Guid("189819f1-1db6-4b57-be54-1821339b85f7");
            int hr = D3D12CreateDevice(P.Zero, FeatureLevel11, ref id, out device);
            Info = "D3D12 default flip-discard";
            if (hr < 0) {
                Info = "D3D12 WARP flip-discard defaultHR=0x" + hr.ToString("X8");
                var adapterId = new Guid("2411e7e1-12ac-4ccf-bd14-9798e8534dc0");
                P warp;
                Own(Method<EnumWarpAdapter>(factory, 27)(factory, ref adapterId, out warp), warp, "EnumWarpAdapter");
                hr = D3D12CreateDevice(warp, FeatureLevel11, ref id, out device);
            }
            Own(hr, device, "CreateDevice");
            var q = new QueueDesc();
            id = new Guid("0ec870a6-5d7e-4c22-8cfc-5baae07616ed");
            Own(Method<CreateQueue>(device, 8)(device, ref q, ref id, out queue), queue, "CreateCommandQueue");
            var desc = new SwapDesc { Width=(uint)w, Height=(uint)h, Format=Bgra8, Samples=1,
                                      Usage=0x20, Count=2, Effect=4 };
            Own(Method<CreateSwapForHwnd>(factory, 15)(factory, queue, hwnd, ref desc, P.Zero, P.Zero, out swap),
                swap, "CreateSwapChainForHwnd");
            id = new Guid("94d99bdb-f1f8-4ab0-b236-7da0170edab1");
            Own(Marshal.QueryInterface(swap, ref id, out chain), chain, "IDXGISwapChain3");
            id = new Guid("696442be-a72e-4059-bc79-5b5c98040fad");
            for (uint i = 0; i < buffers.Length; i++)
                Own(Method<GetBuffer>(chain, 9)(chain, i, ref id, out buffers[i]), buffers[i], "GetBuffer");
            var props = new HeapProps { Type=2, CreationMask=1, VisibleMask=1 }; // UPLOAD
            var resource = new ResourceDesc { Dimension=1, Width=(ulong)pitch*(ulong)h, Height=1,
                                              DepthOrArray=1, MipLevels=1, Samples=1, Layout=1 };
            Own(Method<CreateCommittedResource>(device, 27)(device, ref props, 0, ref resource, GenericRead,
                P.Zero, ref id, out upload), upload, "CreateCommittedResource");
            source = new CopyLocation { Resource=upload, Type=1, Format=Bgra8, Width=(uint)w, Height=(uint)h,
                                        Depth=1, RowPitch=(uint)pitch };
            id = new Guid("6102dee4-af59-4b09-b999-b44d73f09b24");
            Own(Method<CreateAllocator>(device, 9)(device, 0, ref id, out allocator), allocator, "CreateCommandAllocator");
            id = new Guid("5b160d0f-ac1b-4185-8ba8-b3ae42a5a455");
            Own(Method<CreateList>(device, 12)(device, 0, 0, allocator, P.Zero, ref id, out list), list, "CreateCommandList");
            Check(Method<NoArgs>(list, 9)(list), "initial Close");
            id = new Guid("0a753dcf-c4d8-4b91-adf6-be5a60d95a76");
            Own(Method<CreateFence>(device, 36)(device, 0, 0, ref id, out fence), fence, "CreateFence");
        } catch { Dispose(); throw; }
    }

    public void Draw(byte[] bgra)
    {
        if (owned.Count == 0) throw new ObjectDisposedException("Dx12");
        if (bgra == null || bgra.Length != checked(rowBytes * rows)) throw new ArgumentException("BGRA size");
        P data;
        var readRange = new ReadRange();
        Check(Method<Map>(upload, 8)(upload, 0, ref readRange, out data), "Map");
        try {
            if (pitch == rowBytes) Marshal.Copy(bgra, 0, data, bgra.Length);
            else for (int y=0; y<rows; y++) Marshal.Copy(bgra, y*rowBytes, P.Add(data, y*pitch), rowBytes);
        } finally { Method<Unmap>(upload, 9)(upload, 0, P.Zero); }

        P target = buffers[Method<CurrentBuffer>(chain, 36)(chain)];
        Check(Method<NoArgs>(allocator, 8)(allocator), "allocator Reset");
        Check(Method<ResetList>(list, 10)(list, allocator, P.Zero), "list Reset");
        var barrier = new Barrier { Resource=target, Before=PresentState, After=CopyDest };
        var transition = Method<ResourceBarrier>(list, 26);
        transition(list, 1, ref barrier);
        var dest = new CopyLocation { Resource=target };
        Method<CopyTextureRegion>(list, 16)(list, ref dest, 0, 0, 0, ref source, P.Zero);
        barrier.Before = CopyDest;
        barrier.After = PresentState;
        transition(list, 1, ref barrier);
        Check(Method<NoArgs>(list, 9)(list), "Close");
        Method<Execute>(queue, 10)(queue, 1, ref list);
        int present = Method<Present>(chain, 8)(chain, 1, 0);

        // The smoke fixture has only one allocator and one upload heap.
        // Always retire this copy before the next frame or releasing buffers.
        Check(Method<Signal>(queue, 14)(queue, fence, ++submitted), "Signal");
        var completed = Method<Completed>(fence, 8);
        var timer = Stopwatch.StartNew();
        for (;;) {
            ulong value = completed(fence);
            if (value == ulong.MaxValue) throw new InvalidOperationException("D3D12 device removed");
            if (value >= submitted) break;
            if (timer.ElapsedMilliseconds > 5000) throw new TimeoutException("D3D12 fence");
            Thread.Sleep(1);
        }
        Check(present, "Present");
    }

    public void Dispose()
    {
        for (int i=owned.Count-1; i>=0; --i) Marshal.Release(owned[i]);
        owned.Clear();
    }
}
