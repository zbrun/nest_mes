from collections import Counter
from dataclasses import dataclass
from math import ceil
from time import monotonic

import packingsolver.rectangleguillotine as packing
from ortools.sat.python import cp_model


@dataclass
class Pattern:
    thickness: int
    parts: list
    counts: Counter


def rectangular_blocks(lines, indices, length, width, limit=500):
    by_size = {}
    for index in indices:
        line = lines[index]
        size = tuple(sorted((line["length_mm"], line["width_mm"])))
        by_size.setdefault(size, []).append(index)

    for (short, long), orders in by_size.items():
        remaining = min(limit, sum(lines[index]["quantity"] for index in orders))
        candidates = []
        for a, b in {(short, long), (long, short)}:
            for columns in range(1, min(length // a, remaining) + 1):
                rows = min(width // b, remaining // columns)
                if rows:
                    candidates.append((rows * columns, a, b, columns, rows))
        if not candidates:
            continue
        count, a, b, columns, rows = max(
            candidates, key=lambda block: (block[0], -abs(block[1] * block[3] - block[2] * block[4]), block)
        )
        parts = []
        for index in orders:
            copies = min(count - len(parts), lines[index]["quantity"])
            for position in range(len(parts), len(parts) + copies):
                parts.append({"line": index, "x": position % columns * a, "y": position // columns * b, "l": a, "w": b})
        yield a * columns, b * rows, parts


def layer_pattern(lines, indices, length, width, seconds):
    blocks = list(rectangular_blocks(lines, indices, length, width))
    if not blocks:
        return None
    builder = packing.InstanceBuilder()
    builder.set_objective(packing.Objective.Knapsack)
    builder.add_bin_type(length, width, copies=1)
    for block_length, block_width, _ in blocks:
        builder.add_item_type(block_length, block_width, copies=1)
    parameters = packing.OptimizeParameters()
    parameters.time_limit = seconds
    parameters.verbosity_level = 0
    solution = packing.optimize(builder.build(), parameters).solution
    if not solution.number_of_different_bins() or not solution.feasible():
        return None
    parts = []
    for node in solution.bin(0).nodes:
        if node.f < 0 or node.item_type_id < 0:
            continue
        block_length, block_width, block_parts = blocks[node.item_type_id]
        rotated = (node.r - node.l, node.t - node.b) != (block_length, block_width)
        for part in block_parts:
            x, y, a, b = (part[key] for key in ("x", "y", "l", "w"))
            if rotated:
                x, y, a, b = y, block_length - x - a, b, a
            parts.append({"line": part["line"], "x": node.l + x, "y": node.b + y, "l": a, "w": b})
    if parts:
        align_right(parts, length)
        return Pattern(lines[indices[0]]["height_mm"], parts, Counter(part["line"] for part in parts))


def align_right(parts, length):
    left = min(part["x"] for part in parts)
    right = max(part["x"] + part["l"] for part in parts)
    if sum((2 * part["x"] + part["l"] - left - right) * part["l"] * part["w"] for part in parts) < 0:
        for part in parts:
            part["x"] = left + right - part["x"] - part["l"]
    for part in parts:
        part["x"] += length - right


def solve_material(material, lines, stock, options, stop):
    deadline = monotonic() + options["time_limit"]
    planning_deadline = monotonic() + options["time_limit"] * (1 if options["mode"] == "A" else 0.45)
    side = options["side_skin"]
    bottom = options["bottom_skin"]
    demand = [line["quantity"] for line in lines]
    groups = {}
    for index, line in enumerate(lines):
        if line["height_mm"] >= options["min_cut"]:
            groups.setdefault(line["height_mm"], []).append(index)
    cache = {}

    def patterns(length, width, height):
        key = (length, width, height)
        if key in cache:
            return cache[key]
        result = []
        seen = set()
        for thickness, indices in groups.items():
            if height < max(thickness, options["min_group"]):
                continue
            fitting = []
            for index in indices:
                a, b = lines[index]["length_mm"], lines[index]["width_mm"]
                if (a <= length and b <= width) or (b <= length and a <= width):
                    fitting.append(index)
            if not fitting:
                continue
            for selection in [fitting, *([index] for index in fitting)]:
                remaining = planning_deadline - monotonic()
                if stop.is_set() or remaining <= 0:
                    break
                patt = layer_pattern(lines, selection, length, width, min(0.12, remaining))
                if patt:
                    signature = tuple(sorted(patt.counts.items()))
                    if signature not in seen:
                        result.append(patt)
                        seen.add(signature)
            # Small regular blocks fill remainders without splitting individual order lines.
            for index in fitting:
                if stop.is_set() or monotonic() >= planning_deadline:
                    break
                for limit in range(1, min(12, lines[index]["quantity"]) + 1):
                    _, _, parts = next(rectangular_blocks(lines, [index], length, width, limit))
                    signature = ((index, len(parts)),)
                    if signature not in seen:
                        align_right(parts, length)
                        result.append(Pattern(thickness, parts, Counter({index: len(parts)})))
                        seen.add(signature)
        cache[key] = result
        return result

    def geometry(item, section_length):
        width = item["width_mm"] - 2 * side
        height = item["height_mm"] - bottom - options["top_skin"]
        return section_length - 2 * side, width, height

    placements = []
    status = "无候选排样"
    if options["mode"] == "A" and stock:
        item = stock[0]
        length, width, height = geometry(item, item["length_mm"])
        remaining = demand.copy()
        used = []
        candidates = sorted(patterns(length, width, height), key=lambda p: sum(
            part["l"] * part["w"] for part in p.parts
        ), reverse=True)
        # Build one contiguous group per thickness. Commit its layers only if the group meets the minimum.
        free = height
        for thickness in sorted(groups):
            group = []
            trial = remaining.copy()
            for pattern in candidates:
                if pattern.thickness != thickness or free < thickness:
                    continue
                cap = min(free // thickness, *(trial[index] // count for index, count in pattern.counts.items()))
                if cap:
                    group.append((pattern, cap))
                    free -= thickness * cap
                    for index, count in pattern.counts.items():
                        trial[index] -= count * cap
            group_height = thickness * sum(count for _, count in group)
            if group_height >= options["min_group"]:
                used.extend(group)
                remaining = trial
            else:
                free += group_height
        if used:
            placements.append((item, 1, [(0, item["length_mm"], used)]))
        status = "贪心排样"
    elif stock:
        model = cp_model.CpModel()
        counts = [[] for _ in lines]
        selections = []
        stock_count = sum(item["quantity"] for item in stock)
        largest_volume = max(item["length_mm"] * item["width_mm"] * item["height_mm"] for item in stock)
        for item in stock:
            raw_length = item["length_mm"]
            lengths = {(raw_length,)}
            if options["mode"] == "B.1" and options["allow_split"]:
                cuts = sorted({
                    dimension + side * 2 for line in lines
                    for dimension in (line["length_mm"], line["width_mm"])
                    if dimension + side * 2 < raw_length
                })
                for cut in cuts[-12:]:
                    lengths.add((cut, raw_length - cut))
            for copy in range(1, min(item["quantity"], sum(demand)) + 1):
                alternatives = []
                for sections in sorted(lengths, key=lambda s: (len(s), s)):
                    if stop.is_set() or monotonic() >= deadline:
                        break
                    use = model.new_bool_var("stock_layout")
                    alternatives.append(use)
                    section_vars = []
                    offset = 0
                    for section in sections:
                        length, width, height = geometry(item, section)
                        available = []
                        by_thickness = {}
                        for pattern in patterns(length, width, height):
                            upper = min(height // pattern.thickness, *(demand[i] // n for i, n in pattern.counts.items()))
                            number = model.new_int_var(0, upper, "layers")
                            available.append((pattern, number))
                            by_thickness.setdefault(pattern.thickness, []).append(number)
                            for index, count in pattern.counts.items():
                                counts[index].append(count * number)
                        model.add(sum(p.thickness * n for p, n in available) <= max(0, height) * use)
                        for thickness, numbers in by_thickness.items():
                            active = model.new_bool_var("thickness_group")
                            model.add(sum(numbers) >= ceil(options["min_group"] / thickness)).only_enforce_if(active)
                            model.add(sum(numbers) == 0).only_enforce_if(active.Not())
                        section_vars.append((offset, section, available))
                        offset += section
                    model.add(sum(n for _, _, layers in section_vars for _, n in layers) >= use)
                    selections.append((item, copy, use, section_vars))
                model.add(sum(alternatives) <= 1)
        for need, actual in zip(demand, counts):
            model.add(sum(actual) <= need)
        costs = [
            (3 * ceil(1000 * item["length_mm"] * item["width_mm"] * item["height_mm"] / largest_volume)
             + len(sections)) * use
            for item, _, use, sections in selections
        ]
        model.maximize((3002 * stock_count + 1) * sum(term for row in counts for term in row) - sum(costs))
        solver = cp_model.CpSolver()
        solver.parameters.max_time_in_seconds = max(0.01, deadline - monotonic())
        solution = solver.solve(model)
        status = {cp_model.OPTIMAL: "候选范围内最优", cp_model.FEASIBLE: "可行解"}.get(solution, "时限内未得到可行解")
        if not any(counts):
            status = "无候选排样"
        if solution in (cp_model.OPTIMAL, cp_model.FEASIBLE):
            for item, copy, use, sections in selections:
                if solver.value(use):
                    placements.append((item, copy, [
                        (offset, size, [(pattern, solver.value(number)) for pattern, number in available if solver.value(number)])
                        for offset, size, available in sections
                    ]))

    used_counts = Counter()
    foams = []
    for item, copy, sections in placements:
        drawings = []
        volume = 0
        for offset, size, patterns_used in sections:
            z = bottom
            layer_groups = []
            for pattern, repeat in sorted(patterns_used, key=lambda entry: entry[0].thickness):
                parts = [
                    {**part, "x": part["x"] + offset + side, "y": part["y"] + side,
                     "order_no": lines[part["line"]]["order_no"]}
                    for part in pattern.parts
                ]
                for part in parts:
                    used_counts[part["line"]] += repeat
                    volume += part["l"] * part["w"] * pattern.thickness * repeat
                layer_groups.append({"z": z, "thickness": pattern.thickness, "repeat": repeat, "parts": parts})
                z += repeat * pattern.thickness
            drawings.append({"x": offset, "length": size, "layers": layer_groups})
        raw_volume = item["length_mm"] * item["width_mm"] * item["height_mm"]
        foams.append({**item, "copy": copy, "sections": drawings, "utilization": volume / raw_volume})
    return {"material": material, "state": status, "foams": foams, "remaining": [
        {**line, "quantity": demand[index] - used_counts[index]}
        for index, line in enumerate(lines) if demand[index] > used_counts[index]
    ]}
