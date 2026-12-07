# 本地插件镜像

`catalog.lock.json` 固定上游目录与撤销清单。`python scripts/mirror_gis_plugins.py` 下载所有平台包并检查 SHA-256，成功后才输出本地 registry；不会安装或执行插件，不改作者或包字节。生成到 `frontend/public/plugins`，随前端构建部署至 `/plugins/`。

更新：`python scripts/mirror_gis_plugins.py --refresh`，审核锁定清单差异后提交。上游撤销清单也是快照，发布前应刷新。网络数据源与进程插件的环境依赖没有一并离线化。当前旧引擎可能不支持较新的最低版本或多平台包目录；目录保留真实要求，不能伪装兼容。

本地调试在插件管理器设置中输入 `http://127.0.0.1:7301/plugins/registry.json`。部署后使用实际 HTTPS 域名；不覆盖用户已有设置。原始作者与各插件许可证保留，维护方为经纬知图。镜像锁定元数据不替代各插件许可证；公开分发 GPL 等包时还需履行对应源码与通知义务。
