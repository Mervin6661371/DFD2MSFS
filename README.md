# DFDV2 → MSFS 2024 导航数据工具 · 使用教程

> 适用：Microsoft Flight Simulator 2024（Steam / 独立版 / MS Store 版）
> 全程双击 `.cmd`，不需要编程基础。

---

## 一、这套工具是做什么的

把一个 DFDv2 数据库（`db.s3db`，来自 Navigraph / Jeppesen 订阅）转换成 MSFS 2024 能装的社区包，让模拟器使用这套导航数据：

- 机场、跑道、ILS
- SID / STAR / 进近程序（含 IAF / IF / FAF / MAP）
- 导航台（VOR / NDB）、航路点、航路
- RNP AR 程序会带 `rnpAr` 标记（模拟器类型仍显示 RNAV）

附带两个辅助工具：

1. **中国机场覆盖包**：让装了第三方地景的机场也能显示 DFDv2 的程序
2. **地景加载顺序修复工具**（`tools\MsfsSceneryOrder`）：修复 SU3 之后旧地景把导航数据盖掉的问题

---

## 二、开始之前的 3 个前提

| 前提 | 说明 |
|---|---|
| **1. 安装 MSFS 2024 SDK** | 默认 `C:\MSFS 2024 SDK`。工具会自动探测（C/D/E/F/G 盘根目录、Program Files、用户目录、环境变量 `MSFS_SDK_ROOT`/`MSFS_SDK`）；找不到会提示你粘贴 SDK 路径；也可用 `-SdkRoot "你的路径"` |
| **2. 自己的 DFDv2 数据库** | 文件名通常 `db.s3db`。**不能使用别人的**（版权） |
| **3. 完全退出 MSFS 2024** | 运行命令前确认任务管理器里没有 `FlightSimulator2024` |

> 工具自带 Node.js，不需要另装。

> **先双击 `检查环境.cmd` 自检**：PowerShell、Node、数据库、SDK、输出可写、Community、模拟器状态、文件完整性。全部 `OK` 再继续。

---

## 三、两个命令的区别（先看这个）

| 命令 | 作用 | 会不会装进游戏 |
|---|---|---|
| `开始转换.cmd` | 生成 + 编译 + 发布到 `output\dfdv2-msfs2024` | **不装**，只生成文件 |

| `更新中国机场覆盖.cmd` | 扫描本机中国机场地景，生成覆盖包 | **不装**，需手动复制 |

> 安装是**手动步骤**：把生成好的 `output\dfdv2-msfs2024` 整个文件夹复制到 Community。

---

## 四、首次安装（推荐流程）

### 第 0 步：自检

双击 `检查环境.cmd`，确认没有 `FAIL` 项。

### 第 1 步：放数据库

```
DFDV2MSFS2024\input\db.s3db
```

`input\` 里只放**一个** `.s3db`，旧的先删掉。

### 第 2 步：生成并手动安装全局导航包

双击 `开始转换.cmd`，等待约 3–5 分钟。

成功后，把 `output\dfdv2-msfs2024` 整个文件夹复制到 Community：

1. 先备份 Community 中原有的 `dfdv2-msfs2024`（如果有），改名或移走
2. 复制新的 `dfdv2-msfs2024` 进去
3. 路径一般是 `<你的安装目录>\Community`，例如 `D:\msfs2024\Community`

⚠️ **编译时 SDK 会拉起模拟器进程做“编译宿主”，请不要关闭它**，它会自己退出。
看到下面这行才算成功：

```
SUCCESS: ...\output\dfdv2-msfs2024 (5135 BGL, 5140 files, ... bytes)
```

### 第 3 步：生成中国机场覆盖包（可选）

双击 `更新中国机场覆盖.cmd`，约 1 分钟。

成功会显示 `Built 63 override BGLs for 60 unique airports` 之类的统计。

生成后手动安装：把 `output\zz-dfdv2-china-airport-overrides` 整个文件夹复制到 Community（覆盖前先备份旧包）。
如果提示 `No Chinese airport scenery packages were processed`，说明你没装中国机场地景，**跳过即可**。

### 第 4 步：修复地景加载顺序

先预览（不修改任何文件）：

```
tools\MsfsSceneryOrder\一键运行.cmd -DryRun
```

看列表：`机 = Y` 才是机场地景，`状态 = 需要修复` 才需要处理。

再正式运行：

```
tools\MsfsSceneryOrder\一键运行.cmd
```

- **直接回车** = 修复全部“需要修复”的机场地景
- 输入 `1,3,5-8` = 只修指定编号
- 输入 `a` = 全部（含非机场包）
- 最后输入 `y` 确认

工具会自动备份到 `Community 上一级\_scenery-order-backup-<时间>`，并生成 `一键还原.cmd`。

### 第 5 步：重启模拟器验证

进世界地图选几个机场，确认：

- 进近程序有 IAF / IF / FAF
- 地景的跑道、航站楼显示正常

---

## 五、只生成不安装（`开始转换.cmd`）

适用于：想先检查转换结果、或手动拷贝包。

```powershell
开始转换.cmd
```

流程与安装版相同，只是最后不复制到 Community。产物：

```
output\dfdv2-msfs2024\      ← 可直接手动复制进 Community
output\build-report-AIRAC-2612.json
```

运行结束会打印：

```
SUCCESS: ...\output\dfdv2-msfs2024 (5135 BGL, 5140 files, ... bytes)
```

⚠️ 同样会拉起模拟器编译宿主，**不要关**。

---

## 六、每月更新（4 步）

1. 完全退出 MSFS 2024
2. 清空 `input\`，放入新的 `db.s3db`
3. 双击 `开始转换.cmd`，然后把 `output\dfdv2-msfs2024` 复制到 Community
4. 双击 `更新中国机场覆盖.cmd`，然后把 `output\zz-dfdv2-china-airport-overrides` 复制到 Community
5. （有新地景时）双击 `tools\MsfsSceneryOrder\一键运行.cmd`
6. 重启模拟器

---

## 七、地景加载顺序工具（MsfsSceneryOrder）

### 用法速查

| 目的 | 命令 |
|---|---|
| 只看状态 | `一键运行.cmd -DryRun` |
| 修全部待修复的机场地景 | `一键运行.cmd` → 回车 → `y` |
| 只修指定包 | `一键运行.cmd -Packages "wfscenerystudio-*","kui-*"` |
| 旧导航补丁转 2024 原生 | `一键运行.cmd -All -FixNavdataPatchHint` |
| 指定 Community 路径 | `一键运行.cmd -CommunityRoot "E:\MSFS2024\Community"` |
| 还原 | 双击备份目录里的 `一键还原.cmd` |

### 状态含义

| 状态 | 含义 |
|---|---|
| `需要修复` | 缺 `package_order_hint`，或是 fs20 遗留包 |
| `已改/待确认` | manifest 已改好，但 Content.xml 还没重新登记；**不用再改** |
| `正常` | 已是 fs24 + hint |

### 路径自动探测

- Steam / 独立版：读 `%APPDATA%\Microsoft Flight Simulator 2024\UserCfg.opt`
- MS Store 版：读 `%LOCALAPPDATA%\Packages\Microsoft.Limitless_8wekyb3d8bbwe\LocalCache\UserCfg.opt`
- 自动找不到时会提示粘贴路径；也可用 `-CommunityRoot`（给上一级目录也行）

---

## 八、【重要】关于编译时拉起模拟器

SDK 的 `fspackagetool.exe` 会把**模拟器可执行文件当作编译宿主**启动，日志里的

```
Attached to EXE - waiting for completion.
```

就是这个机制。所以：

- 编译期间屏幕上可能出现模拟器进程，**不要关闭**
- 编译完成后它会自己退出
- 如果中途关掉，编译会中断；新版脚本会在 **约 15 秒内报告失败**，不会傻等

---

## 九、备份与还原

### 包备份

每次安装前，旧包自动备份到 `output\backups\`：

```
output\backups\community-dfdv2-msfs2024-<时间>\
output\backups\community-zz-dfdv2-china-airport-overrides-<时间>\
output\backups\dfdv2-msfs2024-<时间>\          ← output 里的旧生成物
```

还原：

```powershell
Copy-Item "D:\DFDV2MSFS2024\output\backups\community-dfdv2-msfs2024-<时间>\*" `
          "D:\msfs2024\Community\dfdv2-msfs2024\" -Recurse -Force
```

### 地景工具备份

`Community 上一级\_scenery-order-backup-<时间>\`，内含 `restore.ps1` 和可双击的 `一键还原.cmd`。

### 脚本备份

每次改脚本都会留下 `*.bak-<时间>`：

```
scripts\dfdv2-to-msfs.js.bak-<时间>
scripts\build-china-airport-overrides.js.bak-<时间>
Convert-DFDv2.ps1.bak-<时间>
```

还原脚本：

```powershell
Copy-Item "D:\DFDV2MSFS2024\scripts\dfdv2-to-msfs.js.bak-<时间>" `
          "D:\DFDV2MSFS2024\scripts\dfdv2-to-msfs.js" -Force
```

---

## 十、多台电脑 / 换机

| 内容 | 能否跨机复制 |
|---|---|
| 全局导航包 `dfdv2-msfs2024` | 技术上通用，但属于你自己的订阅数据，**仅限自己设备** |
| 覆盖包 `zz-dfdv2-china-airport-overrides` | ❌ **不建议**，必须在新机器上重新生成 |
| 工具链（脚本、runtime） | ✅ 可以 |

原因：覆盖包是「**本机地景的机场设施快照 + DFDv2 程序**」，换机器后：

- 没装的地景 → 飞机场数据在，但没有 3D 建筑
- 不同版本地景 → 跑道/停机位可能对不上
- 新机器独有的地景 → 没有覆盖，程序会再次被盖掉

新机器正确做法：放自己的 `db.s3db` → `开始转换.cmd` 并手动把包复制进 Community → **`更新中国机场覆盖.cmd`（关键，按新机器地景重建）并手动复制覆盖包** → `MsfsSceneryOrder` → 重启。

---

## 十一、常见问题

| 现象 | 处理 |
|---|---|
| `MSFS 2024 SDK was not found` | 工具会自动扫描常见位置；仍找不到时按提示粘贴 SDK 路径，或用 `-SdkRoot "D:\MSFS 2024 SDK"` |
| `Microsoft Flight Simulator is running` | 完全退出模拟器（含后台）再运行 |
| 编译中途卡住/失败 | 不要关闭弹出的模拟器编译宿主；等 `SUCCESS` |
| 找不到 Community | 用 `-CommunityRoot` 指定，或按提示粘贴 |
| 转换失败 | 看 `output\last-run.log`；临时文件在 `output\.work\` |
| 覆盖包失败 | 看 `output\china-overrides-update.log` |
| 机场没有程序 | 先跑 `MsfsSceneryOrder -DryRun`，看该地景是否 `需要修复` |
| 改完仍显示旧状态 | `已改/待确认` 属正常，重启模拟器即可 |
| 想彻底回退 | 手动备份 Community 里的包，或改用 `检查环境.cmd` 先排查 |
| 自检里某项 FAIL | 按详情处理：缺 SDK 就装、数据库没放就放、输出不可写就换目录 |

---

## 十二、数据说明（可选阅读）

### 转换规则

- 按 QMID 7 文件格切片（约 3.75° × 2.8125°）
- 官方 `fspackagetool.exe` 编译成真实 BGL
- 全局包 `package_order_hint = CUSTOM_NAVDATA`
- 中国覆盖包 `package_order_hint = CUSTOM_AIRPORT_PATCH`（排在第三方机场地景之后）

### IAF / IF / FAF

- IAF 来自 ARINC 描述码第 4 位的 `A`，每条进近过渡的第一条腿也会强制标 `isIAF`
- IF / FAF / MAP 分别对应 `I` / `F` / `M`
- 当前数据自检：25,400 条过渡 **全部有 IAF**；12,834 个进近中仅 15 个中国 ILS“无过渡基础版”缺 IF/FAF（源数据本身没有最后进近段，完整版 -Y/-Z 都正常）

### RNP AR

- 源数据 `authorization_required = Y`、`rnp = 0.3`、大量 RF 弧段的程序
- MSFS 的进近类型枚举里没有 RNP AR，只能编译成 `type="RNAV"`，但会带 `rnpAr="TRUE"` 标记
- 当前共 1,193 个进近带该标记

### 已知限制

- 少量 ARINC 过渡航段类型无法由 BGL 编译器表达，包含它们的整条程序会被跳过
- 空域边界、MSA、GLS 和部分非标准航段不转换
- 生成的导航数据仅供模拟飞行，不可用于真实飞行

---

## 十三、版权与分享

- 数据版权归 Navigraph / Jeppesen 所有，覆盖包还包含第三方地景作者的数据
- 可以分享：脚本、`runtime\`、`assets\`、`scripts\`、`tools\`、说明文档
- **不要分享**：`input\db.s3db`、`output\dfdv2-msfs2024`、`output\zz-dfdv2-china-airport-overrides`
- 朋友需要用自己的数据库，按本文第四章流程自行生成

---

## 十四、目录结构速查

```
DFDV2MSFS2024\
├─ input\                    放你的 db.s3db
├─ output\
│   ├─ dfdv2-msfs2024\       生成的全局导航包
│   ├─ zz-dfdv2-china-airport-overrides\  中国机场覆盖包
│   ├─ backups\              旧包备份
│   └─ last-run.log          最近一次转换日志
├─ scripts\                  转换 / 编译 / 校验脚本
├─ tools\MsfsSceneryOrder\   地景加载顺序修复工具
├─ runtime\node.exe          自带 Node 运行时
├─ assets\                   README 模板
├─ 检查环境.cmd              运行前自检
├─ 开始转换.cmd              只生成不安装

├─ 更新中国机场覆盖.cmd       生成覆盖包（不安装）
└─ 使用教程.md               本文
```
