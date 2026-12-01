# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Development Commands

| Command | Description |
|---------|-------------|
| `bun run dev` | Start Vite dev server (frontend only, port 1420) |
| `bun run build` | TypeScript check (`tsc`) + Vite production build |
| `bun run lint` | ESLint on `src/**/*.{ts,tsx,js,jsx}` |
| `bun run tauri dev` | Full Tauri dev mode (Rust build + Vite + native window) |
| `bun run tauri build` | Tauri production build |
| `cargo test --manifest-path src-tauri/Cargo.toml --lib` | Run Rust protocol regression tests |
| `bun test src/lib/telemetry-history.test.ts src/lib/telemetry-export.test.ts` | Run history boundaries and original-unit CSV regressions |

Package manager is **bun** (not npm/yarn/pnpm). Rust protocol regression tests cover full configuration parsing, calibration reports, state/parameter boundaries, command acknowledgements, telemetry frames, stream/ack isolation, and stale state-report handling. History and CSV tests use Bun with Node's test/assert APIs; there is no frontend UI test suite.

### Release build targets

`.github/workflows/publish.yml` publishes raw Tauri executables for:

- Windows x64: `x86_64-pc-windows-msvc`
- Linux x64: `x86_64-unknown-linux-gnu`
- macOS Intel: `x86_64-apple-darwin`
- macOS Apple Silicon: `aarch64-apple-darwin`

## 工作流程

- 变更的需求需要即时更新到 CLAUDE.md，确保文档与代码保持一致。
- 在开发中合适的时间进行 git 提交，保持每次提交的粒度合理、可回溯。

## Architecture

**ipmesctool** is a Tauri v2 desktop app for configuring and debugging BLDC motor controllers over serial port.

### Two-process architecture

- **Rust backend** (`src-tauri/`) — serial communication, command parsing, motor state machine. Runs on tokio async runtime.
- **React frontend** (`src/`) — UI for PID configuration, encoder setup, calibration, control commands, serial console, and waveform plots.

The frontend calls Rust via Tauri's `invoke()` mechanism. Each `#[tauri::command]` in `src-tauri/src/invokes.rs` maps to a frontend `invoke()` call. Rust pushes serial lines, motor state changes, calibration progress, telemetry mode, and batched waveform samples via Tauri's event emitter (`app.emit()`); the frontend subscribes with `listen()` from `@tauri-apps/api/event`.

### Rust backend structure (`src-tauri/src/`)

| File | Purpose |
|------|---------|
| `main.rs` | Entry point, calls `lib::run()` |
| `lib.rs` | Tauri builder setup: registers plugins, initializes `AppState`, starts serial port monitor, registers all invoke handlers |
| `invokes.rs` | Motor `#[tauri::command]` handlers — the API surface between frontend and backend. Manages `AppState` (global motor + app handle) |
| `serial.rs` | `SerialDevice` — tokio-serial wrapper. Splits LF/CRLF lines; ordinary responses use `tokio::sync::broadcast`, telemetry uses a separate bounded queue with receive timestamps |
| `motor.rs` | `Motor` — serializes command/reply transactions and no-ack stream controls, maintains state/configuration, and emits console, calibration, and batched telemetry events |
| `command.rs` | Command enums (`MotorRunCommand`, `MotorConfigCommand`, `MotorCalibrationCommand`) — each serial command knows what motor states it's valid in |
| `config_parser.rs` | `ConfigParser` — tolerant `get_config` parser producing a per-write-unit partial snapshot, `issues`, and derived `capabilities` |
| `calibration_parser.rs` | `CalibrationParser` — tracks separator-delimited asynchronous calibration reports and preserves results/failure stages |
| `telemetry.rs` | Eight stream modes, exact no-ack command mapping, and strict finite-number frame parsing |
| `telemetry_export.rs` | Native CSV save dialog and file write; accepts content and a suggested filename, never a frontend-supplied destination path |
| `error.rs` | `MotorError` enum (uses `thiserror`) |
| `exit_signal.rs` | `ExitSignal` — a `tokio::sync::watch`-based signal for cleanly stopping async loops |

**Key backend patterns:**
- Firmware reference: GPMD_Code `APP/uart_com.cpp`. Commands are CRLF-terminated; synchronous replies end with `ok` or `error <reason>`.
- Every ordinary request uses the same request lock and subscribes before sending. An `ok` is required before reporting ordinary command success; firmware errors are propagated. Timeout or ordinary-response broadcast lag closes the port to prevent a late acknowledgement from being assigned to a later command. Stream selection uses the same lock but must not wait for an acknowledgement.
- Firmware states are `Initialization`, `Calibration`, `CurrentControl`, `SpeedControl`, `PositionControl`, `Ready`, and `Fault`; `Unknown` is never assumed runnable. Configuration and calibration require `Ready`; control/stop allow `Ready` and the three control modes; `clear_fault` requires `Fault`.
- `get_config` is read tolerantly because firmware versions drift: only the transport/`ok` boundary is strict, and the tool requires at least one recognized config row to accept the device. Known rows are `state`, uint32 `id`, `protection` (`current_limit`, `bus_on`, `bus_off`), `motor`, `current_pi`, `speed_pi`, `loop_bandwidth` (`current`, `speed`), `current_curve`, `speed_sweep`, `position_pid`, `encoder` (plus `calibration_voltage`, `drag_rpm`, `drag_current`), `hfi`, `observer_flux`, `transition`, and `cogging`; there is no `fault` or `backup` row. Unknown rows/keys are ignored. A missing tag or field only disables its own write unit, a malformed value only disables its row, and neither aborts the snapshot. Never fill defaults. `ConfigIssue {unit, field, kind}` records `Missing`, `Malformed`, and `OutOfRange`; `Capabilities` derives `{available, writable, reason}` per unit from the same snapshot and reuses `validate_config_command` for the writable range. Units align with setters: `motor` is split into read-only `electrical` (`rs`, `ld`, `lq`, `flux` Wb) plus writable `flux_speed` (mechanical rpm); `protection` splits into `current_limit` and `bus_thresholds`; `loop_bandwidth` splits into `current_bandwidth` and `speed_bandwidth`; `speed_sweep` splits into `speed_sweep_current`, `speed_filter`, and `current_filter`; `encoder` splits into `encoder_config`, `encoder_voltage`, and `encoder_drag`. `state` must never be fabricated as `Ready`; missing state keeps the last firmware report or `Unknown`. `uart_com.cpp` is authoritative. Frontend `src/motor.ts` mirrors the nullable shape plus `issues`/`capabilities`; readback schemas stay lenient while write validation uses the separate `*Draft` schemas. `writable=false` on a reported unit means its readback is outside the tool's write range (display/prompt only); it never blocks editing a corrected draft.
- Configuration setters persist to Flash themselves; there is no `save` command or unsaved flag. `config_id` writes only 0–2047 (the firmware's standard FDCAN ID limit), although the wire field is uint32. `config_current_pi <d_kp> <d_ki> <q_kp> <q_ki>` writes independent finite positive d/q gains. `config_speed_sweep_current <A>` sets calibration sine q-axis amplitude. `config_current_limit <A>` is an absolute per-phase overcurrent threshold: exceeding it triggers Fault, not soft command clipping. `config_bus_thresholds <on> <off>` requires `0 < off < on` and re-runs current zero calibration. `config_current_bandwidth <Hz>` accepts `(0, 5000]`; `config_speed_bandwidth <Hz> [outputmax]` accepts `(0, 100]`. `config_current_curve <low_ehz> <low_cutoff> <high_ehz> <high_cutoff>` requires `0 ≤ low_ehz < high_ehz`, `0 < low_cutoff ≤ high_cutoff`, and a finite single-precision high-end angular coefficient; current uses `config_current_filter` while running modes use this curve. Sweep amplitude and protection thresholds are independently finite and positive. All known raw configuration commands share typed Ready/validation/ack handling; after `ok`, the target unit must be read back and remain writable to report success, otherwise `ConfigReadbackUnavailable` surfaces the unconfirmed write while the partial snapshot stays cached.
- `config_flux_speed <rpm>` accepts mechanical speed amplitude 100–3000. `config_speed_filter <Hz>` and `config_current_filter <Hz>` require positive finite frequencies whose single-precision angular coefficients do not overflow. `config_hfi <voltage> <current_filter> <kp> <ki> <speed_filter>` accepts voltage ≥ 0 V, current filter in (0, 2000] Hz, speed filter in (0, 2500) Hz, and positive PLL gains. `config_observer_flux <gamma> <kp> <ki>` limits gains to (0, 1e12], (0, 1e6], and (0, 1e8]; `config_observer_transition <low> <high>` requires 0 ≤ low < high ≤ 1e6 electrical rpm. `config_encoder_voltage <V>` requires a positive finite drag voltage. `config_encoder_drag <rpm> <A>` requires (0, 3000] rpm and positive current. All are Ready-only; whether the write is confirmed depends on the target unit being reported back (see the `get_config` tolerance rule).
- `config_cogging 0|1` and `clear_cogging` are Ready-only. Enabling requires a valid cogging table; otherwise firmware first reports `cogging valid=0 enabled=0` and then `error table`. `get_config` reports `cogging valid=<0|1> enabled=<0|1>`.
- `set sensorless mode disabled|bypass|control` and `get sensorless mode` expose the runtime sensorless mode: `disabled` is accepted in any connected state, `bypass` requires CurrentControl, SpeedControl, or PositionControl plus HFI voltage > 0, and `control` is reserved and returns `error unsupported`. Mode changes apply at the control period; an ack does not mean the observer converged. HFI/flux/transition writes additionally require the observer to be disabled. `get_hfi`, `get observer flux`, `get observer transition`, and `get sensorless mode` return data plus `ok`, unlike stream controls.
- `sensorless_state <n>` is an asynchronous ordinary console report: 0=Inactive (encoder pass-through), 1=Starting, 2=Observing, 3=VoltageLimit (disabled), 4=Invalid (disabled). There is no fault or hfi_state report. Serial caches reports before broadcasting; state revisions prevent a delayed configuration-state line from replacing a newer run report. `get_motor_diagnostics` and `motor-diagnostics` use `{sessionId,sensorlessState}` (`sensorlessState` is null until reported).
- `iap` is Ready-only: after `ok`, firmware resets into its UART Bootloader and the tool directly closes/releases the native Motor, emitting one session-tagged disconnect. Do not send `get_none` or configuration/state readback afterward. Raw console exposes this handoff; the tool does not implement a Ymodem image uploader.
- Speed commands use mechanical rpm, position commands use accumulated mechanical degrees, and current commands use q-axis amperes. UI rad/s and radians are converted before invoking the backend.
- Encoder writes accept pole pairs 1–255, direction `CW`/`CCW`, offset in electrical radians, and `AS5600`, `MT6701_IIC`, `MT6701_SPI`, or `AS5047P`. Unconfigured `None`/`Unknown` readback is displayed as unavailable; a complete valid encoder config can still be written to replace it.
- Calibration accepts an optional decimal bit mask (`1` motor parameters, `2` speed loop, `4` encoder, `8` cogging; omitted or `15` = all) and is Ready-only. Its initial `ok` only acknowledges startup. Its asynchronous `calibration_status`/`stage`/`result`/`failed_stage` blocks finish at the closing separator of a success/failure report. Stages include `pole_pairs_alignment`/`detection`, `nonlinear_forward`/`reverse`, `offset_forward`/`reverse_scan`, `resistance_identification`, `d_axis`/`q_axis_inductance_identification`, `speed_sweep`, `flux_forward`/`reverse`, and `cogging_forward`/`reverse`; the final `result magnet_flux=<value> Wb` must be retained. Flux identification rotates the motor in both directions. Failures preserve the reported motor state; successful calibration requests automatic saving in the firmware main loop (there is no separate Flash acknowledgement).
- UART supports eight mutually exclusive streams selected by `get_iabc`, `get_idq`, `get_speed`, `get_position`, `get_angle`, `get_observer_pos`, `get observer speed`, and `get observer compare`; `get_none` stops them. All nine controls have no `ok`: typed/raw callers report host write completion only. Initialization sends `get_none` before `get_config`; ordinary disconnect best-effort sends `get_none` before closing (IAP is the exception). Stream selection never changes motor state.
- Stream frames are `iabc:a,b,c` (A), `idq:d,q` (A), `speed:reference,feedback` (mechanical rpm), `position:reference,feedback` (accumulated mechanical degrees), `angle:encoder,observer` and `observer_pos:encoder,observer` (electrical degrees), `observer_speed:encoder,observer` (electrical rpm), and `observer_compare:encoder,hfi,flux` (electrical degrees; emitted only while observing in the transition region with both observer samples valid). `angle` and `observer_pos` currently carry identical firmware values. Valid/malformed stream-prefixed lines stay out of the ordinary-response broadcast. A 256-sample drop-oldest queue emits batches about every 33 ms as `{sessionId,samples}`, with samples `{mode,time,values,raw}`; `time` is monotonic host receive seconds since connection, not device sample time. Each Motor has an immutable monotonically allocated string session ID; telemetry/diagnostics queries and events use it, and `motor-disconnected` uses `{sessionId}`. Stream data is not also emitted as `serial-received`.
- UART has no direct bus-voltage measurement or Rs/Ld/Lq/flux setter; bus on/off thresholds, the running-current filter curve, filters, and observer parameters are writable. Manual-save paths remain removed. Raw console sends one command per request with shared acknowledgement/state rules except the explicit no-ack stream commands and IAP handoff.

### Frontend structure (`src/`)

| Directory | Purpose |
|-----------|---------|
| `pages/` | 7 persistent lazy pages: device-info (设备信息), pid-config (环路参数), encoder-config (编码器), calibration (校准), observer-config (无感观测), serial-console (串口数据), plot (波形图) |
| `components/` | App shell (sidebar, device connector, motor state indicator, control console) + shadcn/ui primitives under `ui/` |
| `stores/` | Jotai atoms for global state |
| `lib/` | `cn()` utility, unit conversions, chunked telemetry history, and original-unit CSV generation/native export |
| `motor.ts` | Zod schemas mirroring Rust's nullable `MotorConfig`, `ConfigIssue`, and `Capabilities`; strict `*Draft` schemas cover writes |

**Key frontend patterns:**
- **State management**: Jotai atoms; `pageAtom` drives persistent pages hidden with `display: none`, preserving drafts across navigation. Navigation groups are 设备 / 电机配置 / 调试. Disconnect clears configuration/state/diagnostics and drafts. PID edits include four independent d/q gains behind unlock confirmation; reconnect relocks them. The loop-parameter page also owns current/speed bandwidth and the running-current filter curve. Calibration owns the stage mask plus sweep amplitude, flux speed, and the two filter frequencies. The encoder page owns encoder config, calibration drag voltage, nonlinear drag parameters, and cogging enable/disable/clear. The observer page owns sensorless mode switching, HFI/flux/transition configuration, and sensorless diagnostics. Device information owns ID, overcurrent threshold, bus thresholds, and displays electrical/flux-speed readback. Numeric firmware cards reuse `PidConfigCard`, validate float32 ranges, require write confirmation/Ready, and accept readback only from the original connected native session; new configuration reseeds drafts.
- **UI framework**: shadcn/ui (new-york style) with Tailwind CSS v4. Component aliases use `@/` prefix mapped to `src/`.
- **Protocol data**: `motorConfigSchema` accepts the partial snapshot (every unit nullable) plus `issues`/`capabilities`; `ConfigIssuesBanner` lists missing or out-of-range units, and pages render `UnavailableConfigCard` instead of a default-valued form when a unit was not reported. Global atoms hold configuration/connection/state; serial, motor, calibration, and telemetry events update the relevant UI. App mounts `useTelemetry()` once, independent of persistent page visibility. Histories retain full-resolution samples by host receive time, default 300 seconds with 60/300/600/900-second choices; the newest received time trims all sources. `TelemetryHistory` uses 512-point blocks, binary-search window reads, and copy-on-write snapshots instead of copying all retained points on each batch. The serial console retains 5000 lines; telemetry raw lines are appended from the same sample batch. Disconnect clears mode but retains history and rejects disconnected samples. A new connection clears history and queries its native session ID before accepting matching events; old-session mode/sample/disconnect events are ignored. `useTelemetry` is the sole disconnect-event consumer; Device mirrors the connected-to-disconnected transition to clear configuration and release the native Motor.
- **Diagnostics**: App mounts `useMotorDiagnostics()` once. It subscribes before querying, authenticates against `telemetryNativeSessionIdAtom`, buffers pre-authentication reports, and uses revisions to prevent an older query response from replacing a newer report. Old-session events and disconnected readbacks are ignored; displayed sensorless state comes from firmware `sensorless_state` reports, never inferred from command acknowledgement.
- **Waveform UI**: `Debug.Plot` uses uPlot with eight flat source buttons (single-click switch while acquiring, selection only while stopped), separate acquisition start/stop, 1/5/10-second display windows, fixed-snapshot pause/history scrolling, and clear-all. Only the visible window is converted. Stopping acquisition sends `get_none`, not motor `stop`. Mechanical speed/angle follow global units; electrical degree/rpm streams retain protocol units without pole-pair conversion. Hover and two persistent sample-point cursors provide readings/deltas; per-series visibility, validated fixed/auto Y ranges, and visible-window statistics remain available. Source/unit/session changes reset source-specific measurements/settings. Hidden pages preserve history, frozen snapshots survive pruning, and disconnect still permits browsing/export. The x axis is host receive time, not an assumed 1 kHz device clock.
- **CSV export**: Current-source full history (the frozen snapshot while paused), visible-window points, or all live sources can be saved through a native Tauri dialog. CSV uses UTF-8 BOM, CRLF, full-precision original A/rpm/deg values, escaped raw lines, and 21 columns distinguishing mechanical and electrical signals regardless of display units/hidden curves. All-source export merges time-ordered iterators without sorting a full sample array. `export_telemetry_csv` writes only the dialog-selected path; cancellation returns false and errors propagate.
- **Dark mode**: `next-themes` provider, defaults to dark.

### Data flow

```
Hardware → SerialDevice::read_loop
  → ordinary-response broadcast → Motor command/reply transaction → confirmed state/configuration
  → bounded telemetry queue → Motor 33 ms sample batches → uPlot / bounded raw console log
  → Tauri serial/state/calibration/telemetry events → React listeners and Jotai/UI
```

For commands (config changes, run commands), the flow reverses:
```
React → invoke("config_motor_position_pid", {...})
  → Rust handler → serialized Motor transaction → SerialDevice::send → Hardware
  → ok/error → get_config partial readback → target unit confirmed, or ConfigReadbackUnavailable with the snapshot retained
```
