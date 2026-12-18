#include "stdafx.h"
#include "CreateTask.h"
#include <algorithm>
#include <cmath>
#include <iostream>
#include <map>
#include <memory>
#include <string>

namespace {
bool positive(double value) {
    return std::isfinite(value) && value > 0;
}

bool matchesSliceCuts(CMuyeTask& task, double length, double height, const std::vector<double>& expected) {
    constexpr double tolerance = 0.001;
    std::vector<double> actual;
    const auto& path = task.m_vecCncData[SURFACE_FRONT];
    for (size_t i = 0; i < path.size(); ++i) {
        if (!path[i]->IsLineCmd()) continue;
        const auto* line = static_cast<const CCNCCmd_Line*>(path[i]);
        const auto& from = line->m_pt1;
        const auto& to = line->m_pt2;
        if (std::abs(from.y - to.y) <= tolerance && from.y > tolerance && from.y < height - tolerance
            && (std::min)(from.x, to.x) <= tolerance && (std::max)(from.x, to.x) >= length - tolerance) {
            actual.push_back(from.y);
        }
    }
    std::sort(actual.begin(), actual.end());
    return std::equal(actual.begin(), actual.end(), expected.begin(), expected.end(),
        [tolerance](double left, double right) { return std::abs(left - right) <= tolerance; });
}

bool makeSliceTask(CMuyeTask& task, double length, double width, double height) {
    double bottom;
    unsigned count;
    if (!(std::cin >> bottom >> count) || !std::isfinite(bottom) || bottom < 0 || count == 0 || count > 10000) {
        return false;
    }
    CPara_GroupSlice settings(nullptr, ALIGN_NULL, false, CPara_GroupSlice::FLAG_TYPE_TOP_ONE);
    settings.m_inPos = ALIGN_TOPRIGHT;
    settings.m_fW = length;
    settings.m_fD = width;
    settings.m_fRealH = height;
    settings.m_rectOverCut.left = 20;
    settings.m_rectOverCut.right = 20;

    double used = bottom;
    std::vector<CSliceExtPropItem> layers;
    std::vector<double> cutHeights;
    if (bottom > 0) cutHeights.push_back(bottom);
    std::map<int, int> quantities;
    for (unsigned i = 0; i < count; ++i) {
        double thickness;
        int repeat;
        if (!(std::cin >> thickness >> repeat) || !positive(thickness) || repeat < 1) {
            return false;
        }
        if (thickness * repeat > height - used) return false;
        for (int piece = 0; piece < repeat; ++piece) {
            used += thickness;
            if (used < height) cutHeights.push_back(used);
        }
        layers.emplace_back(thickness, repeat);
        quantities[FLOAT2INT(thickness)] += repeat;
    }
    if (used > height) return false;

    settings.m_fH = height;
    // The CPS property grid maps physical lower/upper margins to top/bottom.
    settings.m_rectMargin.top = bottom;
    settings.m_rectMargin.bottom = height - used;
    if (settings.m_rectMargin.bottom > 0) settings.m_nFlags |= CPara_GroupSlice::FLAG_SPLIT_FIRST;
    if (bottom > 0) settings.m_nFlags |= CPara_GroupSlice::FLAG_SPLIT_LAST;
    settings.m_items.SetSize(count);
    for (unsigned i = 0; i < count; ++i) {
        settings.m_items[i].m_heights += layers[i];
    }

    CCutPathTask path(length, height, width);
    path.m_strName = L"TopOne-Slice";
    int extraCount = 0;
    CCutPathTask* extraPaths = nullptr;
    CBArray<MYREAL> splits;
    const bool created = settings.GetCutPath(path, extraCount, extraPaths, splits);
    const std::unique_ptr<CCutPathTask[]> extraOwner(extraPaths);
    if (!created) return false;
    path.LogicSize();
    for (int i = 0; i < extraCount; ++i) extraPaths[i].LogicSize();
    settings.m_fH = path.m_fHeight;
    settings.m_nH = settings.GetTotalNumber();
    settings.ToMuyeTask(task, path, extraCount, extraPaths, splits);
    if (!matchesSliceCuts(task, length, height, cutHeights)) return false;
    // The native serializer writes separator positions only for a split task.
    if (!task.m_splitInfo.IsNull()) task.SetTaskType(CMuyeTask::FLAG_SPLITTASK);

    auto* info = task.JData();
    info->add("create_type", "CDlgCreateGroupSlice_Prop");
    info->add("create_prop", settings.SaveToJson());
    auto* unloads = new Json(Json::json_array);
    for (const auto& layer : layers) unloads->add(layer.m_fHeight * layer.m_iNum);
    info->add("PushUnloads_Len", unloads);
    if (!info->get("SliceList")) {
        auto* slices = new Json(Json::json_array);
        for (const auto& [thickness, quantity] : quantities) {
            auto* slice = new Json(Json::json_object);
            slice->add("Shick", thickness);
            slice->add("Num", quantity);
            slices->add(slice);
        }
        info->add("SliceList", slices);
    }
    return true;
}

bool makeVerticalTask(CMuyeTask& task, double length, double width, double height) {
    unsigned axis;
    double position;
    int repeat;
    if (!(std::cin >> axis >> position >> repeat) || axis > 1 || !positive(position)
        || position >= (axis == 0 ? length : width) || repeat < 1) {
        return false;
    }
    const SURFACE_TYPE surface = axis == 0 ? SURFACE_FRONT : SURFACE_LEFT;
    auto& path = task.m_vecCncData[surface];
    std::vector<double> positions{position};
    const double limit = axis == 0 ? length : width;
    while (std::cin >> position) {
        if (!positive(position) || position >= limit || position == positions.back()) return false;
        positions.push_back(position);
    }
    if (!std::cin.eof()) return false;

    // Traverse between cuts outside the two faces of the foam.
    constexpr double clearance = 1.0;
    MPoint start(positions.front(), 0);
    for (size_t i = 0; i < positions.size(); ++i) {
        const bool last = i + 1 == positions.size();
        const double farFace = i % 2 == 0 ? height : 0;
        const double endHeight = last ? farFace : i % 2 == 0 ? height + clearance : -clearance;
        const MPoint end(positions[i], endHeight);
        path.push_back(new CCNCCmd_Line(start, end));
        if (!last) {
            start = MPoint(positions[i + 1], endHeight);
            path.push_back(new CCNCCmd_Line(end, start));
        }
    }
    path.UpdateAnglePulseInfo();
    task.m_vecSequence.push_back(surface);
    task.m_vecEdited[surface] = true;
    task.CheckEdited();
    task.m_iNum = repeat;
    return true;
}
}

int wmain(int argc, wchar_t** argv) {
    if (argc != 3 || !AfxWinInit(GetModuleHandle(nullptr), nullptr, GetCommandLine(), 0)) return 2;
    try {
        double length, width, height;
        if (!(std::cin >> length >> width >> height) || !positive(length) || !positive(width) || !positive(height)) return 3;
        CMuyeTask task(length, height, width);
        task.m_iNum = 1;
        const std::wstring mode(argv[1]);
        const bool created = mode == L"slice" ? makeSliceTask(task, length, width, height)
            : mode == L"vertical" && makeVerticalTask(task, length, width, height);
        if (!created || task.m_vecSequence.empty()) return 4;
        task.m_strName = mode == L"slice" ? L"TopOne-Slice" : L"Nest MES";
        if (!task.SaveToFile(argv[2])) return 5;
        CMuyeTask reopened;
        if (!reopened.ReadFromFile(argv[2]) || reopened.m_vecSequence.empty()) return 6;
        if (mode == L"slice") {
            auto* info = reopened.GetJsonData();
            if (!info || !info->get("create_prop") || !info->get("SliceList") || !info->get("PushUnloads_Len")
                || reopened.m_splitInfo.m_vecSplitPos != task.m_splitInfo.m_vecSplitPos
                || reopened.m_splitInfo.m_dwFlag != task.m_splitInfo.m_dwFlag) {
                return 6;
            }
        }
        return 0;
    } catch (CException* issue) {
        issue->Delete();
        return 7;
    } catch (...) {
        return 8;
    }
}
