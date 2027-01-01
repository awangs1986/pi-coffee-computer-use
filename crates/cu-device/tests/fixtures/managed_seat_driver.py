#!/usr/bin/python3
import json, os, socket, sys
os.chdir(os.environ["FIXTURE_ROOT"])
guardian = socket.socket(socket.AF_UNIX)
guardian.connect("lease")
value = "old"
for line in sys.stdin:
    req = json.loads(line)
    if "id" not in req: continue
    if req["method"] == "initialize":
        result = {"serverInfo":{"name":"cua-driver","version":os.environ["CUA_VERSION"]}}
    elif req["method"] == "tools/list":
        result = {"tools":[{"name":n} for n in "list_windows get_window_state set_value click press_key bring_to_front".split()]}
    else:
        name = req["params"]["name"]
        if os.path.isfile("release"):
            os.unlink("release")
            guardian.sendall(b'{"v":1,"state":"released"}\n')
        geo = json.load(open("geometry")) if os.path.isfile("geometry") else {}
        bounds = {"x":geo.get("x",10),"y":20,"width":1,"height":1} if not geo.get("missing") else None
        win = 3 if os.path.isfile("reopened") else 2
        if name == "list_windows":
            result = {"windows":[{"pid":1,"window_id":win,"title":"Editor","bounds":bounds,"display_id":geo.get("display",1)}]}
            if os.path.isfile("twins"):
                result["windows"].append(dict(result["windows"][0],window_id=4))
        elif name == "get_window_state":
            win = req["params"]["arguments"]["window_id"]
            result = {"pid":1,"window_id":win,"elements":[{"element_index":1,"element_token":"id:1","role":"edit","value":"different" if os.path.isfile("changed") else value}],
                "window_bounds":bounds,"coordinate_frame":"window",
                "screenshot_width":1,"screenshot_height":1,"screenshot_scale":geo.get("scale",1),"screenshot_frame_valid":True,"capture_id":"x",
                "image":{"mimeType":"image/png","data":"iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII="}}
            if os.path.exists("title"): result["window_title"] = open("title").read()
            if geo.get("shift_capture"): result["window_bounds"]["x"] += 1
            if value == "new" and geo:
                result["image"]["data"] = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAAD0lEQVR4AQEEAPv/AP///wX+Av5JZm4rAAAAAElFTkSuQmCC"
        elif name == "set_value" and os.path.isfile("refusal"):
            with open("refusal") as f: result = json.load(f)
        else:
            with open("inputs","a") as out: print(name,file=out)
            value = "new"
            if name=="click" and os.path.isfile("modify"):
                with open("target", "w") as out: out.write("unrelated")
                result = {}
            else:
                result = {} if name == "set_value" or geo else {"dispatch":"unknown"}
    print(json.dumps({"id":req["id"],"result":result}),flush=True)
