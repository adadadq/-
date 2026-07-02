# AI 与安全方向学习路线：从网球计分项目出发

日期：2026-06-27  
定位：信息安全专业学生，目标方向为 AI + 安全  
核心原则：先把真实应用的安全边界学扎实，再进入 AI 应用安全，最后再进入模型安全、AI 红队和智能体安全。

学习入口：

```text
docs/learning-dashboard.md
```

每次学习先看进度面板，再进入具体讲义。不要同时展开太多资料。

---

## 1. 你的主线不要走偏

你现在不要把学习路线拆成很多互不相干的关键词：前端、后端、云、渗透、机器学习、大模型、提示词、论文、CTF、Agent。这样一定会乱。

你的主线应该是：

```text
能做出真实 Web 系统
  -> 能识别和修复 Web 安全问题
  -> 能把安全能力迁移到 AI 应用
  -> 能评估和防护 LLM / Agent 系统风险
  -> 能做 AI 安全工程或 AI 红队方向
```

也就是说，你的优势不应该是“我会调 API”，而应该是：

> 我懂 Web 系统、懂权限和数据边界、懂攻击面，也能把这些能力迁移到 AI 应用和智能体系统。

这条路线适合信息安全专业，因为它把安全基础、工程能力和 AI 结合起来，而不是让你空转在“追热点”上。

---

## 2. 三层能力模型

### 第 1 层：工程底座

你必须能看懂并维护一个真实系统，否则谈 AI 安全会浮在空中。

需要掌握：

- TypeScript 基础类型建模。
- React 前端组件和状态。
- Node/Express API。
- 数据模型、DTO、serializer。
- 环境变量、部署、日志、备份。
- 测试：单元测试、API 测试、E2E 冒烟测试。

当前网球项目对应训练：

- `packages/shared/src/types.ts`：学习数据模型和 API 类型。
- `apps/api/src/index.ts`：学习鉴权、权限校验、脱敏、限流。
- `apps/web/src/App.tsx`：学习角色页面和前端状态。
- `wrangler.api.toml`、`workers/api-worker.ts`：学习部署和运行环境差异。

### 第 2 层：Web 安全与应用安全

这是你信息安全专业最该和项目结合的部分。

需要掌握：

- 鉴权与授权：Authentication vs Authorization。
- 前端限制和后端校验的区别。
- public DTO 与内部模型隔离。
- 敏感信息泄露。
- IDOR / 越权访问。
- 导入导出安全。
- 速率限制。
- CORS 和跨域风险。
- 日志、备份、恢复与审计。

当前网球项目对应训练：

| 项目功能 | 对应安全知识 | 你要学会的问题 |
|---|---|---|
| 老师登录 | 鉴权、token、会话有效期 | 为什么登录不能只做前端页面拦截 |
| 组长录分 | 授权、水平越权、最小权限 | 为什么组长只能录本组必须由后端判断 |
| 学生只读端 | public DTO、敏感字段泄露 | 为什么不能直接返回 `EventDetail` |
| 导出赛事包 | 数据脱敏、密钥泄露 | 为什么导出不能带 hash/salt/session secret |
| 导入赛事包 | 输入验证、数据污染 | 为什么外部 JSON 不能直接写入数据库 |
| 操作日志 | 审计与追踪 | 出问题后如何知道谁改了什么 |
| 备份恢复 | 数据安全、回滚 | 恢复前为什么还要自动备份当前状态 |

### 第 3 层：AI 应用安全

AI 安全不是一上来就训练模型。对你当前阶段，更适合先做“AI 应用安全”。

权威框架可参考：

- OWASP GenAI Security Project 的 LLM Top 10 2025：Prompt Injection、Sensitive Information Disclosure、Supply Chain、Data and Model Poisoning、Improper Output Handling、Excessive Agency、System Prompt Leakage、Vector and Embedding Weaknesses、Misinformation、Unbounded Consumption。
- NIST AI RMF 与 Generative AI Profile：从风险管理角度看 AI 系统的设计、部署和评估。
- MITRE ATLAS：从攻击技术和战术角度理解 AI 系统攻防。

你以后要重点关注这些 AI 安全主题：

| AI 安全主题 | 和 Web 安全的关系 | 当前项目如何类比 |
|---|---|---|
| Prompt Injection | 类似用户输入污染控制流 | 外部赛事包导入不能信任 |
| Sensitive Information Disclosure | 类似 public DTO 和脱敏 | 学生端不能拿到 session secret |
| Improper Output Handling | 类似后端不能信任前端/外部输出 | AI 输出不能直接执行或写库 |
| Excessive Agency | 类似权限过大 | 组长不能拥有老师权限 |
| Tool / Plugin Security | 类似后端 API 权限边界 | AI 调用工具也要做授权和审计 |
| Vector / Embedding Weaknesses | 类似检索数据污染 | 如果以后加赛事 AI 分析，检索数据要分权限 |
| Unbounded Consumption | 类似限流和资源保护 | 登录限流、AI 调用成本限制 |

---

## 3. 90 天路线

### 第 1 阶段：第 1-2 周，读懂当前项目的安全边界

目标：不写大功能，只读懂当前项目中最重要的安全设计。

任务：

1. 画出三类用户：
   - 老师。
   - 组长。
   - 普通学生。
2. 写出每类用户可以做什么、不能做什么。
3. 对照 API，找出哪些接口公开、哪些接口需要老师登录、哪些接口需要组长 token。
4. 重点读懂 `EventDetail` 和 `PublicEventDetail` 的区别。
5. 写一份 `docs/security-notes.md`。

验收：

- 你能解释 Authentication 和 Authorization 的区别。
- 你能解释为什么学生端不能拿到内部模型。
- 你能解释为什么前端隐藏按钮不等于安全。

### 第 2 阶段：第 3-4 周，把安全验收变成测试

目标：从“AI 说测过了”变成“我有测试证明”。

任务：

1. 给项目加测试工具，例如 Vitest。
2. 先写纯函数测试：
   - 比分校验。
   - 排名规则。
   - 分组/排赛关键规则。
3. 再写 API 安全测试：
   - 未登录不能创建赛事。
   - 组长不能跨组录分。
   - 学生查看端响应不包含敏感字段。
   - 导出包不包含 hash/salt/session secret。
   - 恶意导入包会被拒绝。

验收：

- 至少 5 个安全相关测试可以一键运行。
- 新增 `npm run test` 或独立脚本。
- 每个测试都对应一个真实风险。

### 第 3 阶段：第 5-6 周，拆分项目并建立安全边界目录

目标：让项目结构更像真实工程。

任务：

1. 从 `apps/api/src/index.ts` 拆出：
   - `auth`。
   - `serializers`。
   - `leaderScore`。
   - `events`。
   - `importExport`。
2. 从 `App.tsx` 拆出：
   - 老师端。
   - 学生查看端。
   - 组长录分端。
3. 给每个模块写一句安全职责。

验收：

- 不要求一次拆完，只要求每次拆分后测试和构建通过。
- 每个模块的安全职责清楚。

### 第 4 阶段：第 7-8 周，给项目加一个“AI 分析赛事数据”功能设计，但先不急着实现

目标：开始进入 AI 应用安全，不直接乱接大模型。

你先写设计，不写代码：

1. AI 能看哪些数据？
2. AI 不能看哪些数据？
3. AI 输出能不能直接写回数据库？
4. 老师是否需要确认 AI 结论？
5. AI 生成内容是否需要过滤？
6. 调用 AI 的次数是否要限制？
7. 日志里记录哪些 AI 行为？

安全原则：

- AI 只能读经过脱敏和授权的数据。
- AI 输出默认不可信，不能直接执行、不能直接改库。
- AI 工具调用必须有权限边界。
- AI 调用要有成本限制和日志。

验收：

- 形成 `docs/ai-feature-threat-model.md`。
- 用 OWASP LLM Top 10 对照当前设计做一次风险表。

### 第 5 阶段：第 9-10 周，实现一个低风险 AI 功能

目标：真正接 AI，但只做安全边界清楚的功能。

推荐功能：

> 老师端点击“生成赛事总结”，AI 根据脱敏后的赛事统计生成一段文字总结，不自动修改任何比分、排名或学生数据。

为什么选这个：

- 只读。
- 低风险。
- 能练习 prompt、输出校验、脱敏、限流、日志。
- 不涉及复杂 Agent 权限。

验收：

- AI 输入数据经过脱敏。
- AI 输出只展示给老师。
- 失败时不影响原系统。
- 有调用次数限制。
- 有操作日志。

### 第 6 阶段：第 11-12 周，做 AI 安全审查

目标：用安全专业视角审查自己做的 AI 功能。

任务：

1. 做 prompt injection 测试。
2. 测试 AI 是否会泄露系统提示词或内部字段。
3. 测试恶意赛事名称、恶意学生姓名是否影响输出。
4. 测试超长输入是否导致成本或延迟问题。
5. 测试 AI 输出中是否可能产生误导性建议。

验收：

- 形成 `docs/ai-security-test-report.md`。
- 每个风险都有复现步骤、影响、修复建议。

---

## 4. 第一课：先学 public DTO

你现在第一课不要学“大模型原理”，先学这个项目里最值钱的安全点：

> 内部模型不能直接暴露给公开接口。

### 4.1 为什么它重要

在当前项目里，内部事件模型 `EventDetail` 包含：

- `leaderScorePasswordHash`
- `leaderScorePasswordSalt`
- `leaderScoreSessionSecret`
- `leaderScoreEnabled`
- `leaderScoreExpiresAt`

这些字段对老师端和后端有意义，但对学生查看端没有必要。如果学生查看接口直接返回内部模型，就可能泄露可以帮助攻击者伪造权限或分析系统状态的材料。

所以项目里引入了 `PublicEventDetail`，只保留公开展示需要的字段。

### 4.2 你要完成的练习

在 `docs/security-notes.md` 写下：

```text
主题：为什么公开接口不能返回内部模型

1. 当前项目有哪些角色？
2. 哪些接口是公开的？
3. EventDetail 里有哪些字段不该给学生端？
4. 如果泄露这些字段，可能造成什么后果？
5. PublicEventDetail 保留了哪些字段？
6. 以后我做分享链接、公开页面、AI 检索接口时，应该遵守什么原则？
```

完成后再让 AI 审查，而不是一开始就让 AI 替你写。

---

## 5. 以后你问 AI 的方式

你以后要从“求答案”改成“带着判断求审查”。

不要这样问：

```text
这个怎么学？
这个项目哪里有安全问题？
帮我加 AI 功能。
```

要这样问：

```text
我认为这个功能涉及三类安全边界：
1. 用户权限
2. 数据脱敏
3. AI 输出不可信

这是我画的威胁模型。
请你只帮我审查哪里漏了，先不要写代码。
```

或者：

```text
我准备给网球项目加 AI 赛事总结。
我计划只把脱敏后的比分统计发给模型，输出只展示给老师，不写回数据库。
请你从 OWASP LLM Top 10 的角度审查风险。
```

---

## 6. 每天学习模板

每天只学一个小主题，用这个模板：

```text
今天主题：
对应项目文件：
涉及角色：
涉及数据：
安全风险：
项目中如何防护：
如果没有防护会怎样：
我能迁移到未来 AI 安全的原则：
今天验证了什么：
明天继续看什么：
```

每天 60-90 分钟即可。重点不是一天看很多，而是每次都产出一个可复用原则。

---

## 7. 推荐阅读主线

按这个顺序读，不要倒着来：

1. Web 安全基础：鉴权、授权、输入验证、敏感信息泄露、越权、CSRF/CORS、日志审计。
2. OWASP Web Top 10：把传统 Web 风险学明白。
3. 当前项目源码：用项目验证这些风险真的存在。
4. OWASP LLM Top 10 2025：把 Web 安全思维迁移到 LLM 应用。
5. NIST AI RMF / Generative AI Profile：学习如何做 AI 风险管理。
6. MITRE ATLAS：学习 AI 系统的攻击技术和红队视角。
7. Agent 安全：工具调用、权限边界、记忆污染、过度自主、审计。

参考：

- OWASP GenAI Security Project / LLM Top 10 2025: https://genai.owasp.org/llm-top-10/
- NIST AI Risk Management Framework: https://www.nist.gov/itl/ai-risk-management-framework
- MITRE ATLAS: https://atlas.mitre.org/

---

## 8. 你接下来立刻做什么

今天不要再扩大学习范围。

只做一件事：

> 写 `docs/security-notes.md` 的第一篇：为什么公开接口不能返回内部模型。

配套讲义：

```text
docs/lesson-01-public-dto-security.md
```

写完以后，把它发给 AI 审查。审查时只问：

```text
请从信息安全专业视角审查我的 public DTO 笔记：
1. 有没有理解错误？
2. 有没有遗漏攻击路径？
3. 有没有能迁移到 AI 应用安全的原则？
4. 请不要直接重写，先指出问题。
```

这就是你从“只会问 AI”变成“用 AI 训练自己判断力”的第一步。
