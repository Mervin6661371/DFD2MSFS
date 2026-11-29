# DFDv2 转 MSFS 2024 导航数据工具

# DFDv2 to MSFS 2024 Navigation Data Toolkit
> [!CAUTION]
> 请在release下载zip！！！ code页缺少**code.exe**会导致转换失败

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
├─ 开始转换.cmd          生成社区包，不安装 / Build the package without installing it
└─ 一键转换并安装.cmd    生成并安装到社区目录 / Build and install into the Community folder
```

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

如果希望工具自动备份旧包并安装，直接双击 `一键转换并安装.cmd`。

To back up the previous package and install the new one automatically, double-click `一键转换并安装.cmd`.

### 每月完整更新 / Monthly full update

1. 完全退出 MSFS 2024。
2. 清空 `input`，只放入新的 `db.s3db`。
3. 双击 `一键转换并安装.cmd`，更新全局导航包。
4. 双击 `更新中国机场覆盖.cmd`，重新生成并安装中国机场地景兼容包。
5. 重新启动 MSFS 2024。

1. Fully exit MSFS 2024.
2. Clear `input`, then place only the new `db.s3db` file there.
3. Double-click `一键转换并安装.cmd` to update the global navigation package.
4. Double-click `更新中国机场覆盖.cmd` to rebuild and install the Chinese airport scenery compatibility package.
5. Restart MSFS 2024.

## 更新已有导航数据 / Updating existing navigation data

- 转换阶段不会读取或修改已在社区目录中的旧包。

  The conversion stage does not read or modify an existing package in the Community folder.

- `output\dfdv2-msfs2024` 已存在时，旧版本会移到 `output\backups`。

  If `output\dfdv2-msfs2024` already exists, the previous version is moved to `output\backups`.

- 使用自动安装时，社区目录中的旧版本也会先备份，再切换新包。

  Automatic installation backs up the existing Community package before switching to the new one.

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

  Node.js is bundled with the toolkit, so a separate Node.js installation is not required.

- 模拟器必须完全退出。若 SDK 工具检测到游戏进程，它可能等待游戏而不是立即编译。

  The simulator must be fully closed. If the SDK detects the game process, it may wait for the game instead of starting compilation.

如果 SDK 不在默认位置，可在 PowerShell 中指定：

If the SDK is installed elsewhere, specify its location in PowerShell:

```powershell
.\Convert-DFDv2.ps1 -SdkRoot "D:\MSFS 2024 SDK"
```

自动安装时也可以明确指定社区目录：

You can also specify the Community folder explicitly during automatic installation:

```powershell
.\Convert-DFDv2.ps1 -Install -CommunityRoot "E:\历史\Community"
```

只生成 XML 源文件、不编译 BGL：

Generate XML sources only, without compiling BGL files:

```powershell
.\Convert-DFDv2.ps1 -SourcesOnly
```

全局导航包更新完成后，双击 `更新中国机场覆盖.cmd`，让脚本重新扫描所有第三方中国机场地景，并将新 AIRAC 的 SID/STAR/IAP 合并到独立覆盖 BGL。脚本会备份旧覆盖包，再安装新版本。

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
