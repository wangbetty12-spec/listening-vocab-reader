# 听力真题词汇一本通 · Emma's Vocabulary Lab

现有点读网站继续提供 43 个 Unit、单词搜索、顺序播放、隐藏中文、全部盲听、星标盲听和本地星标。

## 词汇测试

- /assessment.html 提供本地自由练习，也接收老师布置的正式测试链接。点击下一题时，听力题自动播放一次音频；视觉题不播放答案。
- /teacher.html 是使用独立教师密码登录的后台；学生界面不显示此入口。可预览并发布任务、查看学生成绩和逐题记录、导出 CSV。
- 正式任务通过 /api/assessment 保存到单独的 Upstash Redis 数据库。
- Vercel 的 Preview 和 Production 使用独立数据键空间；模考教室仍使用自己的数据库和数据。
- Vercel 环境变量配置见 docs/assessment-setup.md。没有配置服务凭据时，正式任务会提示暂不可用；自由练习仍可使用。

## 本地开发

- npm test 运行题目生成、计分、CSV 和访问控制测试。
- npm run dev 启动 Vercel 本地函数和静态页面。正式测试接口需要私有 .env.local；请勿把凭据提交到 Git。
- npm start 只服务静态文件，不会运行 /api 函数。

## 发布

按步骤操作请看 docs/上线操作指南.md。推送代码后由 Vercel 按项目 Git 集成部署。正式测评的键都使用 emma-vocab:assessment:v1:<环境> 前缀。
