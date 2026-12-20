// Compile in place of the upstream provider console entry point. No raw MCP,
// GUI batch, arbitrary AX actions, desktop screenshots or window enumeration.
using System.Diagnostics;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json.Nodes;
using System.Windows.Forms;

namespace ComputerUse.Windows.Runtime;

internal sealed partial class UiaProvider
{
    private readonly Dictionary<string,JsonObject> refs = new();
    private string? window;
    private JsonObject Exchange(string identity, JsonObject request)
    {
        var parts = identity.Split('/');
        if (parts.Length != 4) throw new InvalidOperationException();
        var hwnd = new IntPtr(long.Parse(parts[0]));
        using var process = Process.GetProcessById(int.Parse(parts[1]));
        if (process.StartTime.ToFileTimeUtc() != long.Parse(parts[2]) ||
            process.SessionId != int.Parse(parts[3]) ||
            process.SessionId != Process.GetCurrentProcess().SessionId)
            throw new InvalidOperationException();
        var handle = OpaqueWindowHandle(process, hwnd);
        if (window != null && window != handle) throw new InvalidOperationException();
        window = handle;
        var input = new JsonObject {
            ["app"] = parts[1], ["window_handle"] = handle,
            ["app_identity"] = new JsonObject {
                ["providerBusName"] = "uia3:pid:" + parts[1],
                ["processGeneration"] = ProcessGeneration(process)
            }
        };
        var op = request["method"]!.GetValue<string>();
        if (op == "scan")
        {
            refs.Clear();
            var snapshot = Observe(input)["snapshot"]!.AsObject();
            if (snapshot["windowHandle"]!.GetValue<string>() != handle)
                throw new InvalidOperationException();
            var controls = new JsonArray();
            var partial = snapshot["annotations"]!.AsArray().Count != 0;
            foreach(var item in snapshot["elements"]!.AsArray())
            {
                var row = item!.AsObject();
                if (controls.Count == 256) { partial=true; break; }
                var path = row["providerObjectPath"]?.GetValue<string>();
                if (row["providerWindowObjectPath"]?.GetValue<string>() != handle ||
                    path == null || !path.StartsWith("runtime:",StringComparison.Ordinal) ||
                    row["visible"]?.GetValue<bool>() != true) { partial=true; continue; }
                var id = "h"+Convert.ToHexString(SHA256.HashData(Encoding.UTF8.GetBytes(path)))[..24];
                refs.Add(id,row);
                var actions = row["actions"]!.AsArray().Select(a=>a!.GetValue<string>()).ToArray();
                var states = row["states"]!.GetValue<string>().Split(' ');
                var enabled = states.Contains("enabled");
                var offered = new JsonArray();
                if (enabled && actions.Contains("invoke")) offered.Add("invoke");
                if (enabled && actions.Contains("select")) offered.Add("select");
                var text = row["value"]?.ToString() ?? "";
                var title = row["name"]?.ToString() ?? "";
                controls.Add(new JsonObject {
                    ["id"]=id, ["role"]=row["controlType"]!.ToString(), ["name"]=title[..Math.Min(128,title.Length)],
                    ["enabled"]=enabled, ["selected"]=states.Contains("selected"), ["actions"]=offered,
                    ["value"]=text[..Math.Min(512,text.Length)], ["valueTruncated"]=text.Length>512
                });
            }
            return new JsonObject {["identity"]=identity,["controls"]=controls,["truncated"]=partial};
        }
        if (op != "invoke" && op != "select") throw new InvalidOperationException();
        var record = refs[request["ref"]!.GetValue<string>()];
        refs.Clear();
        if(!record["actions"]!.AsArray().Any(x=>x!.GetValue<string>()==op))
            throw new InvalidOperationException();
        input["element"]=record.DeepClone();
        input["intent"]=op=="invoke"?"click":"select";
        input["input"]=op=="invoke"?new JsonObject {["click_method"]="accessibility"}:new JsonObject();
        input["observation"]=new JsonObject {["capture_snapshot"]=false};
        if (ResolveAndAct(input)["ok"]?.GetValue<bool>() != true) throw new InvalidOperationException();
        return new JsonObject {["sent"]=true};
    }

    [STAThread]
    private static int Main(string[] args)
    {
        if(args.Length!=1) return 1;
        Application.SetHighDpiMode(HighDpiMode.PerMonitorV2);
        Console.InputEncoding=new UTF8Encoding(false);
        Console.OutputEncoding=new UTF8Encoding(false);
        using var provider=new UiaProvider();
        while(Console.ReadLine() is string line)
        {
            try { Console.WriteLine(provider.Exchange(args[0],JsonNode.Parse(line)!.AsObject()).ToJsonString()); }
            catch { Console.WriteLine("{\"error\":\"hcu_unavailable\"}"); return 2; }
        }
        return 0;
    }
}
