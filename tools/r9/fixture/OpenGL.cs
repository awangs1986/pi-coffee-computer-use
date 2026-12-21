using System;
using System.ComponentModel;
using System.Runtime.InteropServices;
using P = System.IntPtr;

// WGL compatibility context, including Windows software GL and per-app Mesa.
// The drawing surface and all WGL calls belong to the fixture's UI thread.
sealed class OpenGL : IDisposable {
    [StructLayout(LayoutKind.Sequential)]
    struct PixelFormat {
        public ushort Size, Version;
        public uint Flags;
        public byte Type, ColorBits, RedBits, RedShift, GreenBits, GreenShift,
            BlueBits, BlueShift, AlphaBits, AlphaShift, AccumBits, AccumRed,
            AccumGreen, AccumBlue, AccumAlpha, DepthBits, StencilBits,
            AuxBuffers, LayerType, Reserved;
        public uint LayerMask, VisibleMask, DamageMask;
    }

    const string GL = "opengl32.dll";
    [DllImport("user32.dll")] static extern P GetDC(P window);
    [DllImport("user32.dll")] static extern int ReleaseDC(P window, P dc);
    [DllImport("gdi32.dll", SetLastError=true)] static extern int ChoosePixelFormat(P dc, ref PixelFormat desc);
    [DllImport("gdi32.dll", SetLastError=true)] static extern bool SetPixelFormat(P dc, int index, ref PixelFormat desc);
    [DllImport("gdi32.dll", SetLastError=true)] static extern bool SwapBuffers(P dc);
    [DllImport(GL, SetLastError=true)] static extern int wglChoosePixelFormat(P dc, ref PixelFormat desc);
    [DllImport(GL, SetLastError=true)] static extern bool wglSetPixelFormat(P dc, int index, ref PixelFormat desc);
    [DllImport(GL, SetLastError=true)] static extern bool wglSwapBuffers(P dc);
    [DllImport(GL, SetLastError=true)] static extern P wglCreateContext(P dc);
    [DllImport(GL, SetLastError=true)] static extern bool wglMakeCurrent(P dc, P context);
    [DllImport(GL)] static extern bool wglDeleteContext(P context);
    [DllImport(GL)] static extern P glGetString(uint key);
    [DllImport(GL)] static extern void glViewport(int x, int y, int width, int height);
    [DllImport(GL)] static extern void glRasterPos2f(float x, float y);
    [DllImport(GL)] static extern void glDrawPixels(int width, int height, uint format, uint type, P pixels);
    [DllImport(GL)] static extern uint glGetError();

    readonly P window;
    readonly int width, height;
    readonly byte[] rgba;
    readonly Func<P, bool> swap;
    P dc, context;
    public string Info { get; private set; }

    static void Require(bool ok, string operation) {
        if (!ok) throw new Win32Exception(Marshal.GetLastWin32Error(), operation);
    }

    public OpenGL(P hwnd, int w, int h) {
        if (hwnd == P.Zero || w <= 0 || h <= 0) throw new ArgumentException("Invalid GL surface");
        window = hwnd;
        width = w;
        height = h;
        rgba = new byte[checked(w * h * 4)];
        try {
            dc = GetDC(window);
            Require(dc != P.Zero, "GetDC");
            PixelFormat format = new PixelFormat {
                Size = (ushort)Marshal.SizeOf(typeof(PixelFormat)), Version = 1,
                Flags = 0x25, // DRAW_TO_WINDOW | SUPPORT_OPENGL | DOUBLEBUFFER
                Type = 0, ColorBits = 24
            };
            // Keep selection and presentation on the same GL implementation.
            int index;
            bool direct = true;
            try { index = wglChoosePixelFormat(dc, ref format); }
            catch (EntryPointNotFoundException) {
                direct = false;
                index = ChoosePixelFormat(dc, ref format);
            }
            Require(index > 0, "ChoosePixelFormat");
            if (direct) {
                Require(wglSetPixelFormat(dc, index, ref format), "wglSetPixelFormat");
                swap = wglSwapBuffers;
            } else {
                Require(SetPixelFormat(dc, index, ref format), "SetPixelFormat");
                swap = SwapBuffers;
            }
            context = wglCreateContext(dc);
            Require(context != P.Zero, "wglCreateContext");
            Require(wglMakeCurrent(dc, context), "wglMakeCurrent");
            string version = Marshal.PtrToStringAnsi(glGetString(0x1F02));
            string renderer = Marshal.PtrToStringAnsi(glGetString(0x1F01));
            if (String.IsNullOrEmpty(version) || String.IsNullOrEmpty(renderer))
                throw new InvalidOperationException("OpenGL implementation unavailable");
            Info = "OpenGL " + version + " renderer=" + renderer;
            glViewport(0, 0, width, height);
        } catch {
            Dispose();
            throw;
        }
    }

    public unsafe void Draw(byte[] bgra) {
        if (context == P.Zero) throw new ObjectDisposedException("OpenGL");
        if (bgra == null || bgra.Length != rgba.Length) throw new ArgumentException("Incorrect GL frame size");
        // GL's first row is the bottom one. Avoid a BGRA extension dependency.
        int stride = width * 4;
        for (int y = 0; y < height; y++) {
            int src = y * stride, dst = (height - y - 1) * stride;
            for (int x = 0; x < width; x++, src += 4, dst += 4) {
                rgba[dst] = bgra[src + 2];
                rgba[dst + 1] = bgra[src + 1];
                rgba[dst + 2] = bgra[src];
                rgba[dst + 3] = bgra[src + 3];
            }
        }
        glRasterPos2f(-1f, -1f);
        fixed (byte* pixels = rgba) {
            glDrawPixels(width, height, 0x1908, 0x1401, (P)pixels); // RGBA, UNSIGNED_BYTE
        }
        uint error = glGetError();
        if (error != 0) throw new InvalidOperationException("OpenGL draw 0x" + error.ToString("X"));
        Require(swap(dc), "SwapBuffers");
    }

    public void Dispose() {
        if (context != P.Zero) {
            wglMakeCurrent(P.Zero, P.Zero);
            wglDeleteContext(context);
            context = P.Zero;
        }
        if (dc != P.Zero) {
            ReleaseDC(window, dc);
            dc = P.Zero;
        }
    }
}
