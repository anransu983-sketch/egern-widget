# Egern 订阅流量监控（每条显示今日用量版）

基于 [Aswoth/Egern--Widget](https://github.com/Aswoth/Egern--Widget) 的
`sub-traffic-hark-merged-glass` 改版，自用。

改动（2026-12-15）：

- 中号小组件 3–4 个订阅时，每行内联显示该订阅的今日用量；
- 4 个订阅时缩小圆环，左侧合计剩余与今日合计不再被挤掉；
- 今日用量的起点取昨天最后一次刷新的剩余量，而不是今天第一次刷新。

## 安装

在 Egern 里添加模块，链接：

```text
https://raw.githubusercontent.com/anransu983-sketch/egern-widget/main/yaml/sub-traffic-daily.yaml
```

然后在模块环境变量里填最多 4 个订阅的链接、名称、重置日和套餐总量，
或只加一个 `CONFIG` 变量、把最多 4 条订阅链接逐行粘贴进去自动按顺序识别
（名称、重置日、总量有自用默认值，也可逐项覆盖）。
订阅链接请填 Clash yaml 订阅地址（组件读响应头里的流量信息）。
