# 上传前修复与预检（2026-11-27，最新）

仅修改 tests/anna-contract.test.ts、app.json 及此执行记录，不改变产品功能。工具权限测试使用独立 Manifest 声明 tool-contract-fixture，验证允许调用与未声明拒绝；正式 Manifest 保持空工具依赖，并额外验证 tool-dev-ai-ppt、测试工具及任意未声明工具均被拒绝，没有跳过测试。

app.json 补充 slug=ai-ppt、展示名 Anna AI PPT，已有简介与 productivity 分类保留。依据 docs/apps/app-listing.md：必填 name/slug/category；tagline≤160、description≤20000，当前符合；图片与网站为可选，未编造地址。实际CLI0.1.68的loadAppManifest支持Listing分离，version缺省0.1.0，无需增加未知字段。只读远程status及dry-run确认staging.anna.partners上App ID317、slug ai-ppt、handle wwq、draft、版本数0、未发布；未创建新App。.anna/app.json为CLI自动生成的身份缓存，其first_published_at不代表实际发布。

检查：28/28自动测试通过，tsc --noEmit通过，VITE_ANNA_MODE=real正式bundle构建通过，Anna普通及严格校验通过。bundle仅index.html、CSS和3个JS，无source map、fixtures或probe页面。对JWT/私钥/签名URL、Windows用户与项目路径/file URL/localhost依赖、已知固定Mock数据和测试页面进行扫描，未发现命中。Real模式UI提示字符串不等于Mock数据。

原生apps push --dry-run --no-bundled-executas --bundle-dir bundle --account https://staging.anna.partners成功解析app_id=317及bundle，content_hash前缀bcfc48b10d49，但退出触发Windows UV_HANDLE_CLOSING断言，exit1；TTY与Node24.13.0隔离缓存复核仍存在。未修改CLI或系统Node。一次性Node进程仅将process.exit(code)替换为保留process.exitCode并自然退出，加载同一固定CLI并传递同一dry-run参数，返回同样预检结果且exit0。此为退出兼容性绕行，不能表述为原生命令退出问题已修复，也不代表服务端上传后验收通过。

未正式上传、审核、发布或调用真实AI。标准正式上传命令为：.\node_modules\.bin\anna-app.cmd apps push --no-bundled-executas --bundle-dir bundle --account https://staging.anna.partners。执行前应注意本工具会话的退出兼容问题；不得因为退出断言就盲目重复实际上传。

---

# 本地费用上限取消（最新，2026-11-27）

用户报告生成大纲被费用上限拦截，并明确要求取消费用限制。已取消原200 CU开发阶段预算及44 CU剩余额度对App的限制。

原因：storage.ts将目录内所有文本模型的最高单价乘以保守输入／输出token估算值，再与44 CU比较，导致实际请求尚未发到Anna即被拦截，不能代表用户所选模型的实际费用。

修改：移除文字最高价估算拦截、共享开发预算及图片会话预算；删除App对VITE_AI_PHASE_REMAINING_CU、VITE_AI_IMAGE_BUDGET_CU的读取。文字由平台校验实际额度；图片保留实时模型目录、价格提示和账号余额校验，已有任务查询、幂等与费用异常时防重复提交的保护继续保留。

验证：28项测试通过，Off／Real重新构建、Anna普通与严格校验通过。http://localhost:5184/已提供新版Real bundle，无需重启Harness。浏览器在Real构建中拦截SDK服务端响应，确认点击生成大纲实际发出1次SDK文本请求并显示2页大纲，不再查询所有模型最高价；未调用真实AI、未写真实APS、未更改用户草稿。报告artifacts/budget-removal/verification.json。该检查为模拟响应，不能称为新增Real模型验收。

AI_USAGE_LEDGER.json保留先前156 CU消耗及原预算审计值；budgetPolicy标明本地上限已取消，旧的“剩余44 CU／停止生成”仅为历史。

---

# 自动配图开发最新验收记录（2026-11-27）

以下为当前结论；后面的旧阶段记录保留历史证据，其“未授权／未实现／等待测试”不代表最新状态。

## 已实现

- 首页解析明确数量、至少数量、中文数字和纯文字要求；手动覆盖与文字冲突时要求确认。未指定数量优先沿用模型逐页配图规划，无规划时按页内容生成候选描述；所有描述可在大纲中审核修改。
- 图片描述独立于正文。生成正文时禁止插图提示，按页保存正文、备注及图片状态。使用正式 Anna SDK image.generateAwait，n=1、0.5K、3:2、PNG、无联网搜索、minimal 思考。
- 已有 jobId 优先 getJob，不重新提交；稳定幂等键包括文稿／图片 ID、版本、描述、模型与参数。已完成图片复用；明确点击“重新生成此图（付费）”才重置旧任务引用。无法确认费用的异常会暂停后续付费任务。
- 实际解码的 PNG/JPEG/WebP 字节在内存缓存，APS 与 JSON 仅存任务、归档 key、SHA-256、尺寸等元数据，不保存签名 URL 或大段 base64。upload.inline(user_artifact) 归档，恢复使用 upload.confirm。
- 横版文字左／图片右，竖版文字上／图片下，等比放置，单页最多六图；图文页正文最多三条，详细内容放备注。共享 scene 驱动预览与导出。
- 以成功插入的不同 SHA-256 计数。失败或重复图片不计成功、不伪装正文、不提示整稿完成；保留已完成内容，完整 PPTX 导出保持禁用。
- 当前仍为一份活动草稿，并非多作品库；V1 不承诺跨设备任务恢复或通用资产管理。

## 本地与 Mock 证据

- 28 项 Node 测试通过；TypeScript、Off/Mock/Real 构建、CLI 0.1.68 普通与严格校验通过（app-schema 0.36.0）。probe 构建及两项平台校验通过。
- artifacts/main-images-mock/verification.json：六个正式 SDK 图片任务调用，对应不同模拟 PNG；故意让第六张资源返回404，保留五图及全部正文，阻止完整导出。恢复该资源后只查询原任务，无新增图片／文本调用；两种方向的下载文件均检查六张精确图片字节与原生文本。重载 iframe 恢复图片；纯文字零配图请求。upload purpose 白名单也有断言。
- 该六图测试在 RPC 后端使用应用层测试替身，未更换 SDK 或正式图片模块；不能当作 Real 通过。
- artifacts/image-probe/verification.json：Harness 原生 --mock-llm 实测同步、generateAwait 和显式异步查询；CORS、connect-src、损坏字节、MIME、任务失败／超时等异常均有明确失败反馈。
- artifacts/browser/composer-verification.json：页数冲突、只改第3页、六页竖版、导出、播放、备份恢复与320px视口回归通过。artifacts/mock/full-generation-verification.json：纯文字大纲+六页扩写共7次 Mock LLM 调用。

## Real 证据与资源差异

- 单图：artifacts/real-image/verification.json。Nano Banana 2 环保图片，624×416、549398字节；已查看主题相关性，单张分别复用到横竖版，不重复生成。
- 双图：artifacts/real-dual-images/verification.json。主应用预设审核文案，不调用真实 LLM；两个不同环保描述分别产生两张图片。横竖版实际下载文件各含两张独立图片、原生文字，图片哈希与预览一致。
- 真实图片浏览器直接 fetch 失败；同一签名资源服务端 GET 成功。通过正式 web.image_fetch 的 Harness local 后端取得可读字节，实际 quota_consumed=0。此差异未通过自建 CLI 补丁或第三方 API 绕过。
- 首次归档使用不在白名单的 purpose，返回 UPLOAD_PURPOSE_REJECTED；已改为官方 user_artifact，复用原付费 job 完成归档，未重复生成。
- CLI --storage aps 连接当前 staging 账号，完整刷新整个 Harness 后，两张归档图片及文字从 APS 恢复，upload.confirm 实测成功；恢复中新增付费调用0。最终构建再次从两次 upload.confirm 恢复两图，未调用 getJob 或付费生成，见 final-build-smoke.json。此为本地 Harness + 真实 staging 服务，不能称为已上传 App 的生产 iframe 验收。
- manifest 添加实际资源的精确 R2 origin；生产 CSP、CORS、web.image_fetch 生产计费与最终文件下载尚待上传 App 后实测。官方文档给生产 web 抓图最低1 CU，未在生产 web 后端调用，不把本地免费结果外推。

## 本阶段累计费用

AI_USAGE_LEDGER.json 是逐调用账本。仅新增三次真实图片提交：单图52 CU、双图各52 CU，任务 billedCostCU 共156 CU；新增真实 LLM 为0。预算剩余44 CU，低于当前最低图片52 CU，停止新增付费图片调用。最后只读 catalog 于2026-11-27T10:11:17.386Z返回账户余额768.24 CU。账户余额下降与任务账单有小数差异，按任务账单保守计费。真实脚本禁止已有记录时重新提交。

当前 .real-bundle 按剩余44 CU构建，有价格／额度预检；这是开发会话保护，不宣称跨浏览器全局预算平台。后续 agent 仍须以磁盘账本核对累计预算，不能因刷新页面重置本阶段消耗。

## 未完成的最终验收及限制

1. 本阶段没有新增真实 LLM 大纲或扩写测试；新版图文规划已 Mock 验证，完整“真实主题→LLM大纲→正文→配图”入口仍待预算允许时实测。
2. 尚未进行六图 Real 测试：当前单图价格下六图至少312 CU，超过本阶段总预算。不能将六图 Mock 或双图 Real 当作六图真实验收。
3. 没有上传、发布 App 或推送 GitHub。实际上线 iframe 的 CSP、图片恢复及下载需另行批准上传 App；required_executas 的本地 tool-dev-ai-ppt 不是可发布远程依赖，届时先核对并去除未使用的占位依赖或采用获批有效依赖，禁止直接发布当前本地占位配置。
4. PowerPoint/WPS 打开、修改文字、单独移动图片、保存重开未完成。Computer Use list_apps 实际返回 native pipe unavailable (os error 2)，无法代操作；XML/ZIP 检查仅证明结构，不替代办公软件操作验收。
5. 图片语义相关性由逐页描述审核与实际查看三张样本验证；SHA 去重保证字节不同，不能保证两个不同文件在视觉语义上绝不相似。用户应审核内容。当前不含视觉大模型付费复审。

## 可复现命令与交付样本

本地无付费检查：npm.cmd test；npm.cmd run build；npm.cmd run validate:anna；npm.cmd run build:image-probe；npm.cmd run test:image-probe；npm.cmd run test:images；npm.cmd run test:composer。verify-mock.mjs 要求5181 Mock已运行。

双图真实样本：artifacts/real-dual-images/landscape.pptx、portrait.pptx、recovered-draft.json。测试服务 http://localhost:5184/ 为 Real + APS，继续当前作品可查看已生成图片；不要将此地址当作已发布 staging App。独立图片探针5183已关闭，防止误触付费按钮。端口5182为历史 Real + legacy，5181为文本固定fixture的Mock（多图请执行test:images），5180为Off。

---

# 第一阶段执行记录

## 本阶段自动配图开发与 200 CU 预算

用户批准自主真实 LLM/图片测试，累计新增预算200 CU。每次付费调用前核查价格、可用模型及余额，账本为 AI_USAGE_LEDGER.json，未知费用保留预占且不继续盲目调用。上传发布 App、无关远程资源、GitHub推送及重大架构改变仍需单独批准。

真实单图阶段已通过。2026-11-27生成环保图片1张，Nano Banana 2、0.5K、n=1、PNG、3:2、enable_web_search=false、thinking_level=minimal。提交前余额923.41 CU，单价52 CU，任务返回billedCostCU=52。余额变化51.72 CU与任务结算字段略有差异，预算按任务字段52 CU保守计入，剩余148 CU。原图624×416、549398字节，任务ijob_c9fe3c0ab5de493aa9252a80cf55ee84。图像与环保主题相关，已实际查看。

发现Real/Mock资源访问差异：真实R2签名资源在浏览器直接fetch失败，服务端GET成功。没有重复生成；通过官方web.image_fetch在当前Harness的local免费后端下载同一张图，hostFetchCU=0，解决本地字节读取。两种方向的实际PPTX均校验一个独立图片、原生文字、比例及图片SHA-256一致。证据artifacts/real-image/verification.json、recovery.json、landscape.pptx、portrait.pptx。实际staging页面的CSP/资源持久化仍须单独实测，不能把本地host fetch成功外推为生产成功。

下一阶段在主应用接入图像需求、规划、Anna generateAwait、简要进度与缓存、资源引用及图文布局，优先Mock。尚未进行双图真实测试，尚未新增真实文本调用。

## 自动配图第 0 阶段最小技术验证

最新授权限定本地最小验证，真实图片生成、真实多图、上传与发布等待单独批准。已增加隔离的 image-probe.html、src/probes/image-probe.tsx、vite.image-probe.config.ts、图片字节读取 helper 和验证脚本。现有场景／PPTX 模块仅增加可选图片宽高用于等比适配，保留旧调用方式。没有引入图片业务数据结构、完整调度器或通用资产库。

版本组合为 CLI 0.1.68、SDK 0.29.0、app-schema 0.36.0、runtime 0.2.0a39。官方 SDK 经 Harness 原生 Mock 完成 image.generate、generateAwait（实际 generateAsync + getJob 轮询）、显式 generateAsync/getJob。没有使用应用层替身替换 SDK。Mock fixtures 按 ns/method 返回固定响应，未验证真实 SSE 事件或生产幂等账单语义。

本地已验证带 CORS 许可的跨域图片 fetch、MIME 检查、解码、SHA-256、图片字节进入共享 scene、横版16:9／竖版9:16预览及实际浏览器下载。实际 PPTX 检查包含 ZIP、精确页比例、一个独立图片对象、图片宽高比、图片 SHA-256 与预览资源一致、原生可编辑文本。另有非匹配宽高比的等比布局测试。已查看横竖版预览截图。PowerPoint/WPS 人工打开编辑仍待验收。

异常覆盖 CORS 禁止、模拟 connect-src 限制、错误 MIME、损坏图片、图片任务失败、等待超时和缺少图片 fixture，均显示失败并禁用验证文件导出。切换方向、重复下载及会话内缓存复用不增加图片生成请求。Harness 实际响应无生产 CSP，人工添加的限制仅验证机制。保存跨刷新、真实 R2 访问、staging CSP 和最终文件导出仍需后续实测。

已执行 20 项 Node 测试、主 bundle 构建与普通／严格校验、probe 构建与普通／严格校验。Mock 报告在 artifacts/image-probe/verification.json，图片测试均为 Mock，真实图片调用为 0。测试启动器固定 --mock-llm、临时本地端口，退出仅停止自建进程。

唯一远程检查为通过现有 Real Harness 只读调用 llm.catalog({serviceType:'image_gen'})，记录在 artifacts/image-probe/live-catalog.json。2026-11-27T09:18:50Z 返回用户偏好 fal-ai/nano-banana-2、jobs=true，0.5K=52 CU、1K=69 CU、2K=103 CU、4K=138 CU。额外联网搜索13 CU、高思考2 CU。与2026-10-21本地目录快照的12／16 CU不同，不能沿用旧价。该查询没有发起图片生成。

V1 建议优先 generateAwait，复用 SDK 的提交、事件、轮询、终态错误、等待超时和取消能力，只维护每页图片的简要状态及幂等键。异常携带 jobId 时用 getJob 查询，复用已取得的资产，避免超时后盲目重新提交。显式 generateAsync/getJob 已验证可作备选，但现阶段无需自建轮询与通用恢复调度。

拟申请下一步仅1张环保相关图片，n=1、3:2、PNG、0.5K、thinking_level=minimal、enable_web_search=false。按实时目录预计52 CU，提交前重新读取目录核价。调用1次 generateAwait（底层1次生成提交，若干免费查询）；同一张资源复用到两个方向及下载，不再生成。验证主题相关性、实际尺寸、真实资源字节与CORS、独立图片与可编辑文字。真实staging保存与恢复需要在后续获批阶段验证，不在本轮执行。

## 主题流程开发更新

两阶段生成修复已经完成。原按钮只切换 stage 并打开编辑器，现根据审核大纲快照逐页调用模型，生成正文与 notes，保留标题、顺序、页数、方向、风格。生成期间锁定大纲编辑、防止重复提交，逐页保存 completed／failed，部分失败保留成功页，恢复后可继续未完成页。失败页不覆盖原文，溢出内容不视为成功。新增备注编辑与 PPTX 演讲者备注导出。Off 明确显示“仅排版大纲”。

19 项测试通过，包括局部失败、重载后续作、仅重试失败页、溢出／非法响应保留原稿，以及生成后排序。Mock 浏览器为 7 次调用（1 次大纲 + 6 页扩写），检查正文变化、备注与下载文件中 6 页 notes XML。CLI 0.1.68 的 sampling Mock 分支优先取首条 fixture，现用单一固定响应同时携带 outline/body/notes，避免假定不同匹配项能在该分支正常分派，没有修改 CLI。

Real 最新浏览器验证成功，3 次调用（1 次大纲 + 2 页扩写），两页下载成功，实际 PPTX 的两页备注长度约 318／286 字，ZIP 正常。证据在 artifacts/real/verification.json 和 real-two-page.pptx。构建与 Off/Mock/Real 普通／严格校验均通过。办公软件操作仍待人工验收。以下为此前历史记录。

用户现已明确授权远程操作和真实测试，根 AGENTS.md 的对应审批限制已删除。Real Harness 在 http://localhost:5182/ 启动成功，CLI 报告 real → app_slug=ai-ppt，storage=legacy。实际发起 1 次大纲调用后平台返回 APP_PROVIDER_ERROR，原因是所选 xiaomi/mimo-v2.5 在 OpenRouter 已无提供方，404。未获得生成页面，未通过真实下载验证。未自动重试，需调整平台账号模型后继续。报告为 artifacts/real/verification.json。以下“等待授权”为此前准备记录。

Real 准备检查已确认 CLI 当前账号为 https://staging.anna.partners，开发权限 aps:dev，凭据有效期约 90 天。未记录凭据内容。已补充 Real 大纲请求，发送实际主题、页数与方向，检查响应完整性和精确页数，失败保留原稿，不自动重试。隔离 .real-bundle 的构建、普通／严格校验和 17 项测试通过。尚未启动 Real、注册远程开发 App 或调用真实模型，等待远程操作明确授权，真实链路仍未实测。

用户认可两页版后授权继续完整 App。已接通本地主题／资料输入、1～30 页与横竖版、页数及方向冲突确认、逐页大纲增删改序、三种配色、编辑、撤销、单页封面／要点版式、播放、PPTX 与 JSON 备份。大纲和成稿的 stage 随当前稿保存，原两页存储可读取。

已执行 17 项测试、构建和 Anna 普通／严格校验。新的浏览器用例检查 6 页竖版、仅修改第 3 页、下载 PPTX 的页数／比例／中文文本与 ZIP、App iframe 重载恢复。测试报告为 artifacts/browser/composer-verification.json。

当前采用本地分段整理，主题输入提供待填结构。真实 LLM 生成、单页 AI 改写、部分 AI 失败恢复、持久化多作品库、案例和自定义风格尚待实现。真实 AI、额度消耗及远程开发 App 尚在等待独立授权。办公软件可编辑操作验收仍待完成。以下记录为两页阶段的历史结果。

日期：2026-11-27。仅授权本地开发与测试；真实 AI、额度消耗、远程创建、上传和发布未执行。

## 当前结果

固定两页的工作区已构建到 bundle/，新增明确的首页与“开始两页 PPT 测试”按钮，支持方向预选和继续编辑。实现横竖版独立布局、文字编辑、排序、播放、原生文本和独立图片的 PPTX 导出，以及带冲突保护的 Anna 存储适配。主题输入、大纲、风格库、AI 改写与作品列表仍未扩展，首页明确说明。

| 检查 | 实际结果 |
|---|---|
| Node / TypeScript | Node 24.11.1，TypeScript 5.9.3 类型检查通过 |
| 自动测试 | 15 项通过：12 项模型／存储测试，3 项真实安装 CLI/test helper 的权限与调用合同测试 |
| 构建 | Vite 7.3.7 构建通过；PPTX 库按需加载，入口 JS 约 216 KB、导出 chunk 约 374 KB |
| Anna 校验 | 项目内 CLI 0.1.68 的 validate 和 validate --strict 均通过；实际 app-schema dispatcher_version 为 0.36.0 |
| PPTX | 实际生成横版、竖版、仅修改第二页三个文件；分别为两页、正确尺寸、原生中文文本及一个独立图片，XML / 关系 / ZIP CRC 检查通过 |
| 旧开发服务器保护 | 更新前已实测拒绝启动不匹配的旧 Vite；当前安装版本已与配置匹配 |
| 补丁依赖 | Vite 7.3.7、image-size 2.0.3 已确认安装，15 项测试、类型／构建、Anna 校验与三个 PPTX 结构检查重新通过 |
| Harness | CLI 0.1.68 + runtime 0.2.0a39，Off + legacy；实际浏览器会话创建、SDK 握手、标题及存储调用成功 |
| 浏览器 | Playwright 1.65.1、Chromium headless shell build 1255；入口、单页修改保留其他页、排序、横竖版 iframe 下载、App iframe 重载恢复、390/320px 无横向溢出通过 |
| 下载文件 | 实际浏览器下载的两份 PPTX 均为两页、正确方向、12 个原生文本对象、1 个独立图片，XML/关系/ZIP 检查通过 |

本轮回归使用 Vite 7.3.7 / image-size 2.0.3。新增 Playwright 的真实 npm 安装报告 found 0 vulnerabilities；这仅表示该次安装的审计结果。

## 已修复的问题

- Windows 下 Python 从 Node 接收 UTF-8 JSON 时按系统编码解读，导致验证脚本误报中文缺失。调用 Python 时已显式启用 UTF-8，三个真实 PPTX 均重新通过。
- 导出库原先合并进入入口 chunk；现已按需加载，消除原构建的大 chunk 提示。
- 安装前的布局序号宽度误判已修复，文本溢出仍只作为保守检查，不能替代视觉验收。

## Harness 启动与历史阻碍

已确认 CLI 0.1.68 在 --no-llm 分支不执行真实账号解析和远程 dev App 注册。本次仅尝试 Off + legacy。

早期启动被用户级 uv tools 目录访问拒绝；使用项目目录后，首次 runtime 下载又被 PyPI TCP 权限拒绝（os error 10013），触发 CLI 八秒 ready 超时。用户已在正常终端预热同一项目缓存，本轮工具内 prepare 成功，CLI bridge ready 并实际启动了 HTTP Harness。

此前仅检查 HTTP 200，遗漏了会话创建失败：旧受限进程访问开发目录时返回 WinError 5，/api/session/create 为 500。停止项目自己的旧进程，在当前权限下重启后返回 200，实际 iframe 与 SDK 正常。未修改用户目录 ACL、CLI 或读取密钥。scripts/harness.mjs 只设置子进程环境。服务地址 http://localhost:5180/；仅 HTTP 200 不再作为界面可用的依据。

## 图形与持久化验收

个人浏览器／桌面工具仍未连接。改用项目内隔离的无头 Chromium 执行代码测试，不控制个人浏览器或原生桌面；仅截取 App 自身，未记录父调试页、session payload、trace、token 或签名 URL。已人工查看首页、竖版编辑器与小屏截图；没有操作 PowerPoint/WPS。

实际 legacy 存储读写成功。仅重载 App iframe 可以恢复内容、顺序与方向；刷新整个 Harness 页面会重建会话，实测不恢复，不能承诺持久化作品。真实 APS、关闭重开、重启恢复及生产 CSP/下载未验证。CLI/test helper 不代表生产 SDK。

报告：artifacts/browser/verification.json，result=pass、fullDashboardRefreshRestoresDraft=false、officeOpenAndEdit=not_verified。浏览器测试自建临时端口的 Off Harness，结束后只停止自己的进程，不影响用户 5180 服务。未发生 AI 或上传调用。

样例位于 artifacts/；verification.json 明确保留 office_open_and_edit: not_verified。

## 依赖安全与继续条件

首次安装报告 3 个 high；涉及 Vite 和 image-size。定向补丁现已安装并回归通过，最新 Playwright 安装审计为 0；本轮工具权限已允许正常本地启动和依赖下载。历史依赖处理见 [DEPENDENCY_REVIEW.md](DEPENDENCY_REVIEW.md)。

下一步需用户在 PowerPoint 或 WPS 打开横竖版下载文件，检查无修复提示、文字可选择修改、图片可独立移动、保存重开和排版。办公软件验收通过前不扩展后续产品功能；真实 APS 与 staging 验证需独立远程授权。

没有修改 Anna CLI 或官方文档源文件；没有真实 AI、登录、上传、远程创建、审核或发布。
