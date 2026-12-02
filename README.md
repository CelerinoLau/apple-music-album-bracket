# 年度专辑对决 · Cloud-ready Apple Music Album Bracket

一个面向浏览器的年度专辑对决网站。优先使用 Apple Music MusicKit 网页授权读取个人资料库；如果网站尚未配置 Apple 开发者凭证，或者用户暂时无法使用自动授权，也可以导入 Apple Music / iTunes 导出的完整资料库 XML。

## 当前功能

- 响应式网页，可部署到互联网，通过网址访问。
- Apple Music MusicKit 授权入口（需要网站运营方配置 Apple Music 开发者令牌）。
- 导入 Apple Music / iTunes 完整资料库 XML；文件在浏览器本地解析，不会传到服务端。
- 从 XML 的曲目数据中按“专辑 + 专辑艺人”聚合专辑。
- 按专辑曲目元数据中的 `Year` 字段筛选年份；对决、进度保存、前四名结果和 CSV 导出。
- 若 XML 文件带有 `Loved` / `Favorite` 标记，可尝试按收藏状态筛选。

## 重要边界

### 自动授权

MusicKit JS 需要有效的 Apple Music Developer Token。该令牌必须由持有 Apple Developer Program 资格的站点运营方创建并保存在服务端。普通访客不需要购买开发者会员，也不需要提供 Apple ID 密码；但仅靠普通 Apple ID 无法绕过开发者令牌要求。

如果运营方尚未配置这些环境变量，网站会自动关闭 Apple Music 自动授权按钮，XML 导入仍可正常使用。

### XML 导入

支持完整资料库 XML（plist 格式），不是单张播放列表导出文件。XML 在浏览器中解析，最大 100 MB，不会上传至网站服务器。

- Mac：打开“音乐”App，选择“文件 → 资料库 → 导出资料库”。
- Windows：Apple 官方当前说明了 iTunes 的“文件 → 资料库 → 导出资料库”流程；如果你使用的是新版 Apple Music Windows App 且看不到该菜单，需改用可导出完整 XML 的 iTunes 或 Mac“音乐”App。

注意：XML 常见字段是曲目 `Year`，不是权威的专辑发行日期。程序会用专辑曲目中出现最多的年份作为专辑年份，因此再版、合辑、录音室版本或元数据不完整时可能有偏差。XML 不保证包含专辑封面，也不保证导出 `Loved` / `Favorite` 字段；若没有这些字段，程序会提示并忽略收藏筛选。

## 在线部署（Render 示例）

该项目是 Express Node.js Web Service。可部署到 Render、Railway、Fly.io 等支持 Node 服务的主机。以下给出 Render 的简单路径：

1. 将整个项目上传到你自己的 GitHub 仓库（不要上传 `.env`、`.p8` 私钥或其他凭证）。
2. 在 Render 选择 **New → Blueprint**，连接该仓库并使用仓库中的 `render.yaml`；也可以选择 **New → Web Service** 手动连接。
3. 手动创建服务时，Runtime 选择 Node，Build Command 填 `npm install`，Start Command 填 `npm start`。
4. 部署后 Render 会给出一个 HTTPS 域名，例如 `https://your-project.onrender.com`。
5. XML 导入无需任何密钥，部署成功即可使用。只有准备启用 MusicKit 时，才需要在 Render 的 Environment 页面添加 Apple 凭证及准确的 `APP_ORIGIN`。

Render 文档：
- https://render.com/docs/deploy-node-express-app
- https://render.com/docs/configure-environment-variables

## 启用 Apple Music 自动授权（由网站运营方配置）

网站运营方必须先有 Apple Developer Program 资格，并在 Apple Developer 后台创建 MusicKit Media ID / Media Services 私钥。不要把私钥放入浏览器代码或 Git 仓库。

在托管平台的服务端 Environment Variables 中设置：

```env
APPLE_TEAM_ID=你的TeamID
APPLE_KEY_ID=你的KeyID
APP_ORIGIN=https://你的正式网站域名
APPLE_PRIVATE_KEY=-----BEGIN PRIVATE KEY-----\\n...\\n-----END PRIVATE KEY-----
```

也可以使用 `APPLE_PRIVATE_KEY_BASE64`，或本地开发时使用 `APPLE_PRIVATE_KEY_PATH` 指向 `.p8` 文件。保存环境变量后重新部署/重启服务。`/api/config` 会告知网页自动授权是否已启用，但不会泄露密钥。

## 本地开发（仅供开发测试）

```bash
npm install
cp .env.example .env
npm start
```

打开 `http://localhost:3000`。没有 Apple 凭证时仍可测试 XML 文件导入和专辑对决。

## 隐私说明

- XML 文件通过浏览器 File API 读取和解析，不经过 Express 上传端点，也不会保存在服务器。
- 比赛状态仍保存在当前浏览器的 `localStorage`。清除浏览器网站数据后，本地进度会丢失。
- 自动授权启用时，开发者令牌只由服务端签发；Apple ID 密码由 Apple 的授权流程处理。
- 公开部署前，站点运营方应添加隐私政策、使用条款、访问控制或限流策略，并妥善管理开发者私钥。

## 排名说明

目前采用随机单败淘汰赛，输出冠军、亚军、季军和第四名。未进入前四的专辑不会被排成准确的第 5 名至第 N 名；完整排名模式可作为下一阶段功能。
