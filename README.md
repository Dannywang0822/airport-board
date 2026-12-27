# 机场看板

郑州新郑国际机场（CGO）默认的出发 / 到达看板，也可切换到中国内地有 IATA 代码的民用运输机场，以及香港（HKG）和澳门（MFM）。界面是简体中文，深色为默认。时刻用机场当地时间，并标出时区（这些机场都是 GMT+8）。

只显示主航班。数据源把代码共享标成子行的，整行丢掉，也不会把共享航班号叠到主航班上。延误指预计或实际比计划晚 15 分钟及以上。状态按标签显示：准点 ●、登机 ▶、延误 ▲、取消 ×、调时 ◆、备降 ↪、未知 ·。筛选也按这些标签，不按内部的延误标记；调时即使晚点，也不会进「延误」。某一状态没有航班时，只写一行说明，不留空表。出发方向这一列写登机口，到达方向写转盘。没有拿到的登机口、转盘、时刻或状态保持空白或「—」，不编造。

凡是出现机场的地方都同时写中文名和三字码。筛选项和搜索结果是「郑州新郑 CGO」，标题和说明是「郑州新郑（CGO）」，航线两端都是「CGO 郑州新郑 → SHA 上海虹桥」。中文名用名单里的简称；名单没有的，只用已核对过的译名（`data/verified-place-names.json`，与核准看板页一致）。对不上的机场只留三字码，不用英文城市名充数。

## 本地运行

需要 Node.js 22。

```bash
npm install
npm test
npm run dev -- --port 43123
```

打开 [http://127.0.0.1:43123](http://127.0.0.1:43123)。第一次按北京时间拉取昨日、当日、明日三天全天班次，要十几秒到几十秒，之后 75 秒内的请求走内存缓存。页面默认开启实时更新：前台大约每 10 秒向本服务取一次班表，同一机场的多个屏幕共用这份缓存。顶部可在昨日 / 当日 / 明日之间切换，默认当日。

## Docker（腾讯云 Lighthouse，Ubuntu 24.04）

```bash
docker compose up -d --build
```

看板监听 `8787`，健康检查是 `http://127.0.0.1:8787/api/health`。不设置 `BASE_PATH` 时仍在网站根路径。

## 环境变量

都不需要密钥。

| 变量 | 默认 | 说明 |
| --- | --- | --- |
| `PORT` | `8787`（容器内） | 监听端口 |
| `BOARD_REFRESH_SECONDS` | `75` | 同一机场多久才再请求上游，最低 45 秒 |
| `BOARD_FORCE_COOLDOWN_SECONDS` | `20` | 「立即刷新」最短间隔，冷却期内仍返回当前缓存 |
| `BOARD_PAGE_LIMIT` | `40` | 每个方向、每一天最多再向后翻多少页 |
| `BOARD_YESTERDAY_REFRESH_SECONDS` | `600` | 昨日班表多久才再向上游核对一次 |
| `BOARD_TOMORROW_REFRESH_SECONDS` | `300` | 明日班表多久才再向上游核对一次 |
| `BOARD_DETAIL_LIMIT` | `20` | 每次刷新最多补多少条登机口 / 转盘 |
| `BOARD_UPSTREAM_DELAY_MS` | `180` | 翻页之间的间隔 |
| `UPSTREAM_BASE` | `https://www.avionio.com` | 时刻表站点，一般不用改 |
| `BASE_PATH` | 空（网站根路径） | 构建时写入的 URL 前缀。门户用 `/apps/airport-board`。只在容器启动时改它不会改已经构建好的页面和静态资源 |

浏览器在前台大约每 10 秒问一次本服务；班表没变时用 `ETag` 返回 304。标签页切到后台或手动暂停后停止自动拉取，回到前台立即再取一次。「立即刷新」走 `refresh=1`，服务端按冷却和进行中的请求去重。缓存过期时先返回上一份班表，再在后台向上游更新。有屏幕在看的机场会在缓存到期后自动续期。当日按 75 秒续期，昨日和明日续期更慢，避免三天全天翻页把上游打满。上游压力由缓存、并发去重和翻页间隔挡住，不由每个打开的屏幕各自打到数据源。现有 Nginx 反代不用改，也不依赖 SSE 长连接。

## 门户子路径

同一套程序可以挂在现有 dannywang.cloud 门户后面：

`https://dannywang.cloud/apps/airport-board/`

门户登录仍由网站原有配置处理，这个看板自己不登录。Nginx 把该路径反代到 `127.0.0.1:8787`，示例在 `deploy/nginx.conf`（保留了 `flights.dannywang.cloud` 根路径示例）。`deploy/Caddyfile` 里有对应的注释片段。

本地 `npm run dev` 和默认的 `docker compose up` 不设置 `BASE_PATH`，继续从网站根路径提供服务。

门户要单独构建，因为 Next.js 在构建时把前缀写进路由、`/api/board` 和字体等静态地址：

```bash
BASE_PATH=/apps/airport-board docker compose up -d --build
```

构建参数和运行时的 `BASE_PATH` 要一致，健康检查才会打到 `/apps/airport-board/api/health`。换回根路径时去掉这个变量再重新构建。

## dannywang.cloud 子域名

建议用子域名，而不是把整站根路径让给看板：

`https://flights.dannywang.cloud`

DNS 还没指向这台机器时，先不要对外打开 80/443。记录指过去之后，在 Lighthouse 上用 Caddy 或 Nginx 反代到 `127.0.0.1:8787`。示例在 `deploy/Caddyfile` 和 `deploy/nginx.conf`。Caddy 可以自己申请证书；Nginx 示例里的证书路径要换成你自己的。

## 数据从哪来

Flightradar24 的 `airport.json` 在这台环境里会被 Cloudflare 拦住（403），不适合无人值守地放在云服务器上定时抓。当前用的是 Avionio 的公开机场时刻表：

- 出港 `https://www.avionio.com/en/airport/{iata}/departures`
- 进港 `https://www.avionio.com/en/airport/{iata}/arrivals`

主航班和代码共享用页面上的行类型区分：带 `tt-child`、并标了 “Codeshare flights” 的是共享航班，直接丢弃。计划时刻在时间列，预计 / 已起飞 / 已到达 / 取消写在状态列。每一天从当地 `00:00` 起翻页，直到进入下一天；`ts` 按 Avionio 的本地墙钟编码。登机口和行李转盘只在单班详情页里出现，而且只给计划时刻落在大约前 90 分钟到后 4 小时里的航班补全。

机场名单来自民航局 2025 年吞吐量统计的公开整理（[planetgis.cn/learn/china-airport-codes](https://planetgis.cn/learn/china-airport-codes)），去掉没有三字码的条目，并补上：

- XYI 三沙永兴
- DEJ 铜仁德江
- BFY 蚌埠滕湖
- HKG 香港国际
- MFM 澳门国际

不含台湾机场。名单在 `data/airports.json`。

## 局限

- 不是民航局或机场官方接口，和航司 App 可能差几分钟。
- 上游失败时，若内存里还有上一份成功结果，页面会标明仍是那次更新；若从来没成功过，只显示错误，不填假航班。
- 只拉北京时间昨日、当日、明日，每天 00:00–23:59。翻页若带出邻日航班，按自然日丢掉。已经起飞或到达的航班仍列出，状态继续按准点、延误、取消等既有标签显示。
- 上游某一天或某一时段没有返回航班时，该日列表保持为空或只显示实际拿到的班次，不补造航班。核对时 Avionio 对明日往往只发布到清晨或午后，更晚的时刻页是空表；看板照实显示已返回的班次。
- 来源没有写明「登机」或「调时」时，不会猜。状态是记号加文字：准点 ●、登机 ▶、延误 ▲、取消 ×、调时 ◆、备降 ↪、未知 ·。筛选可选全部、准点、登机、延误、取消、调时、备降、未知，只按状态标签过滤。
- 1920px 及以上可以在「近距离 / 3–5 米 / 5–8 米」之间切换字号。更窄的宽度按近距离排，不套墙屏字号。默认深色。

## 还要你自己做的发布

代码在 https://github.com/Dannywang0822/airport-board 。Gitea 镜像、Lighthouse 和 DNS 仍要在你自己的机器上做：

1. 在 Lighthouse 上拉下 `main`。根路径用 `docker compose up -d --build`。门户子路径用 `BASE_PATH=/apps/airport-board docker compose up -d --build`。
2. 在自建 Gitea 上加镜像。
3. 子域名把 `flights.dannywang.cloud` 指到那台机器。门户则把 `deploy/nginx.conf` 里的 `/apps/airport-board/` 放进 dannywang.cloud 现有站点，登录仍走门户。
