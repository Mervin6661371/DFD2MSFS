# MSFS 2024 地景加载顺序修复工具

解决 **MSFS 2024 SU3 之后**常见的问题：

> 装了第三方机场地景后，机场的 SID / STAR / 进近程序消失，或者和导航数据（Navigraph、DFDv2 等）冲突。

## 原因

MSFS 2024 SU3 起，包加载顺序由每个包 `manifest.json` 里的 `package_order_hint` 决定：

- 没有这个字段的包（绝大多数 2020 时代的老地景）会被模拟器**加载到最后**
- 加载到最后 = 覆盖掉 `CUSTOM_NAVDATA` 导航数据包里的机场程序

所以修复方式就是给这些地景补上正确的 hint，让它们按「地景先、导航数据后」的顺序加载。

## 它改什么

**只改 `manifest.json` 里的文本字段**，不动 BGL、模型、贴图：

```json
"package_order_hint": "CUSTOM_AIRPORT",           // 新增
"minimum_game_version": "1.9.24",                 // 2020 老包才改
"minimum_compatibility_version": "9.21.0.251",    // 2020 老包才加
"builder": "Microsoft Flight Simulator 2024"      // 2020 老包才加
```

然后删掉 `Content.xml` 里这些包的旧缓存行，强制模拟器重新判定它们。

**每次运行都会自动备份**，并在备份目录里生成 `restore.ps1` 和可双击的 `一键还原.cmd`。

## 使用

> 运行前请**完全退出 MSFS 2024**。

### 1. 先预览（不改任何文件）

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File .\Fix-Msfs2024SceneryOrder.ps1 -DryRun
```

会列出 Community 里所有地景包，以及它们的状态：

```
#    机  包名                                                类型      判定    hint                     状态
1    Y   wfscenerystudio-airport-zspd-shanghai-pudong        SCENERY   fs20    (空)                     需要修复
2    Y   kui-zudc                                             SCENERY   fs24    CUSTOM_AIRPORT           正常
...
```

- `机` = 是否包含机场（含 `Y` 的才会影响机场程序）
- `判定` = 模拟器当前把它当作 `fs24` 原生包还是 `fs20` 遗留包
- `状态` 含义：
  - `需要修复`：缺 hint，或是 fs20 遗留包
  - `已改/待确认`：manifest 已按 2024 风格改好（有 hint、有 builder），但 `Content.xml` 里还没重新登记（模拟器还没完整扫描过），**不需要再改**
  - `正常`：已是 fs24 + hint

### 2. 交互式修复

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File .\Fix-Msfs2024SceneryOrder.ps1
```

按提示输入编号，支持 `1,3,5-8` 这种写法；**直接回车 = 处理全部"需要修复"的机场地景**；输入 `a` = 全部待修复项（含非机场包）；`q` 退出。

### 3. 只改指定的包

```powershell
# 支持通配符
-File .\Fix-Msfs2024SceneryOrder.ps1 -Packages "wfscenerystudio-*","samscene3d-*"

# 全部待修复项，不再询问
-File .\Fix-Msfs2024SceneryOrder.ps1 -All
```

### 4. 还原

```powershell
-File .\Fix-Msfs2024SceneryOrder.ps1 -Restore -BackupDir "D:\msfs2024\_scenery-order-backup-20261205-000000"
```

或者直接运行备份目录里的 `restore.ps1`，**更简单的方法是双击备份目录里的 `一键还原.cmd`**。

备份目录结构（每次运行都会新建一个 `_scenery-order-backup-<时间戳>`）：

```
D:\msfs2024\_scenery-order-backup-20261205-001250\
├─ 包名\manifest.json      ← 每个被改包的原文件
├─ Content.xml             ← 改动前的 Content.xml
├─ changed-packages.csv    ← 改了哪些包
├─ community-root.txt      ← 当时使用的 Community 路径
├─ content-xml-path.txt    ← 当时使用的 Content.xml 路径
├─ restore.ps1             ← 还原脚本
└─ 一键还原.cmd             ← 双击即可还原
```

## 路径不一样怎么办（给朋友用）

工具会**自动探测**，绝大多数情况不需要手填：

| 安装方式 | 工具怎么找 |
|---|---|
| Steam / 独立版 | 读 `%APPDATA%\Microsoft Flight Simulator 2024\UserCfg.opt` 里的 `InstalledPackagesPath`，再取 `Community` 或 `Community2024` |
| MS Store / Xbox 版 | 读 `%LOCALAPPDATA%\Packages\Microsoft.Limitless_8wekyb3d8bbwe\LocalCache\UserCfg.opt` |
| 装在别的盘 / 自定义目录 | 同样通过上面的 `UserCfg.opt` 读取，所以盘符不同也能找到 |
| `Content.xml` | 自动在 `%APPDATA%\Microsoft Flight Simulator 2024`、Store 的 `LocalCache`、2020 目录里查找 |

如果自动找不到，工具会**直接提示粘贴路径**，粘贴 `Community` 的完整路径即可（`...\Community` 或它的上一级目录都行）。

也可以命令行指定：

```powershell
# 直接指定 Community
-File .\Fix-Msfs2024SceneryOrder.ps1 -CommunityRoot "E:\MSFS2024\Community"

# 给上一级目录也行（工具会自动找下面的 Community / Community2024）
-File .\Fix-Msfs2024SceneryOrder.ps1 -CommunityRoot "E:\MSFS2024"

# 指定 Content.xml（一般不必要）
-File .\Fix-Msfs2024SceneryOrder.ps1 -ContentXmlPath "C:\Users\xxx\AppData\Roaming\Microsoft Flight Simulator 2024\1234567\Content.xml"
```

**先跑一次 `-DryRun`**：第一行会打印实际用到的 `Community` 和 `Content.xml` 路径，让朋友确认没找错地方，再正式执行。

## 常用参数

| 参数 | 说明 |
|---|---|
| `-DryRun` | 只预览，不写文件 |
| `-All` | 不询问，处理全部待修复项 |
| `-Packages "a-*","b-*"` | 只处理匹配的包 |
| `-CommunityRoot "D:\msfs2024\Community"` | 手动指定社区目录（默认自动从 UserCfg.opt 读取） |
| `-Hint` | 自定义 hint 值，默认 `CUSTOM_AIRPORT` |
| `-FixNavdataPatchHint` | 把旧的导航补丁包（`CUSTOM_NAVDATA_PATCH`）一键转成 2024 原生：hint → `CUSTOM_AIRPORT_PATCH`、`content_type` → `SCENERY`、补 `builder` 等字段（让补丁排在地景之后且被识别为 fs24） |
| `-Restore -BackupDir "<目录>"` | 还原 |
| `-Yes` | 跳过二次确认 |

## 如果还想要「地景 + 导航程序」同时保留

仅补 hint 只能让**导航数据**盖过地景的机场记录；如果希望保留地景自己的跑道/停机位，同时又有最新程序，需要一个 `CUSTOM_AIRPORT_PATCH` 补丁包（把地景设施和导航数据程序合并，最后加载）。

如果使用的是 DFDv2 转换工具包，可以先用 `更新中国机场覆盖.cmd` 生成覆盖包，再执行：

```powershell
-File .\Fix-Msfs2024SceneryOrder.ps1 -All -FixNavdataPatchHint
```

## 注意

- 修改的是第三方插件的 `manifest.json`，属于社区认可的兼容性修复，但严格来说未经原开发者授权；请只在自己的机器上使用。
- 每次运行的建议顺序：完全退出模拟器 → 运行工具 → 启动模拟器验证。
- 备份目录不会被自动删除，可以重复还原。
- 如果某个包修改后表现异常，用 `-Restore` 全量还原，或只把该包的 `manifest.json` 从备份目录复制回去。
