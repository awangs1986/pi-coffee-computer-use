# Windows 会话提供方接入约定

本次交付 Host 客户端与策略，未部署登录服务。现有部署不填 rdp 字段时继续使用原 /prepare。未配置专用许可时不向提供方发请求。此约定不授予任何系统管理权限。

## 谁能请求

仅专用 Work 测试目标在 SSH 预检明确返回 desktop_login_required 时进入。许可必须来自部署方，匹配 scope、task、generation、revision、identity 和 expiresAt，最长两小时，单次使用。每步重新检查当前绑定。个人 /sshme、已有断开会话、锁定、系统无法确认状态均不得进入。测试机 153 当前通过个人 /sshme 指定，所以不走自动登录。

## 本地 IPC

沿用 console-broker.ts 的系统本地管道或 Unix 套接字，HTTP POST JSON。部署方独立维护服务与授权。请求只携带上面的绑定字段及本次 id。不得接受模型传入的主机、身份、凭据、命令、回调地址或转发目标。服务端对每一步自行核对本机策略、专用目标、空闲状态和票据有效期。

所有正常响应返回 HTTP 200 和 id、state、instance 三个字符串。id 必须原样匹配。建立登录前 instance 可为空字符串，成功连接后为 64 位小写十六进制的会话实例摘要。响应体上限 2048 字节。

| 路径 | 行为和响应 |
|---|---|
| /rdp-probe | 只读核查。仅明确 enabled 可以连接。disabled 表示明确关闭。busy、denied、网络不可达和未知状态不得触发启用 |
| /rdp-enable | 仅部署方明确授予 enable-and-connect 且服务端独立批准时可请求。返回 applied 后再探测一次。connect 权限不能发此请求 |
| /rdp-connect | 仅在 enabled 时尝试一次。返回 ready 和真实实例摘要。服务端按 id 防重，并对回复丢失的会话设置独立到期回收 |
| /current | 仅传 id 和 instance。两者必须匹配并返回 ready。任一变化立即撤权 |
| /release | 仅传 id 和 instance。返回 released。只归还本次预约，不注销原用户 |

操作回执不确定时停止，禁止重发。原设备助手还要验证同一登录实例和窗口，只有观察成功才算桌面就绪。服务端必须在 Host 失联时独立收尾，不能只依赖客户端发送 release。

## 验收边界

测试用临时 Windows 命名管道模拟提供方，不建立真实 RDP 连接。正式启用前仍需落实专用身份、独立管理授权、网络可达性、服务部署、超时回收和变更恢复策略。不得用断开中的个人桌面冒充无人登录测试机。
