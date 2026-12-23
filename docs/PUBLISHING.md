# 发布与更新

## GitHub Release

发布账号及目标仓库为 librajz/gitpulse-extension。版本号以 extension/manifest.json 为准，package.json 同步修改。

提交源码后，推送对应标签，例如 manifest 为 5.0.0 时使用 v5.0.0。Release 工作流校验标签、运行逻辑测试并生成 ZIP 与 SHA-256，再发布正式 Release。不要把源码 ZIP、研究原始事件或浏览器数据混入扩展包。

也可在 GitHub Actions 中打开 Publish extension release，点击 Run workflow，在主分支输入对应标签。工作流先测试和打包，再为该提交创建标签及正式 Release。已存在的标签必须指向本次测试的提交；同版本重试可以恢复上传安装包，草稿须先人工检查。

插件读取公开的 releases/latest 元信息。打开新标签页或设置时，最多每天自动请求一次。手动检查也保留一分钟间隔并遵守错误冷却与 GitHub 限流。仅缓存一条版本记录，发现新版本时设置按钮显示圆点。不会下载或执行远程代码。

尚无 Release 时显示“尚无正式版本”。草稿与预发布版本不会作为正式更新。提交源码与发布 Release 是两个步骤，本地检查不代表正式安装包已经上线。

## 已解压安装

Chrome 无法让已解压扩展自行覆盖安装目录。查看更新后需下载 Release 包、覆盖原目录并在扩展管理页重新加载。保留目录、Chrome 配置和扩展条目可沿用本地数据。不要卸载后重装或改用新目录。

## Chrome 应用商店准备

本版的 ZIP 可以作为应用商店上传包。manifest 使用有效的四段以内数字版本、Manifest V3 和本地打包脚本，不添加自托管 update_url。

后续需维护者注册开发者账号、填写隐私披露、上传隐私政策和截图、提交审核。完成商店分发后，由 Chrome 管理自动更新。首次从已解压版本切换到商店版本可能改变扩展 ID，须另做数据导入导出或迁移验证。本轮未提交商店，也未测试跨 ID 数据迁移。

官方边界见 [Chrome 分发说明](https://developer.chrome.com/docs/extensions/how-to/distribute/host-on-linux)及 [runtime 更新 API](https://developer.chrome.com/docs/extensions/reference/api/runtime)。
