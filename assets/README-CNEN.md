# DFDv2 Navigation Data for MSFS 2024

**AIRAC {{AIRAC}}**  
Jeppesen DFDv2 `{{DATASET_VERSION}}`

有效期：{{EFFECTIVE_FROM}} 至 {{EFFECTIVE_TO}}

Valid from {{EFFECTIVE_FROM}} to {{EFFECTIVE_TO}}.

## 安装 / Installation

1. 完全退出 Microsoft Flight Simulator 2024。

   Fully exit Microsoft Flight Simulator 2024.

2. 把整个 `dfdv2-msfs2024` 文件夹放入 MSFS 2024 实际使用的社区目录。

   Copy the entire `dfdv2-msfs2024` folder into the Community folder used by MSFS 2024.

3. 重新启动模拟器。

   Restart the simulator.

## 包内容 / Package contents

本包按 MSFS QMID 文件格切片，包含 APX 机场、跑道、ILS、程序分片，以及 NAX 导航台、航路点、航路分片。

This package is sliced by MSFS QMID cells and contains APX airport, runway, ILS and procedure tiles, plus NAX navaid, waypoint and airway tiles.

- 机场 / Airports：{{AIRPORTS}}
- 跑道 / Runways：{{RUNWAYS}}
- ILS 记录 / ILS records：{{ILS}}
- SID：{{SIDS}}
- STAR：{{STARS}}
- 进近 / Approaches：{{APPROACHES}}
- VOR：{{VORS}}
- NDB：{{NDBS}}
- 航路点 / Waypoints：{{WAYPOINTS}}
- 航路段 / Route segments：{{ROUTES}}

为避免第三方地景冲突，机场设施覆盖排除 / Airport facility overrides excluded: {{EXCLUDED_AIRPORTS}}

`package_order_hint` 已设置为 `CUSTOM_NAVDATA`。

`package_order_hint` is set to `CUSTOM_NAVDATA`.

## 已知限制 / Known limitations

- 仅用于飞行模拟，不可用于真实飞行。

  For flight simulation only. Do not use for real-world navigation.

- 少量 ARINC 424 过渡航段类型无法由当前 BGL 编译器直接表达；包含这些航段类型的程序会整体跳过，以避免生成无效航路。

  A small number of ARINC 424 transition leg types cannot be represented directly by the current BGL compiler. Entire procedures containing those leg types are skipped to avoid invalid routes.

- 空域边界、MSA、GLS 和部分非标准航段未转换。

  Airspace boundaries, MSA, GLS and some non-standard legs are not converted.

## 卸载 / Uninstallation

退出模拟器后，删除 `dfdv2-msfs2024` 文件夹。

Exit the simulator, then delete the `dfdv2-msfs2024` folder.

## 数据版权 / Data copyright

数据版权归 Navigraph / Jeppesen 所有，仅供本机个人模拟使用，请勿再分发。

The navigation data is copyrighted by Navigraph / Jeppesen. It is intended for personal local flight simulation only and must not be redistributed.
