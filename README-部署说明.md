# 听力真题词汇一本通 · Emma's Vocabulary Lab

现有点读网站继续提供 43 个 Unit、单词搜索、顺序播放、隐藏中文、全部盲听、星标盲听和本地星标。

## 词汇测试

- `/assessment.html` 提供本地自由练习，也接收老师布置的正式测试链接。点击下一题时，听力题自动播放一次音频；视觉题不播放答案。
- `/teacher.html` 是使用独立教师密码登录的后台；学生界面不显示此入口。可预览并发布任务、查看学生成绩和逐题记录、导出 CSV。
- 正式任务通过 `/api/assessment` 保存数据；数据库结构在 `supabase/migrations/`。
- Supabase / Vercel 预览环境配置步骤见 [`docs/assessment-setup.md`](docs/assessment-setup.md)。没有配置服务凭据时，正式任务会提示暂不可用；自由练习仍可使用。

## 本地开发

- `npm test` 运行题目生成、计分、CSV 和访问控制测试。
- `npm run dev` 启动 Vercel 本地函数和静态页面。正式测试接口需要私有 `.env.local`；请勿把凭据提交到 Git。
- `npm start` 只服务静态文件，不会运行 `/api` 函数。

## 发布

按步骤操作请看 [`docs/上线操作指南.md`](docs/上线操作指南.md)。新功能代码在 `codex/vocab-assessment` 分支，首次 Vercel 预览请选择这条分支。

先在独立分支和 Vercel Preview 环境检查，再按项目发布流程审查。不要直接提交到 `main` 或对生产数据库运行迁移。正式上线前需单独配置生产数据库、环境变量、数据保留期限和学生告知流程。
