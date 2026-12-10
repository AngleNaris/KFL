# 工作流回调约定

使用 Node.js 18 或更高版本。命令以工作 Skill 的 `scripts/run.mjs` 为入口。`RUN` 是包外的新目录；运行资料会保存在这里。`start RUN INPUT.json` 冻结本轮目标、业务输入和相对路径的基准（INPUT.json 所在目录）。每步通过 `step RUN ID` 执行。`status RUN` 只读取当前证据。退出码 0 表示命令成功，业务状态以输出的 `state` 为准。

**每次收尾都调用 `finish RUN`。** 程序返回 `review_required`，附用户原话、适用条款、步骤结果、当前版本和问题。即使程序全绿也进入待审；准备报告受阻时也按已有实物自省。当前 Agent 打开请求中列出的文件，对每个问题写出可定位的观察。回执写到 RUN 外或 RUN 下独立的 JSON 文件，避免改动被审实物。

```json
{
  "requestId": "从本次 finish 输出复制",
  "decision": "pass",
  "answers": {
    "替换为问题ID": {
      "observation": "指出具体段落、字段、断言或图中位置，说明它怎样满足要求。",
      "evidence": ["从本次请求选择的实物名"]
    }
  }
}
```

调用 `reply RUN RECEIPT.json`。每个问题都要回答。`answers.*.evidence` 填本次请求 evidence 对象的**键名**。例如 `"draft":{"path":"…/items.json",…}` 对应 `"evidence":["draft"]`；把具体行号和观察写进 observation。通过结论须引用该题规定的全部实物。受阻或返修时可引用已有材料，以及内置的 `goal`（用户原话）、`gates`（本轮缺项及检查结果）。`revise` 另填 `reason` 和 `repairStep`；按用户原话判断是上游漏做还是下游表述失真，回到对应步骤。修复后重跑失效步骤、重新 finish 和自省。`blocked` 另填 `reason`，只可报告受阻。只有返回 `complete` 才可将当前版本作为已通过交付；实物变化后 `status` 会重新判定。

本地程序检查证据引用和版本，判断语义的责任属于读过实物的 Agent。为特定工作设置 `independent` 时须在工作适配器中绑定独立审查来源，`verifyIndependent(ctx, request, receipt)` 核验其回执。未绑定时可据实报告受阻。运行器控制自己的步骤与交付状态；宿主之外的手动操作由对应宿主控制。
