// Windows x64, C# 5. Test-only Vulkan 1.0 presenter for a fixed-size client.
// The caller supplies the rasterized 2D scene. Every frame goes through a
// host-visible transfer buffer and a real VK_KHR_win32_surface swapchain.
// No screen capture, input, second display path or driver configuration.
using System;
using System.Runtime.InteropServices;
using P = System.IntPtr;

sealed unsafe class Vulkan : IDisposable {
    const string Lib = "vulkan-1.dll";
    const uint TransferDst = 2, TransferStage = 0x1000, WriteTransfer = 0x1000;
    const uint LayoutDst = 7, LayoutPresent = 1000001002;
    const int Suboptimal = 1000001003;
    static readonly P Nil = P.Zero;
    readonly uint width, height;
    readonly int bytes;
    P instance, surface, physical, device, queue, chain;
    P buffer, memory, mapped, pool, command, acquired;
    P[] images, finished;
    uint family;
    byte[] rgba;
    public string Info { get; private set; }

    // Native declarations follow the Khronos Vulkan-Headers v1.0/KHR layouts.
    // Both dispatchable and non-dispatchable handles occupy eight bytes here.
    struct InstanceInfo {
        public uint type; public P next; public uint flags; public P application;
        public uint layers; public P layerNames; public uint count; public P* extensions;
    }
    struct SurfaceInfo {
        public uint type; public P next; public uint flags; public P module, window;
    }
    struct Family { public uint flags, count, timestampBits, x, y, z; }
    struct QueueInfo {
        public uint type; public P next; public uint flags, family, count; public float* priorities;
    }
    struct DeviceInfo {
        public uint type; public P next; public uint flags, count; public QueueInfo* queues;
        public uint layers; public P layerNames; public uint extensionCount; public P* extensions; public P features;
    }
    struct Caps {
        public uint minImages, maxImages, width, height, minW, minH, maxW, maxH, layers;
        public uint transforms, transform, alpha, usage;
    }
    struct Format { public uint format, space; }
    struct ChainInfo {
        public uint type; public P next; public uint flags; public P surface;
        public uint count, format, space, width, height, layers, usage, sharing, familyCount;
        public P families; public uint transform, alpha, mode, clipped; public P old;
    }
    struct BufferInfo {
        public uint type; public P next; public uint flags; public ulong size;
        public uint usage, sharing, count; public P families;
    }
    struct Requirements { public ulong size, alignment; public uint types; }
    struct Allocation { public uint type; public P next; public ulong size; public uint index; }
    struct PoolInfo { public uint type; public P next; public uint flags, family; }
    struct CommandInfo { public uint type; public P next, pool; public uint level, count; }
    struct SemaphoreInfo { public uint type; public P next; public uint flags; }
    struct BeginInfo { public uint type; public P next; public uint flags; public P inheritance; }
    struct ImageBarrier {
        public uint type; public P next; public uint srcAccess, dstAccess, oldLayout, newLayout, srcFamily, dstFamily;
        public P image; public uint aspect, mip, levels, layer, layers;
    }
    struct Copy {
        public ulong offset; public uint rowLength, heightInRows, aspect, mip, layer, layers;
        public int x, y, z; public uint width, height, depth;
    }
    struct Submit {
        public uint type; public P next; public uint waitCount; public P* waits; public uint* stages;
        public uint commandCount; public P* commands; public uint signalCount; public P* signals;
    }
    struct Present {
        public uint type; public P next; public uint waitCount; public P* waits;
        public uint count; public P* chains; public uint* indices; public P results;
    }

    [DllImport("kernel32.dll", CharSet=CharSet.Unicode)] static extern P GetModuleHandle(string name);
    [DllImport(Lib)] static extern int vkCreateInstance(ref InstanceInfo info, P alloc, out P result);
    [DllImport(Lib)] static extern int vkCreateWin32SurfaceKHR(P i, ref SurfaceInfo info, P alloc, out P result);
    [DllImport(Lib)] static extern int vkEnumeratePhysicalDevices(P i, ref uint count, P* devices);
    [DllImport(Lib)] static extern void vkGetPhysicalDeviceProperties(P physical, byte* props);
    [DllImport(Lib)] static extern void vkGetPhysicalDeviceMemoryProperties(P physical, uint* props);
    [DllImport(Lib)] static extern void vkGetPhysicalDeviceQueueFamilyProperties(P physical, ref uint count, Family* props);
    [DllImport(Lib)] static extern int vkGetPhysicalDeviceSurfaceSupportKHR(P physical, uint family, P surface, out uint supported);
    [DllImport(Lib)] static extern int vkGetPhysicalDeviceSurfaceCapabilitiesKHR(P physical, P surface, out Caps caps);
    [DllImport(Lib)] static extern int vkGetPhysicalDeviceSurfaceFormatsKHR(P physical, P surface, ref uint count, Format* formats);
    [DllImport(Lib)] static extern int vkCreateDevice(P physical, ref DeviceInfo info, P alloc, out P result);
    [DllImport(Lib)] static extern void vkGetDeviceQueue(P device, uint family, uint index, out P queue);
    [DllImport(Lib)] static extern int vkCreateSwapchainKHR(P device, ref ChainInfo info, P alloc, out P result);
    [DllImport(Lib)] static extern int vkGetSwapchainImagesKHR(P device, P chain, ref uint count, P* images);
    [DllImport(Lib)] static extern int vkCreateBuffer(P device, ref BufferInfo info, P alloc, out P result);
    [DllImport(Lib)] static extern void vkGetBufferMemoryRequirements(P device, P buffer, out Requirements requirements);
    [DllImport(Lib)] static extern int vkAllocateMemory(P device, ref Allocation info, P alloc, out P result);
    [DllImport(Lib)] static extern int vkBindBufferMemory(P device, P buffer, P memory, ulong offset);
    [DllImport(Lib)] static extern int vkMapMemory(P device, P memory, ulong offset, ulong size, uint flags, out P mapped);
    [DllImport(Lib)] static extern int vkCreateCommandPool(P device, ref PoolInfo info, P alloc, out P result);
    [DllImport(Lib)] static extern int vkAllocateCommandBuffers(P device, ref CommandInfo info, out P command);
    [DllImport(Lib)] static extern int vkCreateSemaphore(P device, ref SemaphoreInfo info, P alloc, out P result);
    [DllImport(Lib)] static extern int vkAcquireNextImageKHR(P device, P chain, ulong timeout, P semaphore, P fence, out uint index);
    [DllImport(Lib)] static extern int vkResetCommandPool(P device, P pool, uint flags);
    [DllImport(Lib)] static extern int vkBeginCommandBuffer(P command, ref BeginInfo info);
    [DllImport(Lib)] static extern void vkCmdPipelineBarrier(P command, uint src, uint dst, uint flags, uint nMemory, P memory,
        uint nBuffer, P buffers, uint nImage, ref ImageBarrier image);
    [DllImport(Lib)] static extern void vkCmdCopyBufferToImage(P command, P src, P image, uint layout, uint count, ref Copy region);
    [DllImport(Lib)] static extern int vkEndCommandBuffer(P command);
    [DllImport(Lib)] static extern int vkQueueSubmit(P queue, uint count, ref Submit info, P fence);
    [DllImport(Lib)] static extern int vkQueuePresentKHR(P queue, ref Present info);
    [DllImport(Lib)] static extern int vkQueueWaitIdle(P queue);
    [DllImport(Lib)] static extern int vkDeviceWaitIdle(P device);
    [DllImport(Lib)] static extern void vkDestroySemaphore(P device, P semaphore, P alloc);
    [DllImport(Lib)] static extern void vkDestroyCommandPool(P device, P pool, P alloc);
    [DllImport(Lib)] static extern void vkUnmapMemory(P device, P memory);
    [DllImport(Lib)] static extern void vkDestroyBuffer(P device, P buffer, P alloc);
    [DllImport(Lib)] static extern void vkFreeMemory(P device, P memory, P alloc);
    [DllImport(Lib)] static extern void vkDestroySwapchainKHR(P device, P chain, P alloc);
    [DllImport(Lib)] static extern void vkDestroyDevice(P device, P alloc);
    [DllImport(Lib)] static extern void vkDestroySurfaceKHR(P instance, P surface, P alloc);
    [DllImport(Lib)] static extern void vkDestroyInstance(P instance, P alloc);

    static void Check(int result, string method) {
        if (result != 0) throw new InvalidOperationException("Vulkan " + method + " VkResult=" + result);
    }

    public Vulkan(P hwnd, int w, int h) {
        if (P.Size != 8) throw new PlatformNotSupportedException("Vulkan fixture requires x64");
        if (hwnd == Nil || w <= 0 || h <= 0) throw new ArgumentException("Invalid client area");
        width = (uint)w; height = (uint)h; bytes = checked(w * h * 4);
        try {
            Open(hwnd);
            SelectQueue();
            CreateChain();
            CreateUpload();
        } catch {
            Dispose();
            throw;
        }
    }

    void Open(P hwnd) {
        P* names = stackalloc P[2];
        names[0] = Marshal.StringToHGlobalAnsi("VK_KHR_surface");
        names[1] = Marshal.StringToHGlobalAnsi("VK_KHR_win32_surface");
        try {
            var info = new InstanceInfo { type=1, count=2, extensions=names };
            Check(vkCreateInstance(ref info, Nil, out instance), "create instance");
        } finally {
            Marshal.FreeHGlobal(names[1]); Marshal.FreeHGlobal(names[0]);
        }
        var win = new SurfaceInfo { type=1000009000, module=GetModuleHandle(null), window=hwnd };
        Check(vkCreateWin32SurfaceKHR(instance, ref win, Nil, out surface), "create Win32 surface");
    }

    void SelectQueue() {
        uint n = 0;
        Check(vkEnumeratePhysicalDevices(instance, ref n, null), "count devices");
        if (n == 0) throw new NotSupportedException("Vulkan has no physical devices");
        P[] devices = new P[n];
        fixed (P* list = devices)
            Check(vkEnumeratePhysicalDevices(instance, ref n, list), "enumerate devices");
        foreach (P candidate in devices) {
            uint count = 0;
            vkGetPhysicalDeviceQueueFamilyProperties(candidate, ref count, null);
            Family[] families = new Family[count];
            fixed (Family* list = families)
                vkGetPhysicalDeviceQueueFamilyProperties(candidate, ref count, list);
            for (uint i=0; i<count; i++) {
                if ((families[i].flags & 1) == 0 || families[i].count == 0) continue;
                uint canPresent;
                Check(vkGetPhysicalDeviceSurfaceSupportKHR(candidate, i, surface, out canPresent), "surface support");
                if (canPresent == 0) continue;
                physical=candidate; family=i; break;
            }
            if (physical != Nil) break;
        }
        if (physical == Nil) throw new NotSupportedException("No Vulkan graphics queue supports this window");
        // VkPhysicalDeviceProperties starts with five 32-bit words followed by deviceName[256].
        byte* props = stackalloc byte[2048];
        vkGetPhysicalDeviceProperties(physical, props);
        Info = "Vulkan " + Marshal.PtrToStringAnsi((P)(props+20));
        float priority = 1;
        var q = new QueueInfo { type=2, family=family, count=1, priorities=&priority };
        P ext = Marshal.StringToHGlobalAnsi("VK_KHR_swapchain");
        try {
            var info = new DeviceInfo { type=3, count=1, queues=&q, extensionCount=1, extensions=&ext };
            Check(vkCreateDevice(physical, ref info, Nil, out device), "create device");
        } finally { Marshal.FreeHGlobal(ext); }
        vkGetDeviceQueue(device, family, 0, out queue);
    }

    void CreateChain() {
        Caps caps;
        Check(vkGetPhysicalDeviceSurfaceCapabilitiesKHR(physical, surface, out caps), "surface capabilities");
        if ((caps.usage & TransferDst) == 0)
            throw new NotSupportedException("Swapchain does not support transfer destination images");
        if ((caps.width != uint.MaxValue && (caps.width != width || caps.height != height)) ||
            width < caps.minW || width > caps.maxW || height < caps.minH || height > caps.maxH)
            throw new NotSupportedException("Unexpected Vulkan surface extent " + caps.width + "x" + caps.height);
        uint n=0;
        Check(vkGetPhysicalDeviceSurfaceFormatsKHR(physical, surface, ref n, null), "count surface formats");
        Format[] formats = new Format[n];
        fixed (Format* ptr = formats)
            Check(vkGetPhysicalDeviceSurfaceFormatsKHR(physical, surface, ref n, ptr), "surface formats");
        Format chosen = new Format();
        foreach (Format f in formats) {
            // B8G8R8A8 or R8G8B8A8, UNORM or SRGB. The upload is a raw byte copy.
            if (f.format == 0) { chosen = f; chosen.format = 44; break; }
            if (f.format == 44 || f.format == 50) { chosen = f; break; }
            if (f.format == 37 || f.format == 43) chosen = f;
        }
        if (chosen.format == 0) throw new NotSupportedException("No 32-bit RGBA/BGRA surface format");
        if (chosen.format == 37 || chosen.format == 43) rgba = new byte[bytes];
        uint imageCount = Math.Max(2u, caps.minImages);
        if (caps.maxImages > 0) imageCount = Math.Min(imageCount, caps.maxImages);
        var info = new ChainInfo {
            type=1000001000, surface=surface, count=imageCount, format=chosen.format, space=chosen.space,
            width=width, height=height, layers=1, usage=TransferDst, transform=caps.transform,
            alpha=caps.alpha & unchecked(0u-caps.alpha), mode=2, clipped=1 // FIFO
        };
        Check(vkCreateSwapchainKHR(device, ref info, Nil, out chain), "create swapchain");
        n=0;
        Check(vkGetSwapchainImagesKHR(device, chain, ref n, null), "count swapchain images");
        images = new P[n]; finished = new P[n];
        fixed (P* ptr = images)
            Check(vkGetSwapchainImagesKHR(device, chain, ref n, ptr), "swapchain images");
        var sem = new SemaphoreInfo { type=9 };
        Check(vkCreateSemaphore(device, ref sem, Nil, out acquired), "acquire semaphore");
        // Only reacquiring the same swapchain image permits reuse of its present semaphore.
        for (int i=0; i<finished.Length; i++)
            Check(vkCreateSemaphore(device, ref sem, Nil, out finished[i]), "present semaphore");
    }

    void CreateUpload() {
        var b = new BufferInfo { type=12, size=(ulong)bytes, usage=1 };
        Check(vkCreateBuffer(device, ref b, Nil, out buffer), "create upload buffer");
        Requirements r;
        vkGetBufferMemoryRequirements(device, buffer, out r);
        // VkPhysicalDeviceMemoryProperties begins with count, then (flags, heapIndex) pairs.
        uint* mem = stackalloc uint[256];
        vkGetPhysicalDeviceMemoryProperties(physical, mem);
        uint index=0;
        for (; index<mem[0]; index++)
            if ((r.types & (1u << (int)index)) != 0 && (mem[1+index*2] & 6) == 6) break;
        if (index >= mem[0]) throw new NotSupportedException("No host-visible coherent transfer memory");
        var alloc = new Allocation { type=5, size=r.size, index=index };
        Check(vkAllocateMemory(device, ref alloc, Nil, out memory), "allocate upload memory");
        Check(vkBindBufferMemory(device, buffer, memory, 0), "bind upload memory");
        Check(vkMapMemory(device, memory, 0, (ulong)bytes, 0, out mapped), "map upload memory");
        var p = new PoolInfo { type=39, family=family };
        Check(vkCreateCommandPool(device, ref p, Nil, out pool), "create command pool");
        var c = new CommandInfo { type=40, pool=pool, count=1 };
        Check(vkAllocateCommandBuffers(device, ref c, out command), "allocate command buffer");
    }

    public void Draw(byte[] bgra) {
        if (device == Nil) throw new ObjectDisposedException("Vulkan");
        if (bgra == null || bgra.Length != bytes) throw new ArgumentException("Unexpected BGRA frame size");
        if (rgba != null) {
            for (int i=0; i<bytes; i+=4) {
                rgba[i]=bgra[i+2]; rgba[i+1]=bgra[i+1]; rgba[i+2]=bgra[i]; rgba[i+3]=bgra[i+3];
            }
        }
        Marshal.Copy(rgba ?? bgra, 0, mapped, bytes);
        uint index;
        int result = vkAcquireNextImageKHR(device, chain, 3000000000UL, acquired, Nil, out index);
        if (result != Suboptimal) Check(result, "acquire image");
        Check(vkResetCommandPool(device, pool, 0), "reset command pool");
        var begin = new BeginInfo { type=42, flags=1 };
        Check(vkBeginCommandBuffer(command, ref begin), "begin command buffer");
        var barrier = new ImageBarrier {
            type=45, dstAccess=WriteTransfer, newLayout=LayoutDst, srcFamily=uint.MaxValue, dstFamily=uint.MaxValue,
            image=images[index], aspect=1, levels=1, layers=1
        };
        vkCmdPipelineBarrier(command, TransferStage, TransferStage, 0, 0, Nil, 0, Nil, 1, ref barrier);
        var copy = new Copy { aspect=1, layers=1, width=width, height=height, depth=1 };
        vkCmdCopyBufferToImage(command, buffer, images[index], LayoutDst, 1, ref copy);
        barrier.srcAccess=WriteTransfer; barrier.dstAccess=0;
        barrier.oldLayout=LayoutDst; barrier.newLayout=LayoutPresent;
        vkCmdPipelineBarrier(command, TransferStage, 0x2000, 0, 0, Nil, 0, Nil, 1, ref barrier);
        Check(vkEndCommandBuffer(command), "end command buffer");
        P wait=acquired, done=finished[index], cmd=command, swap=chain;
        uint stage=TransferStage;
        var submit = new Submit { type=4, waitCount=1, waits=&wait, stages=&stage,
            commandCount=1, commands=&cmd, signalCount=1, signals=&done };
        Check(vkQueueSubmit(queue, 1, ref submit, Nil), "submit upload");
        var present = new Present { type=1000001001, waitCount=1, waits=&done, count=1, chains=&swap, indices=&index };
        result = vkQueuePresentKHR(queue, ref present);
        if (result != Suboptimal) Check(result, "present");
        // Single frame in flight simplifies the smoke test and staging-buffer ownership.
        Check(vkQueueWaitIdle(queue), "complete frame");
    }

    public void Dispose() {
        if (device != Nil) {
            vkDeviceWaitIdle(device);
            if (finished != null) foreach (P sem in finished) if (sem != Nil) vkDestroySemaphore(device, sem, Nil);
            if (acquired != Nil) vkDestroySemaphore(device, acquired, Nil);
            if (pool != Nil) vkDestroyCommandPool(device, pool, Nil);
            if (mapped != Nil) vkUnmapMemory(device, memory);
            if (buffer != Nil) vkDestroyBuffer(device, buffer, Nil);
            if (memory != Nil) vkFreeMemory(device, memory, Nil);
            if (chain != Nil) vkDestroySwapchainKHR(device, chain, Nil);
            vkDestroyDevice(device, Nil); device=Nil;
        }
        if (surface != Nil) { vkDestroySurfaceKHR(instance, surface, Nil); surface=Nil; }
        if (instance != Nil) { vkDestroyInstance(instance, Nil); instance=Nil; }
    }
}
