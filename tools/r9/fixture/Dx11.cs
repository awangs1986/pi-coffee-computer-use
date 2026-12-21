using System;
using System.Runtime.InteropServices;
using P = System.IntPtr;

// Windowed DXGI flip-chain presenter for the smoke fixture. No GDI fallback.
sealed class Dx11 : IDisposable {
    [StructLayout(LayoutKind.Sequential)]
    struct SwapDesc {
        public uint Width, Height, Numerator, Denominator, Format, Scanline, Scaling;
        public uint SampleCount, Quality, Usage, BufferCount;
        public P Window;
        public int Windowed, SwapEffect, Flags;
    }

    [DllImport("d3d11.dll")]
    static extern int D3D11CreateDeviceAndSwapChain(P adapter, int type, P software,
        uint flags, P levels, uint count, uint sdk, ref SwapDesc desc,
        out P chain, out P device, out uint level, out P context);

    delegate int GetBuffer(P chain, uint index, ref Guid iid, out P texture);
    delegate int Present(P chain, uint interval, uint flags);
    delegate void UpdateSubresource(P context, P resource, uint index,
        P box, P source, uint rowPitch, uint depthPitch);

    static T Method<T>(P obj, int slot) where T : class {
        P entry = Marshal.ReadIntPtr(Marshal.ReadIntPtr(obj), slot * P.Size);
        return (T)(object)Marshal.GetDelegateForFunctionPointer(entry, typeof(T));
    }

    readonly int byteCount;
    readonly uint pitch;
    readonly UpdateSubresource upload;
    readonly Present present;
    P chain, device, context, surface;
    public string Info { get; private set; }
    public bool Occluded { get; private set; }

    public Dx11(P hwnd, int w, int h) {
        if (hwnd == P.Zero || w <= 0 || h <= 0) throw new ArgumentException("Invalid DX11 surface");
        byteCount = checked(w * h * 4);
        pitch = (uint)(w * 4);
        SwapDesc desc = new SwapDesc {
            Width = (uint)w, Height = (uint)h, Denominator = 1,
            Format = 87, // DXGI_FORMAT_B8G8R8A8_UNORM
            SampleCount = 1, Usage = 32, BufferCount = 2, Window = hwnd,
            Windowed = 1, SwapEffect = 4 // DXGI_SWAP_EFFECT_FLIP_DISCARD
        };
        try {
            uint level;
            const uint bgraSupport = 0x20;
            int hr = D3D11CreateDeviceAndSwapChain(P.Zero, 1, P.Zero, bgraSupport, P.Zero,
                0, 7, ref desc, out chain, out device, out level, out context);
            string driver = "HARDWARE";
            if (hr < 0) {
                driver = "WARP (hardware HRESULT=0x" + hr.ToString("X8") + ")";
                Dispose();
                hr = D3D11CreateDeviceAndSwapChain(P.Zero, 5, P.Zero, bgraSupport, P.Zero,
                    0, 7, ref desc, out chain, out device, out level, out context);
            }
            Marshal.ThrowExceptionForHR(hr);
            Guid texture = new Guid("6f15aaf2-d208-4e89-9ab4-489535d34f9c");
            Marshal.ThrowExceptionForHR(Method<GetBuffer>(chain, 9)(chain, 0, ref texture, out surface));
            upload = Method<UpdateSubresource>(context, 48);
            present = Method<Present>(chain, 8);
            Info = "D3D11 " + driver + " FL=0x" + level.ToString("X") + " FLIP_DISCARD";
        } catch {
            Dispose();
            throw;
        }
    }

    public unsafe void Draw(byte[] bgra) {
        if (chain == P.Zero) throw new ObjectDisposedException("Dx11");
        if (bgra == null || bgra.Length != byteCount) throw new ArgumentException("Incorrect DX11 frame size");
        const int notVisible = 0x087A0001; // DXGI_STATUS_OCCLUDED
        if (Occluded) {
            int probe = present(chain, 0, 1); // DXGI_PRESENT_TEST
            Marshal.ThrowExceptionForHR(probe);
            if (probe == notVisible) return;
        }
        fixed (byte* pixels = bgra) {
            upload(context, surface, 0, P.Zero, (P)pixels, pitch, 0);
        }
        int hr = present(chain, 1, 0);
        if (hr < 0) throw new COMException("DX11 Present 0x" + hr.ToString("X8"), hr);
        Occluded = hr == notVisible;
    }

    public void Dispose() {
        foreach (P obj in new[] { surface, context, chain, device }) {
            if (obj != P.Zero) Marshal.Release(obj);
        }
        surface = context = chain = device = P.Zero;
    }
}
