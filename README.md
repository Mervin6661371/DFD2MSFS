# DFDv2 转 MSFS 2024 导航数据工具

> 新手请先看 **[使用教程.md](使用教程.md)**（图文步骤 + 常见问题）。

# DFDv2 to MSFS 2024 Navigation Data Toolkit

把任意一个当前版本的 DFDv2 `.s3db` 文件放进去，即可生成真正的 MSFS 2024 BGL 社区包。

Place a current DFDv2 `.s3db` database in the `input` folder to generate a native MSFS 2024 BGL Community package.

## 目录 / Directory

```text
DFDV2-MSFS2024-Toolkit
├─ input                 把新的 .s3db 放在这里 / Place the new .s3db file here
├─ output                转换后的社区包和构建报告 / Generated package and build reports
├─ runtime               自带的 Node.js 运行时 / Bundled Node.js runtime
├─ scripts               转换、校验和清单脚本 / Conversion, validation and manifest scripts
├─ assets                输出包内的 README 模板 / README template for the generated package
├─ 检查环境.cmd          运行前自检 / Environment self-check
└─ 开始转换.cmd          生成社区包，不安装 / Build the package without installing it
```

## 运行前自检 / Environment check

双击 `检查环境.cmd`，会检查：PowerShell 版本、自带 Node 运行时、`input` 数据库、MSFS SDK、输出目录是否可写、Community 路径、模拟器是否已退出、关键文件是否齐全。有 `FAIL` 先处理，再开始转换。

Double-click `检查环境.cmd` to verify PowerShell, the bundled Node runtime, the input database, the MSFS SDK, output write access, the Community path, simulator state and file completeness. Fix any `FAIL` before converting.

## 标准用法 / Standard usage

1. 完全退出 Microsoft Flight Simulator 2024。

   Fully exit Microsoft Flight Simulator 2024.

2. 清空 `input` 中旧版本文件，只放入当前数据库，例如：

   Remove old files from `input` and place only the current database there, for example:

   ```text
   input\db.s3db
   ```

3. 双击 `开始转换.cmd`。

   Double-click `开始转换.cmd`.

4. 完成后，把下面的文件夹放入社区目录：

   After conversion, copy the following folder into the Community folder:

   ```text
   output\dfdv2-msfs2024
   ```

   对于本机，应放入：

   For this computer, use:

   ```text
   E:\历史\Community
   ```

5. 重新启动模拟器。

   Restart the simulator.

安装是手动步骤：把 `output\dfdv2-msfs2024` 整个文件夹复制到 Community（覆盖前先备份旧包）。

Installation is manual: copy the generated `output\dfdv2-msfs2024` folder into the Community folder (back up the previous package first).

### 每月完整更新 / Monthly full update

1. 完全退出 MSFS 2024。
2. 清空 `input`，只放入新的 `db.s3db`。
3. 双击 `开始转换.cmd`，生成全局导航包，然后把 `output\dfdv2-msfs2024` 复制到 Community。
4. 双击 `更新中国机场覆盖.cmd` 生成覆盖包，然后把 `output\zz-dfdv2-china-airport-overrides` 复制到 Community。
5. 双击 `tools\MsfsSceneryOrder\一键运行.cmd`（可先加 `-DryRun` 预览），修复地景包的加载顺序。
6. 重新启动 MSFS 2024。

1. Fully exit MSFS 2024.
2. Clear `input`, then place only the new `db.s3db` file there.
3. Double-click `开始转换.cmd`, then copy `output\dfdv2-msfs2024` into the Community folder.
4. Double-click `更新中国机场覆盖.cmd` to rebuild it, then copy `output\zz-dfdv2-china-airport-overrides` into the Community folder.
5. Double-click `tools\MsfsSceneryOrder\一键运行.cmd` (add `-DryRun` to preview) to fix the scenery package load order.
6. Restart MSFS 2024.

## 配套工具：地景加载顺序修复 / Companion tool: scenery load order fix

MSFS 2024 SU3 之后，缺少 `package_order_hint` 的第三方地景会被加载到最后，覆盖导航数据，表现为机场的 SID / STAR / 进近消失。

`tools\MsfsSceneryOrder\` 提供一键修复（自动备份、生成 `一键还原.cmd`、支持自选包）。详见该目录下的 `README.md`。

中国机场覆盖包 `zz-dfdv2-china-airport-overrides` 现在生成时就是 2024 原生清单（`content_type: SCENERY` + `package_order_hint: CUSTOM_AIRPORT_PATCH` + 2024 `builder`），不需要再手动修改。

MSFS 2024 SU3+ loads packages without `package_order_hint` last, which overrides navdata and hides SID/STAR/approach procedures. The companion tool in `tools\MsfsSceneryOrder\` fixes this with automatic backups and a one-click restore script.

The China airport override package is now generated as a 2024-native manifest (`content_type: SCENERY`, `package_order_hint: CUSTOM_AIRPORT_PATCH`, 2024 `builder`), so no manual editing is required.

## 分享给朋友 / Sharing with a friend

可以分享：本工具的所有脚本与运行时（**不含** `input\` 和 `output\`）。

不要分享：`input\db.s3db`、`output\dfdv2-msfs2024`、`output\zz-dfdv2-china-airport-overrides`——它们包含 Navigraph / Jeppesen 以及第三方地景作者的版权数据。

朋友需要用自己的 DFDv2 数据库，放入 `input\` 后按上面流程自行生成。

You may share the toolkit scripts and bundled runtime, but **not** `input\` or `output\`. The database and generated packages contain copyrighted Navigraph / Jeppesen and third-party scenery data. Your friend must use their own DFDv2 database.

## 更新已有导航数据 / Updating existing navigation data

- 转换阶段不会读取或修改已在社区目录中的旧包。

  The conversion stage does not read or modify an existing package in the Community folder.

- `output\dfdv2-msfs2024` 已存在时，旧版本会移到 `output\backups`。

  If `output\dfdv2-msfs2024` already exists, the previous version is moved to `output\backups`.

- 安装为手动步骤；覆盖 Community 里的旧包前，请先自行备份。

  Installation is manual; back up the existing Community package before replacing it.

- 转换失败时会保留 `output\.work` 和 `output\last-run.log`，便于检查。

  If conversion fails, `output\.work` and `output\last-run.log` are kept for inspection.

- 构建成功后会生成 `output\build-report-AIRAC-*.json`，记录源库哈希、AIRAC、统计和文件数量。

  After a successful build, `output\build-report-AIRAC-*.json` records the source database hash, AIRAC cycle, statistics and file counts.

## 工具要求 / Requirements

- Windows 10 或 Windows 11。

  Windows 10 or Windows 11.

- 已安装 MSFS 2024 SDK，默认位置为 `C:\MSFS 2024 SDK`。

  The MSFS 2024 SDK must be installed. The default location is `C:\MSFS 2024 SDK`.

- 工具自带 Node.js，不需要另外安装 Node。
- 工具文件夹必须可写（不要放在 `Program Files` 等受保护目录），否则无法生成输出。

  Node.js is bundled with the toolkit, so a separate Node.js installation is not required.

- 模拟器必须完全退出。若 SDK 工具检测到游戏进程，它可能等待游戏而不是立即编译。

  The simulator must be fully closed. If the SDK detects the game process, it may wait for the game instead of starting compilation.

如果 SDK 不在默认位置，可在 PowerShell 中指定：

If the SDK is installed elsewhere, specify its location in PowerShell:

```powershell
.\Convert-DFDv2.ps1 -SdkRoot "D:\MSFS 2024 SDK"
```

生成后手动复制到社区目录：

Copy the generated package into your Community folder manually:

```powershell
Copy-Item "D:\DFDV2MSFS2024\output\dfdv2-msfs2024" "E:\MSFS2024\Community\" -Recurse
```

只生成 XML 源文件、不编译 BGL：

Generate XML sources only, without compiling BGL files:

```powershell
.\Convert-DFDv2.ps1 -SourcesOnly
```

全局导航包更新完成后，双击 `更新中国机场覆盖.cmd`，让脚本重新扫描所有第三方中国机场地景，并将新 AIRAC 的 SID/STAR/IAP 合并到独立覆盖 BGL。生成后的覆盖包位于 `output\zz-dfdv2-china-airport-overrides`，需要手动复制到 Community。

After the global navigation package has been updated, double-click `更新中国机场覆盖.cmd`. It rescans all installed Chinese airport scenery packages, merges the current AIRAC SID/STAR/IAP data into independent override BGLs, backs up the previous override package, and installs the new one.

该步骤不会修改任何原始地景 BGL。只有在全局包、当前 AIRAC 程序数据和地景包都就绪后才能运行；脚本会自动检查缺失机场并中止，而不是静默跳过。

This step never modifies the original scenery BGL files. It fails instead of silently skipping airports when the donor navigation package is missing an airport.

默认情况下，`exclude-airports.txt` 中的机场不会生成 APX 机场设施覆盖记录。机场地景兼容由后面的 `zz-dfdv2-china-airport-overrides` 包统一处理，因此当前默认不排除任何机场。

By default, airports listed in `exclude-airports.txt` do not generate APX airport facility overrides. Airport scenery compatibility is handled by the later-loading `zz-dfdv2-china-airport-overrides` package, so no airports are excluded by default.

## 转换规则 / Conversion rules

- 按 QMID 7 文件格切片，文件格尺寸为 3.75° × 2.8125°。

  Files are sliced by QMID level 7 cells, each approximately 3.75° × 2.8125°.

- 按 QMID 4 目录组织，目录范围约为 30° × 22.5°。

  Files are organized into QMID level 4 directories covering approximately 30° × 22.5°.

- 使用官方 `fspackagetool.exe` 编译为真实 BGL。

  The official `fspackagetool.exe` compiles the sources into native BGL files.

- `package_order_hint` 设置为 `CUSTOM_NAVDATA`。

  `package_order_hint` is set to `CUSTOM_NAVDATA`.

- 排除机场的全局航路、导航台和航路点仍会保留。

  Global airways, navaids and enroute waypoints for excluded airports are still retained.

- 最终重新计算 `manifest.json`、`layout.json` 和实际包大小。

  `manifest.json`, `layout.json` and the actual package size are recalculated at the end.

## 已知限制 / Known limitations

- 少量 ARINC 424 过渡航段类型无法由当前 BGL 编译器直接表达；包含不能可靠映射航段的整个程序会被跳过。

  A small number of ARINC 424 transition leg types cannot be represented directly by the current BGL compiler. Entire procedures containing unreliable leg mappings are skipped.

- 空域边界、MSA、GLS 和部分非标准航段未转换。

  Airspace boundaries, MSA, GLS and some non-standard legs are not converted.

- 转换结果是模拟器导航数据，不可用于真实飞行。

  The generated data is for flight simulation only and must not be used for real-world navigation.

- 数据版权归 Navigraph / Jeppesen 所有；工具本身不包含导航数据库。

  The navigation data is copyrighted by Navigraph / Jeppesen. The toolkit itself does not include a navigation database.
