# 组件验证看板

在仓库根目录执行下面的命令。输入是本次验证的数据，输出是可直接打开的单文件 HTML，也可作为站点的静态入口。输出目录须已存在。

```sh
node .scripts/validation-dashboard/render.mjs /tmp/report.json /tmp/index.html
```

### 页面约定

- 沿用浅灰底、白面板、深色顶栏；青绿色表示符合，酒红色表示不符合，状态同时显示文字。桌面用表格，小屏保留列名并按卡片排版。配色与断点统一维护在 `board.css`。
- 首屏给出验证范围和两项成绩。**业务符合**看实际业务结果；**交付符合**看最终答复是否遵循该组件的返回约定。对照组只判业务，业务中断但符合场景预期时可判业务符合。
- 「按场景查判定」采用展开面板，在场景内切换轮次。覆盖表列出完整场景、验证点及符合数/总轮数。逐轮细节表按组别、判定维度和结果筛选，场景入口不作为全页筛选器。
- 「同轮对照」只配对同一验证批次、相同场景、轮次、模型的两组记录。逐行查看结果、token、耗时及可见执行差异。仅技能组抽验时省略对照；不同版本、不同批次分别出表。
- 判定按钮和单轮链接打开同一个居中弹窗。先展示**返回数据**，保留原答中的结构、表格和原文；再展示**判定说明**，两项结论各有依据，不符合项写清应做到、实际表现和判断依据；最后展示**可见执行过程**，按实际记录放入问答、工具操作和可见结果。共同输入与本场标准默认折叠。未记录的过程或用量如实标明。
- 结尾写资产能力和适用范围，有配对时补充对照总结。发布前分别点开一份符合和不符合样本（如有），核对深链、原答、判定、筛选以及小屏布局。

### 数据

`scenarios` 每项包含稳定的 `id`、场景标题 `title`、完整场景与环境 `setup`、业务验证点和期望 `expect`。`runs` 每项代表一份实际返回，`scene` 对应场景 ID。`arm` 取 `use` 或 `plain`。保留原始轮次和模型名；更新页面时沿用标识以保留单轮链接。

下面用退款联调的一份记录说明数据形状，答复与执行记录为节选。正式看板填写完整原答和已采集的证据。

```json
{
  "asset": "coding-flow:implement",
  "scope": "本地退款联调抽验",
  "returnFields": ["成功", "结果数据", "模型信息"],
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
- `tokens` 和 `seconds` 为单次运行的真实数值；缺失时省略。`findings` 填本次资产能力总结，`comparison` 填同轮对照总结。
- 仓库保留模板源文件；每批生成的数据和 HTML 属于验证产物，按根目录 AGENTS.md 的验证记录约定处理。

已确认的页面可参考[全量看板](https://coding-flow-implement-validation-nov24.calmcrane.chatgpt.site/)、[单组抽验](https://coding-flow-implement-validation-nov24.calmcrane.chatgpt.site/field-check.html)和[单轮弹窗](https://deep-discuss-seven-e4e330ce.calmcrane.chatgpt.site/#run-S1-gpt-6-sol-skill)。
