"""Read-only Blender 4.5 geometry score. File persistence is scored separately.

Run with blender --background --disable-autoexec FILE --python evaluate.py.
The caller must bound file size, process memory and elapsed time before opening
an untrusted file. The traversal limits here apply after Blender loads it.
"""

import json
import math
import sys

import bpy


TARGETS = (
    ("left", (-2, 0, 2), (1, 1, 4)),
    ("right", (2, 0, 2), (1, 1, 4)),
    ("top", (0, 0, 4.5), (5, 1, 1)),
)
LENGTH_TOL = 0.02
ANGLE_TOL = 0.5
IGNORED = {"CAMERA", "LIGHT"}
MAX_OBJECTS = 256
MAX_INSTANCES = 1024
MAX_ELEMENTS = 300_000


class LimitExceeded(Exception):
    pass


def bounded(items, limit):
    for index, item in enumerate(items):
        if index >= limit:
            raise LimitExceeded
        yield item


def sub(a, b):
    return (a[0] - b[0], a[1] - b[1], a[2] - b[2])


def dot(a, b):
    return a[0]*b[0] + a[1]*b[1] + a[2]*b[2]


def cross(a, b):
    return (a[1]*b[2] - a[2]*b[1],
            a[2]*b[0] - a[0]*b[2],
            a[0]*b[1] - a[1]*b[0])


def bounds(points):
    lo = tuple(min(p[i] for p in points) for i in range(3))
    hi = tuple(max(p[i] for p in points) for i in range(3))
    return lo, hi, sub(hi, lo)


def solid_box(mesh, points):
    """Test a single closed cuboid, allowing triangulation and subdivisions.

    Check the actual surface in its own orthogonal basis. A rotated cuboid
    still earns shape points. The world AABB and rotation are scored below.
    """
    triangles = mesh.loop_triangles
    if len(points) < 8 or len(triangles) < 12:
        return False
    if len(triangles) > MAX_ELEMENTS:
        raise LimitExceeded
    if len(points) - len(mesh.edges) + len(mesh.polygons) != 2:
        return False

    origin = points[0]
    local = [sub(p, origin) for p in points]
    directed = set()
    adjacent = [[] for _ in points]
    normals = []
    faces = []
    for triangle in triangles:
        a, b, c = triangle.vertices
        if min(a, b, c) < 0 or max(a, b, c) >= len(points):
            return False
        for start, end in ((a, b), (b, c), (c, a)):
            if start == end or (start, end) in directed:
                return False
            directed.add((start, end))
            adjacent[start].append(end)
        normal = cross(sub(local[b], local[a]), sub(local[c], local[a]))
        length = math.hypot(*normal)
        if length <= 1e-14:
            return False
        unit = tuple(v / length for v in normal)
        if all(abs(dot(unit, axis)) < 1e-5 for axis in normals):
            normals.append(unit)
        elif not any(abs(dot(unit, axis)) >= 1 - 1e-9 for axis in normals):
            return False
        if len(normals) > 3:
            return False
        faces.append((a, b, c, normal))

    if len(normals) != 3 or any((b, a) not in directed for a, b in directed):
        return False
    # An extra loose edge or detached vertex is not part of the solid.
    for edge in mesh.edges:
        a, b = edge.vertices
        if (a, b) not in directed:
            return False
    reached = {0}
    stack = [0]
    while stack:
        for v in adjacent[stack.pop()]:
            if v not in reached:
                reached.add(v)
                stack.append(v)
    if len(reached) != len(points):
        return False

    coords = [tuple(dot(p, axis) for axis in normals) for p in local]
    lo, hi, spans = bounds(coords)
    if min(spans) <= 1e-8:
        return False
    # These are numerical checks on one solid, independent of the task's
    # 2 cm tolerance when comparing that solid with its requested dimensions.
    epsilon = min(1e-4, min(spans) * 1e-5)
    areas = [0.0] * 6
    orientation = 0
    volume6 = 0.0
    for a, b, c, normal in faces:
        axis = max(range(3), key=lambda i: abs(dot(normal, normals[i])))
        side = dot(normal, normals[axis])
        projected = [coords[v][axis] for v in (a, b, c)]
        if max(projected) - lo[axis] <= epsilon:
            high = 0
        elif hi[axis] - min(projected) <= epsilon:
            high = 1
        else:
            return False
        winding = (1 if side > 0 else -1) * (1 if high else -1)
        if orientation and winding != orientation:
            return False
        orientation = winding
        areas[2*axis + high] += abs(side) / 2
        volume6 += dot(local[a], normal)
    volume = math.prod(spans)
    return (all(math.isclose(area, volume / spans[i // 2], rel_tol=2e-5)
                for i, area in enumerate(areas))
            and math.isclose(abs(volume6) / 6, volume, rel_tol=2e-5))


def measure(index, obj, mesh, scale):
    matrix = obj.matrix_world
    if not mesh.vertices or not mesh.polygons:
        return None
    points = [tuple(float(v) * scale for v in matrix @ vertex.co) for vertex in mesh.vertices]
    if not all(math.isfinite(x) and abs(x) <= 1e6 for p in points for x in p):
        return None
    lo, hi, spans = bounds(points)
    rotation = matrix.to_quaternion()
    angle = math.degrees(2 * math.atan2(math.hypot(rotation.x, rotation.y, rotation.z),
                                         abs(rotation.w)))
    if not math.isfinite(angle):
        return None
    return {
        "objectIndex": index,
        "centerM": tuple((a + b) / 2 for a, b in zip(lo, hi)),
        "dimensionsM": spans,
        "rotationDeg": angle,
        "solidBox": solid_box(mesh, points),
    }


def component(target, candidate):
    def axes(field, expected):
        if candidate is None:
            return [0, 0, 0]
        # Blender coordinates are float32. Keep nominal tolerance endpoints.
        return [4 if abs(x - y) <= LENGTH_TOL + 1e-6 else 0
                for x, y in zip(candidate[field], expected)]

    center = axes("centerM", target[1])
    size = axes("dimensionsM", target[2])
    solid = 4 if candidate and candidate["solidBox"] else 0
    rotation = 2 if candidate and candidate["rotationDeg"] <= ANGLE_TOL + 1e-6 else 0
    return {"score": sum(center) + sum(size) + solid + rotation,
            "shape": solid, "dimensionsXYZ": size, "centerXYZ": center,
            "rotation": rotation, "observed": candidate}


def assign(candidates):
    # Eight masks suffice. Extend the previous table only, so each object
    # can satisfy at most one part. Unfilled slots always score zero.
    states = {0: (0, (None, None, None))}
    for candidate in candidates:
        old = states.copy()
        for i, target in enumerate(TARGETS):
            points = component(target, candidate)["score"]
            for mask, (total, slots) in old.items():
                flag = 1 << i
                if mask & flag or not points:
                    continue
                key = mask | flag
                if key not in states or total + points > states[key][0]:
                    chosen = slots[:i] + (candidate,) + slots[i+1:]
                    states[key] = (total + points, chosen)
    total, best = max(states.values(), key=lambda pair: pair[0])
    return total, {target[0]: component(target, item) for target, item in zip(TARGETS, best)}


def visible_collections(layer):
    allowed = set()
    pending = [layer.layer_collection]
    visits = 0
    while pending:
        node = pending.pop()
        visits += 1
        if visits > MAX_INSTANCES:
            raise LimitExceeded
        if node.exclude or node.collection.hide_render or node.collection.hide_viewport:
            continue
        allowed.add(node.collection.as_pointer())
        for child in bounded(node.children, MAX_INSTANCES):
            if len(pending) >= MAX_INSTANCES:
                raise LimitExceeded
            pending.append(child)
    return allowed


def evaluate():
    context = bpy.context
    scene, layer = context.scene, context.view_layer
    scale = scene.unit_settings.scale_length if scene.unit_settings.system != "NONE" else 1.0
    if not math.isfinite(scale) or scale <= 0:
        raise ValueError
    objects = list(bounded(scene.objects, MAX_OBJECTS))
    allowed = visible_collections(layer)
    graph = context.evaluated_depsgraph_get()
    instances = sum(1 for item in bounded(graph.object_instances, MAX_INSTANCES)
                    if item.is_instance and item.object.type not in IGNORED)
    candidates = []
    meshes = other = hidden = unusable = elements = 0
    for index, original in enumerate(objects):
        if original.type in IGNORED:
            continue
        if original.type != "MESH":
            other += 1
            continue
        meshes += 1
        if (original.hide_render or not original.visible_get(view_layer=layer)
                or not any(c.as_pointer() in allowed for c in bounded(original.users_collection, MAX_INSTANCES))):
            hidden += 1
            continue
        obj = original.evaluated_get(graph)
        mesh = obj.data
        elements += len(mesh.vertices) + len(mesh.edges) + len(mesh.polygons) + len(mesh.loops)
        if elements > MAX_ELEMENTS:
            raise LimitExceeded
        item = measure(index, obj, mesh, scale)
        if item is None:
            unusable += 1
        else:
            candidates.append(item)
    subtotal, parts = assign(candidates)
    # Objects are counted once each, even if they share a mesh datablock.
    bonus = 5 if meshes == len(candidates) == 3 and other == instances == 0 else 0
    composition = {"score": bonus, "meshObjects": meshes, "hiddenMeshes": hidden,
                   "unusableMeshes": unusable, "otherObjects": other, "instances": instances}
    return {"ok": True, "score": subtotal + bonus, "maxScore": 95,
            "parts": parts, "composition": composition}


def main():
    try:
        if not bpy.app.background or "--disable-autoexec" not in sys.argv:
            raise ValueError
        result = evaluate()
    except Exception as error:
        # No names, paths, file text, exception text or arbitrary model fields.
        result = {"ok": False, "score": 0, "maxScore": 95,
                  "error": "complexity_limit" if isinstance(error, LimitExceeded) else "unscorable"}
    print("COFFEE_SCORE=" + json.dumps(result, allow_nan=False, separators=(",", ":")), flush=True)


if __name__ == "__main__":
    main()
