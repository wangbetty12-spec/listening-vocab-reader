# 听力真题词汇一本通点读网站部署说明

这个文件夹可以直接部署到 Vercel。

## 推荐方式：GitHub + Vercel 自动同步

1. 在 GitHub 新建一个仓库，例如 `listening-vocab-reader`。
2. 把本文件夹 `vercel-vocab-site` 里的所有文件上传到这个仓库。
3. 打开 Vercel，点击 `Add New...` -> `Project`。
4. 选择刚刚的 GitHub 仓库。
5. Framework Preset 选择 `Other`。
6. Build Command 留空。
7. Output Directory 填 `.`。
8. 点击 `Deploy`。

以后如果要更新网站：

1. 在本地更新 `index.html`、`app.js`、`styles.css`、`units-data.js` 或 `audio` 文件夹。
2. 把修改后的文件提交并推送到 GitHub。
3. Vercel 会自动重新部署。
4. 部署完成后，学生打开同一个网址就能看到更新。

## 临时快速方式：Vercel CLI

如果不想先弄 GitHub，也可以在这个文件夹里运行：

```bash
npx vercel
```

第一次会让你登录并选择项目。以后发布正式版本运行：

```bash
npx vercel --prod
```

CLI 方式适合临时测试；长期维护更推荐 GitHub 自动同步。

## 当前文件体量

当前网站约 38MB，包含本地 MP3 音频。这个体量适合部署静态网站。
