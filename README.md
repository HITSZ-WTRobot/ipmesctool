# ipmesctool

基于 Tauri 2、React 和 Rust 的电机配置与调试工具，串口协议对齐 GPMD_Code 的 `APP/uart_com.cpp`。

## 协议与界面（当前固件）

`get_config` 仍是容错读取：每个写入单元独立读回，缺行、缺字段或非法值只停用该单元，不会导致整次读取失败。`state` 缺失时沿用固件异步上报或 `Unknown`，绝不伪造 `Ready`。前端根据 `issues` 与 `capabilities` 禁用未上报/不可回写的单元并显示原因。

当前识别的配置行与写入单元：

| 读回行 | 可写单元与命令 |
|---|---|
| `state`、`id` | `config_id <0..2047>` |
| `protection current_limit bus_on bus_off` | `config_current_limit`、`config_bus_thresholds <on> <off>`（`0 < off < on`） |
| `motor rs ld lq flux flux_speed` | 电气参数只读；`config_flux_speed <100..3000 rpm>` |
| `current_pi d_kp d_ki q_kp q_ki` | `config_current_pi`，四增益独立且为正 |
| `speed_pi kp ki outputmax` | `config_speed_pi <kp> <ki> <outputmax>` |
| `loop_bandwidth current speed` | `config_current_bandwidth <(0,5000] Hz>`、`config_speed_bandwidth <(0,100] Hz>` |
| `current_curve low_ehz low_cutoff high_ehz high_cutoff` | `config_current_curve`，要求 `0 ≤ low_ehz < high_ehz`、`0 < low_cutoff ≤ high_cutoff` |
| `speed_sweep iq_amplitude speed_filter current_filter` | `config_speed_sweep_current`、`config_speed_filter`、`config_current_filter` |
| `position_pid kp ki kd outputmax` | `config_position_pid` |
| `encoder pole_pairs direction offset type calibration_voltage drag_rpm drag_current` | `config_encoder`、`config_encoder_voltage <V>`、`config_encoder_drag <(0,3000] rpm> <A>` |
| `hfi voltage current_filter kp ki speed_filter` | `config_hfi`；电流滤波 `(0,2000] Hz`，速度滤波 `(0,2500) Hz` |
| `observer_flux gamma kp ki` | `config_observer_flux`；范围 `(0,1e12]`、`(0,1e6]`、`(0,1e8]` |
| `transition low high` | `config_observer_transition`；`0 ≤ low < high ≤ 1e6` 电气 rpm |
| `cogging valid enabled` | `config_cogging 0\|1`、`clear_cogging`；启用要求有效齿槽表 |

没有 `fault` 或 `backup` 配置行，也没有 `config_backup`、`hfi_enable`、`hfi_disable`、`config_speed_pll` 命令。

### 无感接入

- `set sensorless mode disabled|bypass|control`：失能允许任意连接状态；旁路仅限 `CurrentControl` / `SpeedControl` / `PositionControl` 且 HFI 电压 > 0；`control` 为固件预留，返回 `error unsupported`。`get sensorless mode` 返回已应用模式。
- 模式在控制周期生效，应答不代表观测收敛。停机、反馈无效或观测保护触发时固件自动恢复失能。
- 异步上报 `sensorless_state <n>`：0=失能直通、1=旁路启动、2=旁路观测、3=电压受限后失能、4=观测无效后失能。诊断接口与事件使用 `{sessionId,sensorlessState}`。
- HFI、磁链观测器和过渡区配置仍仅 Ready 可写，且要求观测处于失能。

### 校准

`calibration [mask]` 的选择位：

| 位 | 辨识项 | 结果 |
|---|---|---|
| 1 | 电机参数 | Rs、d/q 轴电感、电流 PI、永磁磁链 |
| 2 | 速度环 | 速度 PI |
| 4 | 编码器 | 极对数、方向、正反转非线性、电角度偏移 |
| 8 | 齿槽补偿 | 4096 点齿槽表 |

省略选择位等同于 15。启动 `ok` 只表示接受；阶段与结果通过分隔块异步上报，成功以终态块的结束分隔线为准。阶段包括 `pole_pairs_alignment`、`pole_pairs_detection`、`nonlinear_forward`、`nonlinear_reverse`、`offset_forward_scan`、`offset_reverse_scan`、`resistance_identification`、`d_axis_inductance_identification`、`q_axis_inductance_identification`、`speed_sweep`、`flux_forward`、`flux_reverse`、`cogging_forward`、`cogging_reverse`。成功后固件在主循环自动保存；协议没有独立 Flash 应答。

## 界面结构

侧栏分组：

- **设备**：设备信息（ID、过流保护、母线上下电阈值、电气参数只读）。
- **电机配置**：环路参数（Position PID、Speed PI、Current PI、电流/速度环带宽、运行电流环滤波曲线）、编码器（编码器配置、校准拖动电压、强拖参数、齿槽补偿）、校准（辨识项组合与校准参数）、无感观测（模式切换、HFI、磁链观测器、过渡区、旁路调试说明）。
- **调试**：波形图、串口数据。

PID 编辑保留电流环解锁确认。所有固件写入仅 Ready 可用，保存后重新读取配置；目标单元无法读回确认时返回 `ConfigReadbackUnavailable`，不会把未确认值当成成功。

## 开发与验证

```sh
bun install
bun run dev          # 前端，端口 1420
bun run tauri dev    # 完整桌面应用
bun run build        # TypeScript 检查与前端构建
bun test src/lib/telemetry-history.test.ts src/lib/telemetry-export.test.ts
cargo test --manifest-path src-tauri/Cargo.toml --lib
```

bun 是唯一支持的包管理器。Rust 回归覆盖配置容错、参数范围、状态边界、校准报告、遥测帧与流/应答隔离；Bun 回归覆盖分块历史与原始单位 CSV。

## 串口交互

- 连接使用 460800 baud，先发送 `get_none` 停止遗留数据流，再执行 `get_config` 校验设备。普通命令以 CRLF 结束，必须收到 `ok` 才确认成功；`error command/state/parameter/flash/internal/table/unsupported` 会显示具体原因。连续流切换命令没有应答，仅确认主机已写出。
- 配置写入仅允许 `Ready`。除上述明确说明外，固件自动写 Flash，无需独立保存。设备 ID 写入范围是 **0–2047**（标准 FDCAN ID）。
- 过流阈值 `config_current_limit` 是任一相电流绝对值的保护阈值，超过后进入 `Fault`，不是指令软限幅。母线阈值写入后固件按新阈值重新校零。
- 编码器支持 `AS5600`、`MT6701_IIC`、`MT6701_SPI`、`AS5047P`，方向 `CW/CCW`，极对数 1–255，偏移为电角度 rad（界面可切换 deg）。
- 控制支持机械速度（rpm）、累计机械位置（度）、q 轴电流（A）、停止，以及 `Fault` 状态下清除故障。界面选择 rad/s 或 rad 时会换算为固件单位。
- 串口控制台可发送单行原始命令，保留最新 5000 行 TX/RX。普通命令与应答串行处理；超时或普通应答丢行时关闭连接，避免迟到应答错配。连续流不占用普通应答通道。`iap` 收到 `ok` 后固件复位进入 Bootloader，工具直接释放串口，不再发送 `get_none`/`get_config`。

## 波形图

八种数据源互斥，并非同步采集；点击直接切换，停止或断连时只选择源：

| 模式 | 命令 | 帧格式 | 单位 |
|---|---|---|---|
| 三相电流 | `get_iabc` | `iabc:a,b,c` | A |
| DQ 轴电流 | `get_idq` | `idq:d,q` | A |
| 机械速度 | `get_speed` | `speed:给定,反馈` | rpm，界面可切换 rad/s |
| 累计机械位置 | `get_position` | `position:给定,反馈` | deg，界面可切换 rad |
| 电角度 | `get_angle` | `angle:编码器,观测器` | 电角度 deg |
| 观测器电角度 | `get_observer_pos` | `observer_pos:编码器,观测器` | 电角度 deg |
| 观测器电气速度 | `get observer speed` | `observer_speed:编码器,观测器` | 电气 rpm，不按极对数换算 |
| 观测器三路对比 | `get observer compare` | `observer_compare:编码器,HFI,磁链` | 电角度 deg；仅旁路过渡区有样本时发送 |

- “停止采集”只发送 `get_none`，不会停止电机；停机使用底部 `Stop`。九个流控制命令都没有 `ok`，页面显示主机写出状态。
- 横轴为本次连接的主机单调接收时间，不是设备采样时间。
- 显示时间窗为 1/5/10 秒；历史默认保留 5 分钟，可选 1/5/10/15 分钟，按最新接收时间滚动淘汰。
- “暂停查看”冻结当前源快照，后台仍采集；切换源退出暂停。历史、测量、固定/自动 Y 轴、隐藏曲线与窗口统计行为不变。
- CSV 导出支持当前源全部历史（暂停时为快照）、可见窗口或所有源实时历史，使用原生保存对话框。文件含 UTF-8 BOM、完整精度协议单位与原始行；断开连接后仍可回看和导出。
- 后端待发队列最多 256 点，约每 33 ms 批量送往前端；消费不及时会淘汰最旧待发点，不影响普通命令应答。
