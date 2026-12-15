#include "stdafx.h"
#include "CreateTask.h"
#include <cmath>
#include <iostream>
#include <string>

namespace {
bool positive(double value) {
    return std::isfinite(value) && value > 0;
}

bool makeSliceTask(CMuyeTask& task, double length, double width, double height) {
    double bottom;
    unsigned count;
    if (!(std::cin >> bottom >> count) || !std::isfinite(bottom) || bottom < 0 || count == 0 || count > 10000) {
        return false;
    }
    double used = bottom;
    std::vector<std::pair<double, int>> layers;
    for (unsigned i = 0; i < count; ++i) {
        double thickness;
        int repeat;
        if (!(std::cin >> thickness >> repeat) || !positive(thickness) || repeat < 1) {
            return false;
        }
        used += thickness * repeat;
        layers.emplace_back(thickness, repeat);
    }
    if (used > height) return false;

    CPara_GroupSlice settings(nullptr, ALIGN_NULL, false, CPara_GroupSlice::FLAG_TYPE_BOTTOM);
    settings.m_fH = height;
    settings.m_fW = length;
    settings.m_fD = width;
    settings.m_fMarginMin = 0;
    settings.m_rectMargin.top = 0;
    settings.m_rectMargin.bottom = bottom;
    settings.m_bUnload = true;
    return settings.CreateMuyeTask_AutoPlanSlices(task, height, length, width, layers, 0);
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
    path.push_back(new CCNCCmd_Line(MPoint(position, 0), MPoint(position, height)));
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
        task.m_strName = L"Nest MES";
        if (!task.SaveToFile(argv[2])) return 5;
        CMuyeTask reopened;
        if (!reopened.ReadFromFile(argv[2]) || reopened.m_vecSequence.empty()) return 6;
        return 0;
    } catch (CException* issue) {
        issue->Delete();
        return 7;
    } catch (...) {
        return 8;
    }
}
