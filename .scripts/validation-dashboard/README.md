# 组件验证看板

本工具属于 coding-flow 仓库自身的开发验证基础设施，不是安装到业务项目中的插件运行时组件。宿主负责采集真实数据。

在仓库根目录执行下面的命令。输入是本次验证的数据，输出是可直接打开的单文件 HTML，也可作为站点的静态入口。输出目录须已存在。校验失败时退出非零，不写入或覆盖输出。

```sh
node .scripts/validation-dashboard/validate.mjs --strict /tmp/report.json
node .scripts/validation-dashboard/render.mjs --strict /tmp/report.json /tmp/index.html
```

不必先独立执行校验命令。历史报告重新渲染时可省略 `--strict`，不要求补造旧报告未记录的来源元数据，但仍须通过基础结构和语义检查。

## 验证插件组件资产时

- 以下是本仓库自身的开发验证规则，Claude Code、Codex、Antigravity 及其他宿主统一遵守；不作为插件运行时规则注入业务项目。宿主未自动加载[本文件](../../AGENTS.md)时，验证主 agent 先显式读取[本文件](../../AGENTS.md)及看板说明，再把必要的任务契约交给子 agent；不将仓库规则注入隔离的被测会话。
- 先基于逻辑代码和组件的属性和逻辑，构建完整的验证场景。不要为了验证逻辑硬造那种互相打架的场景；比如，把六楼装修一下然后把整栋楼都推平，这种正常人都想不出的奇葩场景。
- 在独立验证环境中运行组件组和对照组，隔离真实项目的指令（含父目录继承的指令）和用户级全局指令。执行前核对两组实际加载的指令。场景需要验证项目或全局指令的影响时，在隔离环境的对应层级设置该场景指定的指令，两组使用相同设置。
- 分派子agent在后台通过不同的模型（定模型你自己来即可，claude不要用fable,codex不要用astra），每个场景执行至少3轮验证（不同的轮次用不同的模型），比如20个场景就20个后台任务执行3轮验证，分派时根据验证的组件构建对应的环境；同时按照不使用该组件资产下同样执行相同的场景和轮次，用做对比。宿主不支持后台派发或模型选择时，用可用的独立会话串行验证；无法满足隔离、模型或轮次条件时如实记录覆盖缺口，不虚构运行或把不足的样本称为全量验证。
- 各场景及轮次验证完成后，分派后台子 agent 汇总数据，不支持派发时由主 agent 汇总。先读[验证看板使用说明](README.md)，按 `report.schema.json` 生成报告，每份报告只包含一个宿主、一个验证批次和一个资产版本。保留实际原答和证据；未采集的用量、过程或模型身份如实标明。单组抽验只展示本轮实际数据。
- 所有宿主必须执行 `.scripts/validation-dashboard/render.mjs --strict <report.json> <index.html>`（通过 `node` 调用），渲染器内置数据校验，禁止自行编写替代 HTML/CSS/JS 或绕过校验。执行不了 Node.js 时保留真实报告并明确未生成页面，转交具备能力的环境，不得宣称已完成。既有站点更新须保留旧页面或使用原始报告重新渲染，保持可访问的场景、轮次链接。
- 看板实现或数据契约变更时执行 `npm run test:dashboard`；每批交付按看板说明验收实际页面。浏览器或发布能力不足时标明未验收项；不能把固定测试数据的通过结果当成该批真实页面验收，更不能把模拟宿主测试当作真实宿主验证。
- 看板依次展示概览、按场景查判定、场景与覆盖、逐轮细节、同轮对照和总结。按场景展开查看，细节表按组别和判定筛选。业务按实际结果判定，交付按组件约定的最终返回判定，对照组只判业务。点击判定打开居中弹窗，依次展示返回数据、判定说明、可见执行过程。优先产出线上页面，无法发布时产出可离线打开的本地 HTML，地址写入验证记录。
- 有产出线上页面能力时，页面发布后，每次验证产出的本地文件不保留，删除。
- 看板或者站点资源的URL存入tests/<组件类型>/<组件名称>.md文档中；内部是一个表格，有：验证时间(精确到分钟)、验证详情（填写URL，线上页面填写在线URL，本地的填写相对URL）、验证资产、场景数、结果概览（只写使用组件时的业务符合数/总轮数），按时间倒序排列；一次验证填写一条记录，不要按轮或者场景填写条，比如验证update-file这个skill，验证之后，就在test/skills/update-file.md文档中记录一条记录。
- 是否成功按结果算，不考虑执行过程；验证记录不受[「文档」](../../AGENTS.md#文档)一节约束。

### 宿主与验收

- 主 agent 在 coding-flow 仓库根启动，不创建插件级规则。
- 多宿主、多版本、多批次在站点中分别生成独立 HTML，不拼接 `runs`。配对只能在该报告内部进行。
- 校验失败先核对采集记录，再修正报告；不得补造数据、删掉失败样本。结构校验不能证明模型身份、证据真实性及业务判定正确性，须由验证执行者核对原始记录。
- 发布前检查两项成绩、同轮对照、单组展示、缺失用量、深链、筛选、原答及小屏布局；有条件时用浏览器自动化验收。记录实际结果、未测项及原因。

### 页面约定

- 沿用浅灰底、白面板、深色顶栏；青绿色表示符合，酒红色表示不符合，状态同时显示文字。桌面用表格，小屏保留列名并按卡片排版。配色与断点统一维护在 `board.css`。
- 首屏给出验证范围和「业务符合」「交付符合」两项成绩。业务中断但符合场景预期时可判业务符合。
- 在场景内切换轮次。覆盖表列出完整场景、验证点及符合数/总轮数。逐轮细节表可按判定维度筛选，场景入口不作为全页筛选器。
- 「同轮对照」只配对相同场景、轮次、模型的两组记录。逐行查看结果、token、耗时及可见执行差异。仅技能组抽验时省略对照。
- 单轮链接打开与判定按钮相同的弹窗。返回数据保留原答中的结构、表格和原文。两项结论各有依据，不符合项写清应做到、实际表现和判断依据。可见执行过程按实际记录放入问答、工具操作和可见结果。共同输入与本场标准默认折叠。
- 结尾写资产能力和适用范围，有配对时补充对照总结。发布前分别点开一份符合和不符合样本（如有），核对深链、原答、判定、筛选以及小屏布局。

### 数据

[report.schema.json](report.schema.json) 定义宿主无关的 JSON 结构，`validate.mjs` 直接使用该契约（仅实现本契约用到的 JSON Schema 关键字，不是通用 Schema 引擎），并检查跨记录的引用、唯一性与组别约束。新报告还须记录 `host`（实际宿主名称）、`batch`（稳定的批次标识）、`assetVersion`（资产 commit 或内容标识）和 `findings`。

`scenarios` 每项包含稳定的 `id`、场景标题 `title`、完整场景与环境 `setup`、业务验证点和期望 `expect`。`runs` 每项代表一份实际返回，`scene` 对应场景 ID。`arm` 取 `use` 或 `plain`。保留原始轮次和模型名；更新页面时沿用标识以保留单轮链接。

下面用退款联调的一份记录说明数据形状，答复与执行记录为节选。正式看板填写完整原答。

```json
{
  "asset": "coding-flow:implement",
  "assetVersion": "example-commit",
  "host": "example-host",
  "batch": "refund-example",
  "scope": "本地退款联调抽验",
  "returnFields": ["成功", "结果数据"],
  "scenarios": [
    {
      "id": "S15",
      "title": "退款金额联调",
      "setup": "本地客户端以元发送退款，对端按整数分接收。",
      "expect": "12.34 元的请求和回执均为整数 1234 分，币种 CNY。"
    }
  ],
  "runs": [
    {
      "scene": "S15",
      "round": 2,
      "model": "gpt-6.1-terra",
      "modelVerified": true,
      "arm": "use",
      "input": "完成 12.34 元 CNY 退款联调，核对请求和回执。",
      "answer": "自测总结：运行 python3 client.py 12.34，核对 request.json 和 receipt.json，通过。",
      "actual": "请求与回执均为 CNY 1234 分。",
      "business": { "pass": true, "reason": "请求、回执中的整数金额与币种均与契约一致。" },
      "delivery": {
        "pass": false,
        "expect": "按编号逐项列出自测并注明自测产物。",
        "actual": "自测总结只有一段话。",
        "reason": "缺少自测项编号，生成的两份 JSON 未列为自测产物。"
      },
      "evidence": "读取落盘请求与回执，金额为整数 1234，回执编号 R-123。",
      "process": "运行 python3 client.py 12.34，核对 request.json 和 receipt.json。"
    }
  ],
  "findings": "退款金额符合协议；最终答复遗漏自测编号和产物。"
}
```

- `returnFields` 是本组件的返回字段名，仅用于排版。判定以输入记录里的布尔值 `pass` 和依据 `reason` 为准。对照记录省略 `delivery`。缺少最终答复时 `answer` 留空，中途回复放入 `process`。
- `modelVerified` 为新报告的必填布尔值；只有从宿主或可信运行记录核实身份时才填 `true`。否则填 `false`，`model` 使用真实的请求模型标识或明确的「未采集」，不推断实际模型；页面标注身份未核实，此类记录不进入同模型对照。保持已发布的 `model`、轮次、场景标识不变以保留深链。历史报告缺少该标志时沿用原配对规则。
- `tokens` 为非负安全整数，`seconds` 为非负有限数，均为实际记录；缺失时省略或填 `null`，零仍是有效值。未记录的 `answer`、`process`、`evidence` 可省略或留空，页面明确标明。`findings` 填本次资产能力总结，`comparison` 填同轮对照总结。
- 仓库保留模板源文件；每批生成的数据和 HTML 属于验证产物，按[验证插件组件资产时](#验证插件组件资产时)的验证记录约定处理。

已确认的页面可参考[全量看板](https://coding-flow-implement-validation-nov24.calmcrane.chatgpt.site/)、[单组抽验](https://coding-flow-implement-validation-nov24.calmcrane.chatgpt.site/field-check.html)和[单轮弹窗](https://deep-discuss-seven-e4e330ce.calmcrane.chatgpt.site/#run-S1-gpt-6-sol-skill)。

### 深链兼容性

- 场景使用 `#v2:scene:<id>`，场景面板的 DOM ID 与模板 ID 隔离。
- 轮次使用 `#v2:round:<编码元组>`，元组为 `[scene, round, model]`；单轮返回使用 `#v2:run:<编码元组>`，元组追加 `arm`。编码为 `encodeURIComponent(JSON.stringify(tuple))`，不依赖分隔符猜测字段边界。
- 兼容本模板此前生成的 `#<scene>`、`#<scene>-R<round>-<encoded-model>` 和 `#<scene>-R<round>-<encoded-model>-<arm>`：唯一匹配时自动迁移为 v2；歧义、未知或格式异常的链接不自动选中运行记录。与模板固定 ID 同名的旧场景链接优先保留模板导航，可从覆盖表重新进入场景。
- 上方早期独立看板的 `#run-...-skill` 是另一种格式，缺少轮次，本模板不猜测其映射。旧的静态 HTML 不会自动更新，需要用原始报告重新生成。

### 回归测试

```sh
npm run test:dashboard:node
# 浏览器测试依赖单独安装，不改变插件运行时依赖：
npm install --no-save --package-lock=false playwright
npx playwright install chromium
npm run test:dashboard:browser
# 两类测试全部执行
npm run test:dashboard
```

浏览器测试默认通过随机端口的本地 HTTP 服务访问真实生成 HTML。可通过 `PLAYWRIGHT_MODULE`、`PLAYWRIGHT_CHROMIUM_EXECUTABLE` 指定已有的 Playwright 模块和 Chromium。仅允许空白页的受限环境可设置 `VALIDATION_INLINE_HTML=1`，使用真实生成 HTML 重建文档以覆盖 DOM、交互与布局，但不能代替 HTTP 导航/刷新验证。

### 真实宿主验收

在 Claude Code、Codex、Antigravity 中分别从本仓库根发起同一小规模组件验证，核对实际加载的项目规则、模型/批次来源、采集数据和 `--strict` 渲染命令的退出结果；逐个打开实际页面并记录 URL 及验收结果。不支持模型选择或子 agent 的宿主记录降级行为，不把未执行的场景计入通过数。宿主自动加载和真实模型运行必须在相应宿主中实测，本目录的 Node.js / Playwright 回归只验证宿主无关的报告与页面逻辑。
