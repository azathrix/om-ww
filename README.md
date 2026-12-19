# om-ww

OneManager 鸣潮（Wuthering Waves）单账号 Lua 自动化插件，基于 `om-engine` 通用引擎框架。

## 分发方式

- 插件包 `wuthering-waves-<version>.ompkg`（仅含 Lua 脚本、`manifest.json` 与模板资源，约 2.7 MB）通过本仓库 [GitHub Releases](https://github.com/azathrix/om-ww/releases) 分发。
- 大模型依赖 `echo.onnx`（37.9 MB）拆分为独立 Release 资产（tag: `assets-echo-v1`），在 `manifest.json` 的 `dependencies` 中声明，由 OneManager 按 SHA-256 校验并共享缓存。
- 轻量索引文件 [`registry/index.json`](registry/index.json) 供 OneManager 官方注册表 [`azathrix/OneManager`](https://github.com/azathrix/OneManager) 自动发现，也可直接在 OneManager「设置 → 仓库与代理」中添加 `azathrix/om-ww`。

## 本地打包

```powershell
node scripts/pack.mjs --out-dir=dist --release-base-url=https://github.com/azathrix/om-ww/releases/download/v<version>
```

## 参考来源

部分模板资源、`echo.onnx` 与任务逻辑参考自 [`ok-oldking/ok-wuthering-waves`](https://github.com/ok-oldking/ok-wuthering-waves)（`d555ad0`）。
