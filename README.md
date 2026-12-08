# Open Left (Patch Manager)

让 VS Code 的“在侧边打开”把新编辑器组开在**左侧**。

> 这是一个非官方补丁管理器。它通过修改 VS Code 安装目录里的
> `out/vs/workbench/workbench.desktop.main.js` 和 `product.json` 实现效果，
> 不是 VS Code 官方支持的扩展 API。

## 命令

| 命令 | 作用 |
| --- | --- |
| `Open Left: 应用补丁：新编辑组默认开在左侧` | 备份原文件、打补丁、更新校验和、把设置设为 `left` |
| `Open Left: 还原官方文件` | 用备份还原两个程序文件，并恢复原来的方向设置 |
| `Open Left: 查看补丁状态` | 输出当前版本、文件路径、补丁状态、校验和、备份信息 |

## 安装

### 方式一：使用现成的 VSIX（推荐）

在本仓库的 **Releases** 页面下载构建好的 `vscode-open-left-0.1.0.vsix`。

在 VS Code 里安装：

1. 打开扩展视图（`Ctrl+Shift+X`）
2. 点右上角 `...` → **从 VSIX 安装...**
3. 选择 `vscode-open-left-0.1.0.vsix`
4. 重载窗口（`Ctrl+Shift+P` → `Developer: Reload Window`）

或者用命令行（在扩展目录下执行）：

```powershell
code --install-extension .\vscode-open-left-0.1.0.vsix --force
```

`--force`：覆盖已安装的同名扩展、跳过重复安装的确认。

> 安装扩展本身不需要管理员权限；真正打补丁、写 `Program Files` 时才需要。

### 方式二：从源码打包

**有网络时（官方 vsce）：**

```powershell
npm install -g @vscode/vsce
cd <扩展目录>
vsce package --no-dependencies --allow-missing-repository
```

- `--no-dependencies`：跳过 npm 依赖安装（本扩展没有第三方依赖）
- `--allow-missing-repository`：允许 `package.json` 中没有 `repository` 字段

**没有网络时（离线手动打包）：**

```powershell
cd <扩展目录>
powershell -ExecutionPolicy Bypass -File .\build-vsix.ps1
```

脚本会读取 `package.json` 的版本号，生成 `vscode-open-left-<版本>.vsix`。

- `-ExecutionPolicy Bypass`：仅对这一次运行绕过脚本执行策略

### 方式三：直接复制到扩展目录（兜底）

把扩展文件复制到：

```
%USERPROFILE%\.vscode\extensions\local.vscode-open-left-0.1.0
```

然后重启 VS Code。这种方式不会写入扩展缓存，卸载/升级不如 VSIX 干净，仅作兜底。

### 卸载

1. 先执行 `Open Left: 还原官方文件`，把程序文件恢复原状
2. 再在扩展视图里卸载 `Open Left (Patch Manager)`，或执行：
   ```powershell
   code --uninstall-extension local.vscode-open-left
   ```

## 使用

1. 以**管理员身份**运行 VS Code（Windows 安装目录在 `Program Files` 时需要写权限）。
2. `Ctrl+Shift+P` → `Open Left: 应用补丁…`
3. 确认后重载窗口（Reload Window）。
4. 之后用 `Ctrl+Enter`（在侧边打开）时，新组会出现在当前组左边。

设置项：`workbench.editor.openSideBySideDirection` 会被设为 `"left"`。

## 注意

- 只支持桌面版本机安装；远程/便携安装需该路径可写。
- VS Code 升级会覆盖补丁。扩展启动时会检测到并提示重新应用。
- 补丁规则按当前版本匹配；VS Code 内部代码变化后，扩展会**中止且不写文件**，
  并提示版本不匹配。
- 修改前会备份到：
  - `workbench.desktop.main.js.open-left-backup`
  - `product.json.open-left-backup`
  同时在 `globalState` 中记录。
- 该扩展不建议发布到 Marketplace；修改安装目录的行为通常不符合商店政策。
- 如果 VS Code 无法启动，可用备份文件手动还原：
  ```powershell
  Copy-Item "<app>\out\vs\workbench\workbench.desktop.main.js.open-left-backup" "<app>\out\vs\workbench\workbench.desktop.main.js" -Force
  Copy-Item "<app>\product.json.open-left-backup" "<app>\product.json" -Force
  ```
  其中 `<app>` 是 `resources/app` 目录（例如 `C:\Program Files\Microsoft VS Code\resources\app`）。
