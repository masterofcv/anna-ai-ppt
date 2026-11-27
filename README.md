# Anna AI PPT

当前版本支持主题／资料输入、逐页大纲审核、独立正文扩写、自动配图、横竖版编辑预览、APS 活动草稿和原生文字／独立图片的 PPTX 导出。这里只维护一个活动稿，不包含多作品库或自由画布。最新证据与未完成验收见 [DEVELOPMENT_STATUS.md](DEVELOPMENT_STATUS.md)。

## 自动配图流程

1. 输入主题或粘贴资料，选择总页数和横竖版。配图可自动规划、指定数量或纯文字；文字与手动控件冲突需确认。
2. 点击“生成大纲”，审核每页标题、正文要点与独立配图描述。描述应具体且各不相同，不会作为正常正文显示。
3. 点击“生成 N 页 PPT”。先逐页扩写正文／讲解备注，再通过 Anna 官方 generateAwait 生成图片。默认 Nano Banana 2 当前偏好模型，n=1、0.5K、3:2、PNG、无联网搜索、minimal 思考；调用前读实时目录核价，若偏好模型不支持这些参数则停止并提示。
4. 失败时保留已完成文字和图片，重试优先查询已有任务。重新付费生成必须明确点击“重新生成此图（付费）”。未满足图片要求时不显示整稿完成，完整 PPTX 下载禁用。
5. 编辑器中修改文字、顺序或整套方向；下载 PPTX 与预览共用图片字节，标题正文为原生文字，图片为独立对象。

图片不直接塞入 APS：只保存任务／归档引用、哈希及尺寸。upload.inline 的 purpose 使用官方 user_artifact，恢复用 upload.confirm。签名 URL 不进入草稿或日志。真实图片在当前浏览器直接读取失败时，使用官方 web.image_fetch；本地 --web local 实测免费，生产 web 后端及 CSP 仍待验收。

## 当前测试结果与预算

- 28 项自动测试、TypeScript、三种主构建与 Anna 普通／严格校验通过。
- 六图 Mock：正式 SDK + RPC 后端测试替身；覆盖一图失败保留其余、免费查询恢复、纯文字零请求、横竖版下载及精确图片哈希。报告 artifacts/main-images-mock/verification.json。
- Harness 原生图片 Mock：同步、generateAwait、显式异步、超时和资源异常。报告 artifacts/image-probe/verification.json。
- 单图和双图 Real：共三张不同图片，已验证真实图片字节、主应用预览、归档、整个 Harness 刷新后 APS 恢复、两个方向实际 PPTX 下载。双图使用预设审核文案，未调用真实 LLM；不能称为新版主题入口的完整 Real 验收。
- 用户已取消本地费用上限；原200 CU预算／44 CU剩余仅作历史审计记录，不再拦截文字或图片调用。Anna仍正常计费并校验账号额度。历史开发消耗156 CU见AI_USAGE_LEDGER.json；旧余额不是实时数据。不要盲目重跑已有付费验证脚本。
- 尚未上传 App，生产 iframe 的 CSP／资源／下载待验收。PowerPoint/WPS 实际打开编辑未完成，ZIP/XML 结构检查不替代真人验收。

## 打开当前服务

- http://localhost:5184/ ：Real + 真实 staging APS。点击“继续当前作品”查看已保存双图。该地址是本地 Harness，不是已发布 App。当前构建已取消本地预算限制，可生成新大纲和PPT；真实调用仍消耗Anna额度。更新后请Ctrl+F5强制刷新。
- http://localhost:5181/ ：文本固定 fixture 的 Mock。完整图片 Mock 请用下方 test:images，它会自动创建独立临时 Harness 与模拟资源。
- http://localhost:5180/ ：Off，不调用 LLM，仅整理与排版大纲。legacy 存储不能保证整个 Harness 刷新恢复。
- 历史5182为Real + legacy，不用于持久化恢复验收。

真实样本位于 artifacts/real-dual-images/landscape.pptx、portrait.pptx。请用 PowerPoint 或 WPS 检查：无修复提示，中文完整，比例正确，文字能选中修改、图片可独立移动，保存重开正常。桌面工具当前 native pipe 未连接，未代操作办公软件。

## 本地检查

要求 Node24+、Python3；CLI0.1.68、SDK0.29.0、app-schema0.36.0、runtime0.2.0a39。项目依赖已安装，无需为测试重建脚手架。

```powershell
Set-Location D:\my-project\anna\ai-ppt
npm.cmd test
npm.cmd run build
npm.cmd run validate:anna
npm.cmd run build:image-probe
npm.cmd run test:image-probe
npm.cmd run test:composer
$env:VITE_ANNA_MODE='mock'
npm.cmd run build -- --outDir .mock-bundle
Remove-Item Env:VITE_ANNA_MODE
npm.cmd run test:images
```

test:image-probe 和 test:images 使用独立临时 Mock Harness，完成后仅关闭自建进程，不消耗真实 AI。probe manifest 校验：

```powershell
.\node_modules\.bin\anna-app.cmd validate --manifest artifacts/image-probe/manifest.json --bundle .image-probe-bundle
.\node_modules\.bin\anna-app.cmd validate --strict --manifest artifacts/image-probe/manifest.json --bundle .image-probe-bundle
```

启动 Off：npm.cmd run harness:off。启动文本 Mock：node scripts/harness.mjs mock 5181。不得无参数运行可能默认 Real 的 anna-app dev。Real已不再读取VITE_AI_PHASE_REMAINING_CU或VITE_AI_IMAGE_BUDGET_CU；App上传／发布另行批准。当前 manifest 仍有本地工具占位 ID，不可作为生产可发布依赖。

真实图片测试脚本带已执行记录保护；恢复脚本仅查询已付费任务。不要删除账本、改幂等键或因为超时重复提交。日志不记录凭据或完整签名 URL。禁止修改 CLI／官方文档，禁止 audit fix --force。
