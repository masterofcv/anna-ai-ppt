# 依赖安全检查记录

检查日期：2026-11-27。

## 证据与当前状态

用户首次安装报告为 3 个 high。工具会话的实时 `npm audit --json` 因 registry 连接 EACCES 失败，未得到新的完整审计结论。已从首次安装的本地 npm debug log 中读取缓存的 advisory 报告，其直接涉及 Vite 和 image-size；PptxGenJS 4.0.1 声明依赖 image-size ^1.2.1。

更新前为 Vite 7.2.2、image-size 1.2.1；用户已安装补丁，本轮确认实际版本为 Vite 7.3.7、image-size 2.0.3。没有执行 audit fix --force，也没有修改第三方源码。

## 已准备的定向更新

| 项目 | 锁定目标 | 依据 / 回归要求 |
|---|---|---|
| Vite | 7.3.7，保持主版本 7 | 官方 advisory 将 7.3.7 列为修复版本；安装后重新构建并测试开发服务器 |
| image-size | 通过 pptxgenjs 定向 overrides 固定 2.0.3 | 两个缓存 high advisory 均列 2.0.3 为修复版本；这是从 1.x 跨主版本覆盖，必须回归实际 PPTX 与图片输入，不能仅凭版本号宣称兼容 |

来源：[Vite / launch-editor advisory](https://github.com/advisories/GHSA-587h-7wmj-h5pm)、[image-size JXL / HEIF advisory](https://github.com/advisories/GHSA-5p2g-fcmc-qvqq)、[image-size ICNS advisory](https://github.com/advisories/GHSA-w3rx-r6r6-pgpr)。修复范围针对本次已知报告，不是对未来或其他漏洞的保证。

package.json 与 package-lock.json 已更新。锁文件最初由 npm 使用已缓存的 registry 元数据离线生成，随后用户在正常终端完成安装。本轮 15 项测试、类型检查、Vite 7.3.7 构建、Anna 普通／严格校验及三个实际 PPTX 结构检查均重新通过。最新真实安装日志（2026-11-27T06_58_37_033Z-debug-0.log）的缓存 audit report 为 {}；这证明该次安装没有返回 advisory 条目，不代替未来实时复查。

`dev:ui` 已加入版本匹配检查，更新前实测能拒绝启动过旧 Vite；当前安装版本已匹配。现有 bundle 和样例均已使用补丁依赖重新生成。浏览器和办公软件验收仍未完成。

## 安装后验证

```powershell
npm.cmd install --registry=https://registry.npmjs.org --cache=.\.npm-cache
npm.cmd audit --json --registry=https://registry.npmjs.org --cache=.\.npm-cache
npm.cmd test
npm.cmd run build
npm.cmd run validate:anna
npm.cmd run verify:pptx
```

后续浏览器补验已通过中文文本、独立 PNG、横竖版和实际 iframe 下载，报告见 `artifacts/browser/verification.json`；办公软件验收仍未完成。新增 Playwright 1.65.1 的真实 npm 安装报告 0 vulnerabilities，仅表示该次审计结果。当前固定素材不触发外部图片 URL 或用户图片解析；后续开放图片输入时只接受已批准的格式，并补充畸形内容和大小限制测试。
